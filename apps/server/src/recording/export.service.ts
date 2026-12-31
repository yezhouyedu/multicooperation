import { digest13 } from '../experiment/meeting13';
import { admissionVariables } from '../auth/admission';
import { sideTiming } from './side-timing';
import type { Presence } from '../experiment/presence';
import { AiService } from '../ai/ai.service';
import { aiProfile, promptEvidence } from '../ai/flash';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AiLevel,
  AiSettings,
  ExperimentPhase,
  ParticipantRole,
  Prisma,
  RuntimePhase,
  SegmentType,
} from '@prisma/client';
import { existsSync } from 'fs';
import { mkdir, stat, writeFile } from 'fs/promises';
import { basename, join, resolve } from 'path';
import { normalizeMaterials } from '../admin/materials';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';
import { bReview, reviewVersion } from '../experiment/b-review';
import { ResearchTables, schema } from './research-tables';

type ExportScope = {
  sessionCodes?: string[];
  includeIncompleteSessions?: boolean;
};

type SessionExportRecord = Awaited<
  ReturnType<ExportService['loadSessions']>
>[number];
type ParticipantExportRecord = {
  id: string;
  phone: string | null;
  role: ParticipantRole | null;
  createdAt: Date;
  updatedAt: Date;
};

type SelfCheckRow = {
  variable: string;
  source: string;
  trigger: string;
  exportLocation: string;
  status: '已通过' | '有风险' | '缺失' | '可后处理' | '后续模块';
  notes: string;
};

@Injectable()
export class ExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async createExportJob(scope: ExportScope = {}) {
    await this.storage.ensureRoots();
    const job = await this.prisma.exportJob.create({
      data: {
        scope: {
          sessionCodes: scope.sessionCodes ?? [],
          includeIncompleteSessions: scope.includeIncompleteSessions ?? true,
        } as Prisma.InputJsonValue,
      },
    });

    await this.runExportJob(job.id);
    return this.getExportJob(job.id);
  }

  async getExportJob(jobId: string) {
    const job = await this.prisma.exportJob.findUnique({
      where: { id: jobId },
    });
    if (!job) throw new NotFoundException('Export job not found');
    return { ok: true, job };
  }

  async getDownloadPath(jobId: string) {
    const job = await this.prisma.exportJob.findUnique({
      where: { id: jobId },
    });
    if (!job) throw new NotFoundException('Export job not found');
    if (job.status !== 'completed' || !job.archivePath) {
      throw new BadRequestException('Export job is not completed');
    }
    if (!existsSync(job.archivePath))
      throw new NotFoundException('Export archive not found');
    return { path: job.archivePath, filename: basename(job.archivePath) };
  }

  private async archivePrompts(outputDir: string, sessions: SessionExportRecord[]) {
    const versions = [...new Set(sessions.map(s => this.snapshotValue(s, 'aiConfigVersion'))
      .filter((id): id is string => typeof id === 'string'))];
    const profiles = versions.length ? await this.prisma.aiProfile.findMany({ where: { id: { in: versions } } }) : [];
    const archived: string[] = [];
    for (const profile of profiles) {
      const legacy = profile.id.startsWith('flash-v1-');
      const frozen = profile.settings as unknown as AiSettings;
      // Validate the version before using it as a path. Never export a live settings row.
      if (aiProfile(frozen, legacy).id !== profile.id) throw new Error('冻结的 AI 提示词版本校验失败');
      const dir = join(outputDir, 'ai_config', profile.id);
      await mkdir(dir, { recursive: true });
      const files = [];
      for (const context of ['main', 'side'] as const) {
        const configured = context === 'main' ? frozen.systemPromptMain : frozen.systemPromptSide;
        for (const role of legacy ? ['A', 'B'] : ['']) {
          const text = legacy ? AiService.buildLegacySystemPrompt(role, context, configured) : configured;
          const filename = `${context === 'main' ? 'task1' : 'task2'}${role ? '_' + role : ''}_system_prompt.txt`;
          await writeFile(join(dir, filename), text, 'utf8');
          files.push({ filename, context, role: role || null, ...promptEvidence(text, !legacy) });
        }
      }
      await this.storage.writeJson(join(dir, 'metadata.json'), {
        aiConfigVersion: profile.id, provenance: legacy ? 'reconstructed_v1' : 'frozen_admin',
        basicModel: frozen.basicModel, advancedModel: frozen.advancedModel,
        basicContextLimit: frozen.basicContextLimit, advancedContextLimit: frozen.advancedContextLimit,
        files,
      });
      archived.push(profile.id);
    }
    return { archived, missing: versions.filter(id => !archived.includes(id)) };
  }

  private async runExportJob(jobId: string) {
    const startedAt = new Date();
    await this.prisma.exportJob.update({
      where: { id: jobId },
      data: { status: 'running', startedAt },
    });

    try {
      const job = await this.prisma.exportJob.findUnique({
        where: { id: jobId },
      });
      if (!job) throw new NotFoundException('Export job not found');
      const scope = this.parseScope(job.scope);
      const stamp = this.formatStamp(startedAt);
      const exportId = `export_${stamp}_${jobId.slice(-6)}`;
      const outputDir = resolve(this.storage.exportsRoot, exportId);
      const sessions = await this.loadSessions(scope);
      const runIds=[...new Set(sessions.flatMap(s=>s.experimentRunId&&this.parseObject(s.experimentSnapshot).meeting13?[s.experimentRunId]:[]))];
      const papers=runIds.length?await this.prisma.blockPaper.findMany({where:{runId:{in:runIds}}}):[];
      for(const s of sessions){
        const {blockIndex}=this.parseObject(this.parseObject(s.experimentSnapshot).meeting13);
        if(blockIndex) Object.assign(s,{papers13:papers.filter(p=>p.runId===s.experimentRunId&&p.blockIndex===blockIndex)});
      }
      const companies = await this.prisma.company.findMany({
        orderBy: { sortOrder: 'asc' },
      });

      await mkdir(outputDir, { recursive: true });
      const analysis = new ResearchTables();
      for (const session of sessions) {
        await this.writeSession(outputDir, session, analysis);
      }
      const counts = await analysis.write(outputDir);
      await this.storage.writeJson(join(outputDir, 'manifest.json'), {
        schemaVersion: 2,
        analysis: { schemaVersion: 8, counts, dictionary: 'analysis/字段字典.md' },
        aiConfigs: await this.archivePrompts(outputDir, sessions),
        exportId,
        exportedAt: startedAt.toISOString(),
        appVersion: process.env.APP_VERSION || null,
        scope,
        counts: {
          sessions: sessions.length,
          participants: sessions.reduce(
            (sum, session) => sum + this.getParticipants(session).length,
            0,
          ),
          companies: companies.length,
          sideTaskPlans: sessions.reduce(
            (sum, session) => sum + session.sideTaskPlans.length,
            0,
          ),
          aiMessages: sessions.reduce(
            (sum, session) => sum + session.aiMessages.length,
            0,
          ),
          unlinkedAiMessages: sessions.reduce((sum, session) => sum + this.unlinkedAiCount(session), 0),
          imageAttachments: this.countImageAttachments(sessions),
        },
      });

      await this.writeSelfCheck(outputDir, sessions, counts);
      const archivePath = `${outputDir}.zip`;
      await this.storage.createZipFromDirectory(outputDir, archivePath);
      await this.prisma.exportJob.update({
        where: { id: jobId },
        data: {
          status: 'completed',
          outputDir,
          archivePath,
          finishedAt: new Date(),
        },
      });
    } catch (error) {
      await this.prisma.exportJob.update({
        where: { id: jobId },
        data: {
          status: 'failed',
          errorMessage: error instanceof Error ? error.message : String(error),
          finishedAt: new Date(),
        },
      });
    }
  }

  private async loadSessions(scope: ExportScope) {
    const where: Prisma.SessionWhereInput = {};
    if (scope.sessionCodes?.length)
      where.code = { in: scope.sessionCodes.map((code) => code.toUpperCase()) };
    where.status = scope.includeIncompleteSessions ? {notIn:['WAITING','QUEUE_ENDED']} : 'COMPLETED';

    return this.prisma.session.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      include: {
        researchReceipts:{orderBy:[{receivedAt:'asc'},{eventId:'asc'}]},
        readingCredits:true,
        presence: true,
        admissions:{select:{participantId:true,round:true,enteredAt:true,endedAt:true,reason:true,attempts:true,
          expirations:true,version:true,blocked:true,rejected:true}},
        pairings: {
          include: {
            participantA: {
              select: {
                id: true,
                phone: true,
                role: true,
                createdAt: true,
                updatedAt: true,
              },
            },
            participantB: {
              select: {
                id: true,
                phone: true,
                role: true,
                createdAt: true,
                updatedAt: true,
              },
            },
          },
        },
        segmentStates: { orderBy: { segmentIndex: 'asc' } },
        tasks: {
          orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }],
          include: {
            company: true,
            snapshots: { orderBy: { createdAt: 'asc' } },
          },
        },
        progresses: {
          orderBy: { createdAt: 'asc' },
          include: {
            participant: { select: { id: true, phone: true, role: true } },
          },
        },
        snapshots: { orderBy: { createdAt: 'asc' } },
        questionnaireAnswers: {
          orderBy: { submittedAt: 'asc' },
          include: { template: true },
        },
        questionnaireDrafts: { orderBy: { lastSavedAt: 'asc' } },
        aiMessages: { orderBy: { createdAt: 'asc' } },
        sideTaskPlans: {
          orderBy: [{ segmentIndex: 'asc' }, { queueOrder: 'asc' }],
          include: {
            item: true,
            exposureLogs: { orderBy: { eventAt: 'asc' } },
          },
        },
        sideTaskConfig: true,
        sideTaskExposureLogs: {
          orderBy: { eventAt: 'asc' },
          include: { plan: { include: { item: true } } },
        },
        experimentEvents: { orderBy: { serverTime: 'asc' } },
        integrityStates: {
          include: { intervals: { orderBy: { startedAt: 'asc' } } },
          orderBy: { role: 'asc' },
        },
        randomizationAudit: true,
      },
    });
  }

  private unlinkedAiCount(session: SessionExportRecord) {
    const ids = new Set(this.getParticipants(session).map(p => p.id));
    return session.aiMessages.filter(m => !m.participantId || !ids.has(m.participantId)).length;
  }

  private async writeSession(outputDir: string, session: SessionExportRecord, analysis: ResearchTables) {
    const sessionDir = join(outputDir, 'sessions', session.code);
    const participants = this.getParticipants(session);
    const pair = session.pairings[0];
    const team = {
      sessionCode: session.code, experimentCondition: session.experimentCondition,
      participantAId: pair?.participantAId, participantBId: pair?.participantBId,
    };
    const meta = this.buildSessionMetadata(session);
    const unlinkedAiMessages = this.unlinkedAiCount(session);
    analysis.add('teams', {
      ...this.parseObject(session.experimentSnapshot),
      ...this.conditions13(session), ...meta, ...meta.qualityFlags, ...team,
      pairComplete: participants.length === 2, unlinkedAiMessages,
      experimentRunId: session.experimentRunId, experimentMode: session.experimentMode,
      upgradeCohort: session.upgradeCohort ?? this.snapshotValue(session, 'upgradeCohort'),
      sideDispatchMode: session.sideTaskConfig?.dispatchMode ?? this.snapshotValue(session, 'sideDispatchMode'),
      narrativeGroup: session.sideTaskConfig?.narrativeGroup ?? this.snapshotValue(session, 'narrativeGroup'),
      themeOrder: session.sideTaskConfig?.themeOrder ?? this.snapshotValue(session, 'themeOrder'),
    });
    if (participants.length !== 2) analysis.add('quality', { ...team, flag: 'incomplete_pair', detail: '未形成完整配对' });
    if (unlinkedAiMessages) analysis.add('quality', {
      ...team, flag: 'unlinked_ai_messages', detail: `${unlinkedAiMessages}条AI消息无法关联参与者，未纳入个人分析`,
    });
    for (const task of session.tasks.filter(t => t.phase === 'FORMAL')) {
      const aTouched = this.taskTouchesParticipant(task, 'A');
      const bTouched = this.taskTouchesParticipant(task, 'B');
      if (!aTouched && !bTouched) continue;
      const record = this.buildCompanyMetadata(session, task, 'B');
      const assigned = this.bAssignedAtDate(session, task.id);
      analysis.add('collaboration', {
        ...this.nodes13(task),
        ...team, ...record.company, ...record.task, ...record.timing, aTouched, bTouched,
        aWorkSegment: this.workSegmentFromSegmentIndex(this.taskFirstSeenSegment(session, task, 'A')),
        bWorkSegment: record.task.workSegmentFirstSeen,
        bothSubmitted: !!(task.aSubmittedAt && task.bCompletedAt),
        handoffDelayMs: assigned && task.aSubmittedAt ? +assigned - +task.aSubmittedAt : null,
      });
    }
    await this.storage.writeJson(
      join(sessionDir, 'session_metadata.json'),
      meta,
    );
    await this.storage.writeJson(
      join(sessionDir, 'randomization.json'),
      this.buildRandomization(session),
    );

    for (const participant of participants) {
      await this.writeParticipant(
        sessionDir,
        session,
        participant,
        participants,
        analysis,
      );
    }
  }

  private async writeParticipant(
    sessionDir: string,
    session: SessionExportRecord,
    participant: ParticipantExportRecord,
    participants: ParticipantExportRecord[],
    analysis: ResearchTables,
  ) {
    const participantDir = join(sessionDir, 'participants', participant.id);
    const role = this.resolveParticipantRole(session, participant.id);
    const partner =
      participants.find((item) => item.id !== participant.id) ?? null;
    const participantEvents = session.experimentEvents.filter(
      (event) => event.participantId === participant.id || event.eventType === 'platform_service_interruption',
    );
    const legacyEvents = session.progresses
      .filter((progress) => progress.participantId === participant.id)
      .map((progress) => ({
        eventId: progress.id,
        source: 'task_progress',
        clientTime: null,
        eventType: `legacy_${progress.stage}`,
        serverTime: progress.createdAt.toISOString(),
        participantId: progress.participantId,
        role: progress.participant.role,
        payload: progress.payload,
      }));

    await this.storage.writeJson(
      join(participantDir, 'participant_metadata.json'),
      {
        participantId: participant.id,
        phone: participant.phone,
        internalRole: role,
        displayRole: this.displayRole(role),
        partnerParticipantId: partner?.id ?? null,
        loginAt:
          this.firstEventTime(participantEvents, 'participant_login') ??
          participant.createdAt.toISOString(),
        instructionViewedAt: this.firstEventTime(
          participantEvents,
          'instruction_viewed',
        ),
        practiceReadyAt: this.firstEventTime(
          participantEvents,
          'practice_ready',
        ),
        formalReadyAt: this.firstEventTime(participantEvents, 'formal_ready'),
        completedAt:
          session.status === 'COMPLETED'
            ? session.updatedAt.toISOString()
            : null,
        qualityFlags: this.buildQualityFlags(session, participant.id),
      },
    );

    const timestamps = this.buildTimestamps(session, participant, role);
    const variables = this.buildVariables(session, participant, role, timestamps);
    this.addResearchRows(analysis, session, participant, partner?.id, variables, timestamps);
    await this.storage.writeJson(
      join(participantDir, 'variables.json'),
      variables,
    );
    await this.storage.writeJson(
      join(participantDir, 'timestamps.json'),
      timestamps,
    );
    await this.storage.writeJson(
      join(participantDir, 'online_integrity.json'),
      this.buildOnlineIntegrity(session, participant.id),
    );
    await this.writeQuestionnaires(participantDir, session, participant.id);
    await this.writePracticeRound(
      participantDir,
      session,
      participant.id,
      role,
    );
    await this.writeFormalSegments(
      participantDir,
      session,
      participant.id,
      role,
      timestamps,
    );
    await this.writeSideTasks(participantDir, session, participant.id);
    if(this.parseObject(session.experimentSnapshot).meeting13)
      await this.storage.writeJsonl(join(participantDir,'events','receipts.jsonl'),
        session.researchReceipts.filter(e=>e.participantId===participant.id));
    await this.storage.writeJsonl(
      join(participantDir, 'events', 'events.jsonl'),
      [
        ...(this.parseObject(session.experimentSnapshot).meeting13?session.researchReceipts.filter(e=>e.participantId===participant.id)
          .map(e=>({eventId:e.eventId,source:'research_receipt',eventType:e.kind,segmentIndex:e.segmentIndex,
            serverTime:e.receivedAt.toISOString(),clientTime:e.clientAt?.toISOString(),payload:e.body})):[]),
        ...participantEvents.map((event) => ({
          eventId: event.id,
          source: 'experiment_event',
          clientTime: event.clientTime?.toISOString() ?? null,
          eventType: event.eventType,
          serverTime: event.serverTime.toISOString(),
          participantId: event.participantId,
          taskAssignmentId: event.taskAssignmentId,
          companyId: event.companyId,
          sideTaskPlanId: event.sideTaskPlanId,
          role: event.role,
          phase: event.phase,
          segmentIndex: event.segmentIndex,
          payload: event.payload,
        })),
        ...legacyEvents,
      ].sort((a, b) => a.serverTime.localeCompare(b.serverTime)),
    );
    await this.copyParticipantAttachments(
      participantDir,
      session,
      participant.id,
    );
  }

  private questionnaireItems(row?: SessionExportRecord['questionnaireAnswers'][number]) {
    const answers = this.parseObject(row?.answers);
    const frozen = answers.templateItems ?? answers.items;
    return {
      templateItems: frozen ?? row?.template?.items ?? null,
      templateItemsSource: frozen ? 'submission_snapshot'
        : row?.template?.items ? 'current_template_not_historical' : 'missing',
    };
  }

  private surveyEvidence(session: SessionExportRecord, participantId: string, index: number) {
    const matches = (r: { participantId: string | null; segmentIndex: number | null }) =>
      r.participantId === participantId && r.segmentIndex === index;
    const events = session.experimentEvents.filter(e => matches(e) && e.eventType.startsWith('survey_'));
    const failed = events.filter(e => e.eventType === 'survey_submit_failed');
    const actions = events.filter(e => e.eventType !== 'survey_deadline_unsubmitted');
    const deadline = events.find(e => e.eventType === 'survey_deadline_unsubmitted');
    const tracked = !!this.snapshotValue(session, 'surveyRecordingVersion') || events.length > 0;
    return {
      responseState: session.questionnaireAnswers.some(matches) ? 'submitted'
        : session.questionnaireDrafts.some(matches) ? 'draft_only'
        : actions.length ? 'activity_only' : 'no_record',
      surveyOpenedAt: events.find(e => e.eventType === 'survey_opened')?.serverTime.toISOString() ?? null,
      submitAttemptCount: tracked ? events.filter(e => e.eventType === 'survey_submit_attempt').length : null,
      submitFailureCount: tracked ? failed.length : null,
      lastSubmitFailure: this.payloadString(failed.at(-1)?.payload ?? null, 'reason'),
      deadlineUnsubmittedAt: deadline?.serverTime.toISOString() ?? null,
    };
  }

  private async writeQuestionnaires(
    participantDir: string,
    session: SessionExportRecord,
    participantId: string,
  ) {
    const practiceRows = session.questionnaireAnswers.filter(
      (row) =>
        row.participantId === participantId &&
        row.phase === ExperimentPhase.PRACTICE,
    );
    await this.storage.writeJson(
      join(participantDir, 'questionnaires', 'practice_quiz.json'),
      {
        templateId: practiceRows.at(-1)?.templateId ?? null,
        submittedAt: practiceRows.at(-1)?.submittedAt?.toISOString() ?? null,
        attempts: practiceRows.map((row, index) => ({
          attemptNo: index + 1,
          submittedAt: row.submittedAt.toISOString(),
          templateId: row.templateId,
          answers: row.answers,
          ...this.questionnaireItems(row),
        })),
      },
    );

    for (const [filename, segmentIndex, workSegmentBeforeBreak] of [
      ['segment_1.json', 2, 1],
      ['segment_2.json', 4, 2],
      ['segment_3.json', 6, 3],
    ] as const) {
      const row = session.questionnaireAnswers.find(
        (item) =>
          item.participantId === participantId &&
          item.phase === ExperimentPhase.FORMAL &&
          item.segmentIndex === segmentIndex,
      );
      const draft = session.questionnaireDrafts.find(
        (item) => item.participantId === participantId && item.phase === ExperimentPhase.FORMAL && item.segmentIndex === segmentIndex,
      );
      await this.storage.writeJson(
        join(participantDir, 'questionnaires', filename),
        {
          templateId: row?.templateId ?? null,
          segmentIndex,
          workSegment: workSegmentBeforeBreak,
          kind: 'segment_survey',
          shownAt:
            session.segmentStates
              .find((state) => state.segmentIndex === segmentIndex)
              ?.startedAt?.toISOString() ?? null,
          submittedAt: row?.submittedAt?.toISOString() ?? null,
          answers: row?.answers ?? null,
          ...this.surveyEvidence(session, participantId, segmentIndex),
          draftAnswers: !row ? draft?.answers ?? null : null,
          draftFirstStartedAt: draft?.firstStartedAt?.toISOString() ?? null,
          draftLastSavedAt: draft?.lastSavedAt?.toISOString() ?? null,
          ...this.questionnaireItems(row),
          missing: !row,
        },
      );
    }

    const postSurvey = session.questionnaireAnswers.find(
      (item) =>
        item.participantId === participantId &&
        item.phase === ExperimentPhase.FORMAL &&
        item.segmentIndex === 99,
    );
    const postSurveyDraft = session.questionnaireDrafts.find(
      (item) => item.participantId === participantId && item.phase === ExperimentPhase.FORMAL && item.segmentIndex === 99,
    );
    await this.storage.writeJson(
      join(participantDir, 'questionnaires', 'post_survey.json'),
      {
        templateId: postSurvey?.templateId ?? null,
        segmentIndex: 99,
        kind: 'post_survey',
        submittedAt: postSurvey?.submittedAt?.toISOString() ?? null,
        answers: postSurvey?.answers ?? null,
        ...this.surveyEvidence(session, participantId, 99),
        draftAnswers: !postSurvey ? postSurveyDraft?.answers ?? null : null,
        draftFirstStartedAt: postSurveyDraft?.firstStartedAt?.toISOString() ?? null,
        draftLastSavedAt: postSurveyDraft?.lastSavedAt?.toISOString() ?? null,
        ...this.questionnaireItems(postSurvey),
        missing: !postSurvey,
      },
    );
  }

  private async writePracticeRound(
    participantDir: string,
    session: SessionExportRecord,
    participantId: string,
    role: ParticipantRole | null,
  ) {
    const state = session.segmentStates.find((item) => item.segmentIndex === 0);
    const dir = join(participantDir, 'practice_round');
    await this.storage.writeJson(join(dir, 'round_metadata.json'), {
      phase: 'PRACTICE',
      segmentIndex: 0,
      startedAt: state?.startedAt?.toISOString() ?? null,
      endedAt: state?.completedAt?.toISOString() ?? null,
      participantTiming: this.buildPracticeTiming(session, participantId, role),
    });

    for (const task of session.tasks.filter(
      (item) => item.phase === ExperimentPhase.PRACTICE,
    )) {
      const companyDir = join(
        dir,
        'companies',
        this.companyDirName(task.company),
      );
      await this.writeCompanyFiles(
        companyDir,
        session,
        task,
        participantId,
        role,
      );
    }

    await this.storage.writeJsonl(
      join(dir, 'side_tasks.jsonl'),
      this.buildSideResponses(session, participantId, 0),
    );
    await this.storage.writeJsonl(
      join(dir, 'side_ai_chat.jsonl'),
      this.buildAiRows(session, participantId, {
        contextType: 'side',
      }).filter(row => this.messagePhase(row) === 'PRACTICE'),
    );
  }

  private async writeFormalSegments(
    participantDir: string,
    session: SessionExportRecord,
    participantId: string,
    role: ParticipantRole | null,
    timestamps: ReturnType<ExportService['buildTimestamps']>,
  ) {
    const instructions = this.buildInstructionVariables(session, participantId);
    for (const [workSegment, segmentIndex] of [
      [1, 1],
      [2, 3],
      [3, 5],
    ] as const) {
      const dir = join(
        participantDir,
        'formal_segments',
        `segment_${workSegment}`,
      );
      await this.storage.writeJson(join(dir, 'segment_metadata.json'), {
        ...timestamps.formalWorkSegments[workSegment - 1],
        preSegmentInstruction: {
          ...this.instructionForSegment(session, workSegment),
          ...instructions.bySegment[workSegment - 1],
        },
        aiLevel: this.segmentAiLevel(session, workSegment),
        sideDispatchMode:
          session.sideTaskConfig?.dispatchMode ??
          this.snapshotValue(session, 'sideDispatchMode'),
        narrativeGroup:
          session.sideTaskConfig?.narrativeGroup ??
          this.snapshotValue(session, 'narrativeGroup'),
        themeLabel: this.themeForSegment(session, workSegment),
        companyIdsTouchedByParticipant: this.touchedCompanyIds(
          session,
          role,
          segmentIndex,
        ),
      });

      const tasks = session.tasks.filter(
        (task) =>
          task.phase === ExperimentPhase.FORMAL &&
          this.taskTouchesParticipant(task, role),
      );
      for (const task of tasks) {
        if (!this.inSegment(session, task, role, segmentIndex)) continue;
        const companyDir = join(
          dir,
          'companies',
          this.companyDirName(task.company),
        );
        await this.writeCompanyFiles(
          companyDir,
          session,
          task,
          participantId,
          role,
        );
      }
    }
  }

  private async writeCompanyFiles(
    companyDir: string,
    session: SessionExportRecord,
    task: SessionExportRecord['tasks'][number],
    participantId: string,
    role: ParticipantRole | null,
  ) {
    await this.storage.writeJson(
      join(companyDir, 'company_metadata.json'),
      this.buildCompanyMetadata(session, task, role),
    );
    await this.storage.writeJson(
      join(companyDir, 'answer_content.json'),
      this.buildAnswerContent(task, role),
    );
    await this.storage.writeJsonl(
      join(companyDir, 'snapshots.jsonl'),
      task.snapshots
        .filter(
          (snapshot) =>
            !snapshot.participantId ||
            snapshot.participantId === participantId ||
            snapshot.role === role,
        )
        .map((snapshot) => ({
          snapshotType: snapshot.snapshotType,
          schemaVersion: snapshot.schemaVersion,
          takenReason: snapshot.takenReason,
          segmentIndex: snapshot.segmentIndex,
          createdAt: snapshot.createdAt.toISOString(),
          role: snapshot.role,
          section: snapshot.section,
          payload: snapshot.payload,
        })),
    );
    await this.storage.writeJsonl(
      join(companyDir, 'ai_chat.jsonl'),
      this.buildAiRows(session, participantId, {
        contextType: 'main',
        companyId: task.companyId,
        taskAssignmentId: task.id,
      }),
    );
  }

  private async writeSideTasks(
    participantDir: string,
    session: SessionExportRecord,
    participantId: string,
  ) {
    const sideDir = join(participantDir, 'side_tasks');
    await this.storage.writeJsonl(join(participantDir, 'ai_messages.jsonl'),
      this.buildAiRows(session, participantId, {}));
    await this.writeSidePlan(sideDir, session, participantId, false);
    await this.writeSidePlan(join(participantDir, 'practice_round'), session, participantId, true);
    await this.storage.writeJsonl(
      join(sideDir, 'side_responses.jsonl'),
      this.buildSideResponses(session, participantId),
    );
    await this.storage.writeJsonl(
      join(sideDir, 'side_ai_chat.jsonl'),
      this.buildAiRows(session, participantId, { contextType: 'side' })
        .filter(row => this.messagePhase(row) !== 'PRACTICE'),
    );
  }

  private async writeSidePlan(dir: string, session: SessionExportRecord, participantId: string, practice: boolean) {
    await this.storage.writeJson(join(dir, 'side_plan.json'), {
      sessionPlanId: `session_side_plan_${session.code}`,
      participantId,
      dispatchMode: session.sideTaskConfig?.dispatchMode ?? null,
      narrativeGroup: session.sideTaskConfig?.narrativeGroup ?? null,
      themeOrder: session.sideTaskConfig?.themeOrder ?? [],
      plans: session.sideTaskPlans.filter(plan => (plan.segmentIndex === 0) === practice).map((plan) => ({
        planId: plan.id,
        itemId: plan.itemId,
        itemCode: plan.item.itemCode,
        workSegment: this.workSegmentFromSegmentIndex(plan.segmentIndex),
        itemWorkSegment: plan.item.workSegment,
        segmentIndex: plan.segmentIndex,
        poolType: plan.item.poolType,
        narrativeCategory: plan.item.narrativeCategory,
        narrativeSubtype: plan.item.narrativeSubtype,
        themeLabel: plan.themeLabel,
        queueOrder: plan.queueOrder,
        batchNo: plan.batchNo,
        scheduledAt: plan.scheduledAt?.toISOString() ?? null,
        releasedAt: plan.releasedAt?.toISOString() ?? null,
        archivedAtSegmentEnd: plan.isArchivedAtSegmentEnd,
      })),
    });
    await this.storage.writeJsonl(
      join(dir, 'side_events.jsonl'),
      session.sideTaskExposureLogs
        .filter((log) => log.participantId === participantId && (log.plan.segmentIndex === 0) === practice)
        .map((log) => ({
          participantId: log.participantId,
          planId: log.sideTaskPlanId,
          segmentIndex: log.plan.segmentIndex,
          itemId: log.plan.itemId,
          itemCode: log.plan.item.itemCode,
          eventType: log.eventType,
          eventAt: log.eventAt.toISOString(),
          payload: log.payload,
        })),
    );
  }

  private buildSideResponses(
    session: SessionExportRecord,
    participantId: string,
    segmentIndex?: number,
  ) {
    return session.sideTaskPlans
      .filter(
        (plan) =>
          segmentIndex === undefined ? [1, 3, 5].includes(plan.segmentIndex) : plan.segmentIndex === segmentIndex,
      )
      .map((plan) => {
        const logs = plan.exposureLogs.filter(
          (log) => log.participantId === participantId,
        );
        const answered = logs.find(
          (log) => log.eventType === 'side_task_answered',
        );
        const shown = logs.find(
          (log) => log.eventType === 'side_task_released',
        );
        const notified = logs.find(
          (log) => log.eventType === 'side_task_notified',
        );
        const selectedAnswer = this.payloadValue(answered?.payload, 'answer');
        const selectedOptionKey = this.sideTaskOptionKey(plan, selectedAnswer);
        const correctAnswerText = this.sideTaskGoldAnswerText(plan);
        const isCorrect = selectedAnswer && plan.item.goldAnswer && selectedOptionKey
          ? selectedOptionKey === plan.item.goldAnswer ||
            selectedAnswer === correctAnswerText
          : null;
        return {
          participantId,
          planId: plan.id,
          itemId: plan.itemId,
          itemCode: plan.item.itemCode,
          segmentIndex: plan.segmentIndex,
          workSegment: this.workSegmentFromSegmentIndex(plan.segmentIndex),
          itemWorkSegment: plan.item.workSegment,
          queueOrder: plan.queueOrder,
          batchNo: plan.batchNo,
          scheduledAt: plan.scheduledAt?.toISOString() ?? null,
          releasedAt: plan.releasedAt?.toISOString() ?? null,
          releaseEventAt: shown?.eventAt?.toISOString() ?? null,
          releaseSource: shown ? 'personal' : plan.releasedAt ? 'shared_only' : 'missing',
          answerRecordCount: logs.filter(l => l.eventType === 'side_task_answered').length,
          poolType: plan.item.poolType,
          eventArchetype: plan.item.eventArchetype,
          eventChain: plan.item.eventChain,
          surfaceScenario: plan.item.surfaceScenario,
          languageVariant: plan.item.languageVariant,
          narrativeCategory: plan.item.narrativeCategory,
          narrativeSubtype: plan.item.narrativeSubtype,
          directAiFlag: plan.item.directAiFlag,
          prompt: plan.item.text,
          question: plan.item.question,
          questionVariantId: plan.item.questionVariantId,
          options: [plan.item.optionA, plan.item.optionB],
          goldAnswer: plan.item.goldAnswer,
          correctAnswerText,
          evidenceSpan: plan.item.evidenceSpan,
          distractorType: plan.item.distractorType,
          narrativeComponents: plan.item.narrativeComponents,
          spilloverRiskFlag: plan.item.spilloverRiskFlag,
          spilloverRiskNote: plan.item.spilloverRiskNote,
          difficulty: plan.item.difficulty,
          version: plan.item.version,
          shownAt:
            shown?.eventAt?.toISOString() ??
            plan.releasedAt?.toISOString() ??
            null,
          ...sideTiming(logs, answered, shown),
          notifiedAt: notified?.eventAt?.toISOString() ?? null,
          answeredAt: answered?.eventAt?.toISOString() ?? null,
          selectedAnswer,
          selectedOptionKey,
          isCorrect,
          archivedAtSegmentEnd: plan.isArchivedAtSegmentEnd,
        };
      });
  }

  private messagePhase(row: { phase: string | null; segmentIndex: number | null }) {
    if (row.phase === 'PRACTICE' || row.segmentIndex === 0) return 'PRACTICE';
    if (row.phase === 'FORMAL' || [1,3,5].includes(row.segmentIndex ?? -1)) return 'FORMAL';
    return 'UNKNOWN';
  }

  private buildAiRows(
    session: SessionExportRecord,
    participantId: string,
    filter: {
      contextType?: string;
      companyId?: string;
      taskAssignmentId?: string;
      segmentIndex?: number;
    },
  ) {
    return session.aiMessages
      .filter((message) => message.participantId === participantId)
      .filter((message) => !filter.contextType || message.contextType === filter.contextType)
      .filter((message) =>
        filter.companyId ? message.companyId === filter.companyId : true,
      )
      .filter((message) =>
        filter.taskAssignmentId
          ? message.taskAssignmentId === filter.taskAssignmentId
          : true,
      )
      .filter((message) =>
        filter.segmentIndex !== undefined
          ? message.segmentIndex === filter.segmentIndex
          : true,
      )
      .map((message) => ({
        messageId: message.id,
        requestId: message.requestId,
        messageRole: message.messageRole,
        createdAt: message.createdAt.toISOString(),
        completedAt: message.completedAt?.toISOString() ?? null,
        latencyMs: message.latencyMs,
        contextType: message.contextType,
        companyId: message.companyId,
        taskAssignmentId: message.taskAssignmentId,
        sideTaskPlanId: message.sideTaskPlanId,
        workSegment: this.workSegmentFromSegmentIndex(message.segmentIndex),
        phase: message.phase,
        segmentIndex: message.segmentIndex,
        aiLevel: message.aiLevel,
        modelVersion: message.modelVersion,
        ...this.aiMeasurements(message),
        providerStatus: message.providerStatus,
        errorMessage: message.errorMessage,
        content: message.content,
        attachments: this.normalizeExportAttachments(message.attachments),
      }));
  }

  private aiMeasurements(message?: SessionExportRecord['aiMessages'][number]) {
    const data = this.parseObject(message?.inference);
    return {
      provider: data.provider ?? null, aiConfigVersion: data.aiConfigVersion ?? null,
      promptAssemblyVersion: data.promptAssemblyVersion ?? null, systemPromptSource: data.systemPromptSource ?? null,
      systemPromptHash: data.systemPromptHash ?? null, systemPromptLength: data.systemPromptLength ?? null,
      requestedModel: data.requestedModel ?? null, responseModel: data.responseModel ?? null,
      thinkingEnabled: data.thinkingEnabled ?? null, reasoningEffort: data.reasoningEffort ?? null,
      reasoningTokens: data.reasoningTokens ?? null, promptTokens: data.promptTokens ?? null,
      completionTokens: data.completionTokens ?? null, firstContentLatencyMs: data.firstContentLatencyMs ?? null,
      firstVisibleLatencyMs: message?.firstVisibleLatencyMs ?? null, renderLatencyMs: message?.renderLatencyMs ?? null,
    };
  }

  private async copyParticipantAttachments(
    participantDir: string,
    session: SessionExportRecord,
    participantId: string,
  ) {
    const rows = session.aiMessages.filter(
      (message) => message.participantId === participantId,
    );
    for (const row of rows) {
      const attachments = Array.isArray(row.attachments) ? row.attachments : [];
      for (const attachment of attachments) {
        if (!attachment || typeof attachment !== 'object') continue;
        const sourcePath = String(
          (attachment as Record<string, unknown>).absolutePath ?? '',
        );
        const relativePath = this.exportAttachmentRelativePath(
          attachment as Record<string, unknown>,
        );
        if (!sourcePath || !relativePath || !existsSync(sourcePath)) continue;
        await this.storage.copyIfExists(
          sourcePath,
          join(participantDir, relativePath),
        );
      }
    }
  }

  private buildSessionMetadata(session: SessionExportRecord) {
    const snapshot = this.parseObject(session.experimentSnapshot);
    return {
      sessionId: session.id,
      sessionCode: session.code,
      createdAt: session.createdAt.toISOString(),
      completedAt:
        session.status === 'COMPLETED' ? session.updatedAt.toISOString() : null,
      status: session.status,
      runtimePhase: session.runtimePhase,
      presence: session.presence ?? null,
      durations: {
        practiceRoleMinutes: snapshot.practiceTiming ?? null,
        practiceMinutes: this.durationMinutes(
          session.segmentStates.find((state) => state.segmentIndex === 0),
        ),
        workMinutes: this.durationMinutes(
          session.segmentStates.find((state) => state.segmentIndex === 1),
        ),
        breakMinutes: this.durationMinutes(
          session.segmentStates.find((state) => state.segmentIndex === 2),
        ),
        aCompanyWindowSeconds: 300,
      },
      experimentConfigSnapshot: {
        activeExperimentMode: session.experimentMode,
        snapshot,
      },
      experimentRun: {
        experimentRunId: session.experimentRunId,
        experimentCondition: session.experimentCondition,
        conditionAssignedAt: session.conditionAssignedAt?.toISOString() ?? null,
      },
      qualityFlags: this.buildSessionIntegrityFlags(session),
    };
  }

  private buildPracticeTiming(session: SessionExportRecord, participantId: string, role: ParticipantRole | null) {
    const timer = session.progresses.find((row) => row.participantId === participantId && row.stage === 'practice_timer_started');
    const payload = this.parseObject(timer?.payload);
    const task = session.tasks.find((row) => row.phase === ExperimentPhase.PRACTICE);
    const endedAt = role === ParticipantRole.A ? task?.aSubmittedAt : task?.bCompletedAt;
    const configured = this.parseObject(this.parseObject(session.experimentSnapshot).practiceTiming);
    const startedAt = typeof payload.startedAt === 'string' ? payload.startedAt : null;
    return {
      configuredMinutes: (role ? configured[role] : null) ?? payload.durationMinutes ?? null,
      startedAt,
      plannedEndsAt: typeof payload.endsAt === 'string' ? payload.endsAt : null,
      endedAt: endedAt?.toISOString() ?? null,
      elapsedSeconds: startedAt && endedAt ? Math.max(0, (endedAt.getTime() - new Date(startedAt).getTime()) / 1000) : null,
      source: timer ? 'participant_practice_timer' : 'legacy_no_personal_timer',
    };
  }

  private buildRandomization(session: SessionExportRecord) {
    const pairing = session.pairings[0] ?? null;
    const audit = session.randomizationAudit;
    const experiment = this.parseObject(
      audit?.experimentRandomization ?? session.experimentSnapshot,
    );
    return {
      experimentConditionAssignment: {
        experimentRunId: session.experimentRunId,
        experimentCondition: session.experimentCondition,
        method: audit?.conditionAssignmentMethod ?? null,
        seed: audit?.conditionAssignmentSeed ?? null,
        blockIndex: audit?.conditionBlockIndex ?? null,
        positionInBlock: audit?.conditionBlockPosition ?? null,
        globalPosition: audit?.conditionGlobalPosition ?? null,
        assignedAt:
          audit?.conditionAssignedAt?.toISOString() ??
          session.conditionAssignedAt?.toISOString() ??
          null,
      },
      roleAssignment: {
        method: audit?.roleAssignmentMethod ?? 'unknown',
        seed: audit?.roleAssignmentSeed ?? null,
        assignedAt: audit?.roleAssignedAt?.toISOString() ?? null,
        participantAId: pairing?.participantAId ?? null,
        participantBId: pairing?.participantBId ?? null,
      },
      companySequence: {
        method: audit?.companySequenceMethod ?? 'unknown',
        seed: audit?.companySequenceSeed ?? null,
        generatedAt: audit?.companySequenceGeneratedAt?.toISOString() ?? null,
        sequence:
          audit?.companySequence ??
          session.tasks.map((task) => ({
            sequenceIndex: task.sequenceIndex,
            companyId: task.companyId,
            companyCode: this.companyCode(task.company),
          })),
      },
      bAssignment: {
        method: audit?.bAssignmentMethod ?? 'pool_based_random_v1',
        log: audit?.bAssignmentLog ?? [],
      },
      instructionPlan: experiment.instructionPlan ?? null,
      practiceTiming: experiment.practiceTiming ?? null,
      experiment,
    };
  }

  private reviewTiming(session: SessionExportRecord, task: SessionExportRecord['tasks'][number]) {
    if (task.phase !== 'FORMAL') return null;
    const segments = session.segmentStates ?? [];
    const start = this.bAssignedAtDate(session, task.id);
    const at = (date: Date | null) => date ? bReview(task, segments, date, start)?.bEffectiveWorkMs ?? null : null;
    const end = ['TERMINATED', 'COMPLETED'].includes(session.status) ? session.updatedAt : new Date();
    const clock = bReview(task, segments, end, start);
    if (!clock) return null;
    const gate = clock.bCorrectedCanSubmitAt;
    const elapsedAtGate = at(gate);
    const delay = (date: Date | null) => {
      const elapsed = at(date);
      return elapsed === null || elapsedAtGate === null ? null : elapsed - elapsedAtGate;
    };
    return {
      ...clock,
      bReviewThresholdAt: clock.bReviewThresholdAt?.toISOString() ?? null,
      bCorrectedCanSubmitAt: gate?.toISOString() ?? null,
      bEffectiveMsAtInfo: at(task.bViewedAInfoAt),
      bEffectiveMsAtMaterials: at(task.bViewedAMaterialsAt),
      bEffectiveMsAtSubmit: at(task.bCompletedAt),
      bInfoDelayFromGateMs: delay(task.bViewedAInfoAt),
      bMaterialsDelayFromGateMs: delay(task.bViewedAMaterialsAt),
      bSubmitDelayFromGateMs: delay(task.bCompletedAt),
    };
  }

  private buildCompanyMetadata(
    session: SessionExportRecord,
    task: SessionExportRecord['tasks'][number],
    role: ParticipantRole | null,
  ) {
    const materials = normalizeMaterials(task.company.materials);
    const aMaterialExposure = this.bAOriginalMaterialsVisibleSummary(
      session,
      task,
      role,
    );
    return {
      company: {
        companyId: task.companyId,
        companyCode: this.companyCode(task.company),
        companyName: task.company.name,
        sequenceIndex: task.sequenceIndex,
        materialVersion: this.materialVersion(materials),
      },
      task: {
        taskAssignmentId: task.id,
        phase: task.phase,
        workSegmentFirstSeen: this.workSegmentFromSegmentIndex(
          this.taskFirstSeenSegment(session, task, role),
        ),
        internalRole: role,
        displayRole: this.displayRole(role),
        bSequenceIndex: task.bSequenceIndex,
        bAssignmentPath: this.bAssignmentPath(session, task.id),
        bAssignmentDetail: this.bAssignmentDetail(session, task.id),
        feedbackSendContext: this.feedbackSendContext(session, task, role),
      },
      materials: {
        companyId: task.companyId,
        materialVersion: this.materialVersion(materials),
        visibleMaterialIds: this.visibleMaterials(materials, role).map(
          (item) => item.id,
        ),
        visibleMaterialNames: this.visibleMaterials(materials, role).map(
          (item) => item.displayName,
        ),
        visibleScopes: this.visibleMaterials(materials, role).map((item) =>
          this.materialScope(item),
        ),
        diligenceMaterialIds: materials
          .filter((item) => this.materialScope(item) === 'diligence')
          .map((item) => item.id),
        managerMaterialIds: materials
          .filter((item) => this.materialScope(item) === 'manager')
          .map((item) => item.id),
        researchOnlyMaterialIds: materials
          .filter((item) => this.materialScope(item) === 'research')
          .map((item) => item.id),
        storageKeys: this.visibleMaterials(materials, role).map(
          (item) => item.storageKey,
        ),
      },
      timing: {
        aStartedAt: task.aStartedAt?.toISOString() ?? null,
        aDeadlineAt: task.aDeadlineAt?.toISOString() ?? null,
        aSubmittedAt: task.aSubmittedAt?.toISOString() ?? null,
        aUnlockedForBAt: task.aUnlockedForBAt?.toISOString() ?? null,
        bAssignedAt: this.bAssignedAt(session, task.id),
        bReviewCompletedAt: task.bReviewCompletedAt?.toISOString() ?? null,
        ...this.reviewTiming(session, task),
        bCanSubmitAt: task.bCanSubmitAt?.toISOString() ?? null,
        bViewedAInfoAt: task.bViewedAInfoAt?.toISOString() ?? null,
        ...this.handoffEvidence(session, task.id),
        bViewedAMaterialsAt: task.bViewedAMaterialsAt?.toISOString() ?? null,
        bAOriginalMaterialsVisibleMs: aMaterialExposure.visibleMs,
        bAOriginalMaterialsVisibleQualityFlags: aMaterialExposure.qualityFlags,
        bCompletedAt: task.bCompletedAt?.toISOString() ?? null,
      },
      aiState: {
        aAiLevelAtWindow: task.aAiLevelAtWindow,
        bPreAAiLevel: task.bPreAAiLevel,
        bPostAAiLevel: task.bPostAAiLevel,
        crossUpgradeBoundaryFlag: task.crossUpgradeBoundaryFlag,
      },
    };
  }

  private buildAnswerContent(
    task: SessionExportRecord['tasks'][number],
    role: ParticipantRole | null,
  ) {
    const isA = role === ParticipantRole.A;
    const payload = isA ? task.aDraft : task.bDraft;
    const draft = this.parseObject(payload);
    const assessment = typeof draft.overallAssessment === 'string' ? draft.overallAssessment.trim() : null;
    return {
      internalRole: role,
      displayRole: this.displayRole(role),
      taskAssignmentId: task.id,
      companyId: task.companyId,
      savedAt: task.updatedAt.toISOString(),
      submittedAt: isA
        ? (task.aSubmittedAt?.toISOString() ?? null)
        : (task.bCompletedAt?.toISOString() ?? null),
      submitType: isA && task.aSubmittedAt ? 'auto_or_system' : null,
      fields: payload ?? {},
      rawDraft: payload ?? {},
      observations: isA ? {
        handoffMemoChoice: draft.handoffMemoChoice ?? null,
        handoffMemoFilled: draft.handoffMemoFilled ?? (typeof draft.handoffMemo === 'string' ? !!draft.handoffMemo.trim() : null),
      } : {
        assessmentLength: assessment?.length ?? null,
        assessmentOver120: assessment === null ? null : assessment.length > 120,
        assessmentMentionsDecision: assessment === null ? null : assessment.includes('投资'),
      },
      rawFeedbackDraft:
        role === ParticipantRole.B ? (task.bFeedbackDraft ?? {}) : {},
    };
  }

  private buildVariables(
    session: SessionExportRecord,
    participant: ParticipantExportRecord,
    role: ParticipantRole | null,
    timestamps?: ReturnType<ExportService['buildTimestamps']>,
  ) {
    const participantId = participant.id;
    const formalSide = this.buildSideResponses(session, participantId);
    const practiceSide = this.buildSideResponses(session, participantId, 0);
    const messages = session.aiMessages.filter(
      (message) => message.participantId === participantId,
    );
    const formalQuestionnaires = session.questionnaireAnswers.filter(
      (item) =>
        item.participantId === participantId &&
        item.phase === ExperimentPhase.FORMAL,
    );
    const questionnaireResponseState = (segmentIndex: number) =>
      this.surveyEvidence(session, participantId, segmentIndex).responseState;
    const questionnairePayload = (segmentIndex: number) => {
      const value = formalQuestionnaires.find(
        (row) => row.segmentIndex === segmentIndex,
      )?.answers;
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    };
    const tasks = session.tasks.filter((task) =>
      this.taskTouchesParticipant(task, role),
    );
    const summarize = (phase: 'FORMAL' | 'PRACTICE' | 'ALL') => {
      const participantTasks = tasks.filter(t => phase === 'ALL' || t.phase === phase);
      const reviews = role === 'B' ? participantTasks.map(t => this.reviewTiming(session, t)) : [];
      const aiRows = messages.filter(m => phase === 'ALL' || this.messagePhase(m) === phase);
      const sideRows = phase === 'ALL' ? [...practiceSide, ...formalSide] : phase === 'FORMAL' ? formalSide : practiceSide;
      return {
        mainline: {
          companyCountTouched: participantTasks.length,
          companyCountCompleted: participantTasks.filter(t => role === 'A' ? t.aSubmittedAt : t.bCompletedAt).length,
          autoSubmittedCount: role === 'A' ? participantTasks.filter(t => t.aSubmittedAt).length : 0,
          viewedAInfoCount: role === 'B' ? participantTasks.filter(t => t.bViewedAInfoAt).length : 0,
          viewedAMaterialsCount: role === 'B' ? participantTasks.filter(t => t.bViewedAMaterialsAt).length : 0,
          meanTimeToViewASeconds: role === 'B' ? this.meanTimeToViewA(participantTasks) : null,
          meanBSubmitDelaySeconds: role === 'B' ? this.meanBSubmitDelay(participantTasks) : null,
          meanBInfoDelayFromGateMs: this.meanNumber(reviews.map(r => r?.bInfoDelayFromGateMs).filter((v): v is number => v != null)),
          meanBSubmitDelayFromGateMs: this.meanNumber(reviews.map(r => r?.bSubmitDelayFromGateMs).filter((v): v is number => v != null)),
        },
        ai: {
          mainAiRequestCount: aiRows.filter(m => m.contextType === 'main' && m.messageRole === 'user').length,
          sideAiRequestCount: aiRows.filter(m => m.contextType === 'side' && m.messageRole === 'user').length,
          basicRequestCount: aiRows.filter(m => m.aiLevel === AiLevel.BASIC && m.messageRole === 'user').length,
          advancedRequestCount: aiRows.filter(m => m.aiLevel === AiLevel.ADVANCED && m.messageRole === 'user').length,
          imageUploadCount: aiRows.filter(m => Array.isArray(m.attachments) && m.attachments.length > 0).length,
        },
        sideTask: {
          plannedCount: sideRows.length,
          releasedCount: sideRows.filter(row => row.shownAt).length,
          shownCount: sideRows.filter(row => row.shownAt).length,
          answeredCount: sideRows.filter(row => row.answeredAt).length,
          correctCount: sideRows.filter(row => row.isCorrect === true).length,
          accuracy: this.accuracy(sideRows),
          ...this.sideEvidence(sideRows),
        },
      };
    };
    const formal = summarize('FORMAL');
    const quiz = session.questionnaireAnswers.filter(row => row.participantId === participantId && row.phase === 'PRACTICE')
      .map(row => this.parseObject(row.answers).passed);
    return {
      schemaVersion: this.parseObject(session.experimentSnapshot).meeting13 ? 8 : 7,
      ...(this.parseObject(session.experimentSnapshot).meeting13 ? {
        meeting13: {
          policy:this.parseObject(session.experimentSnapshot).meeting13,
          reading:session.readingCredits.filter(c=>c.participantId===participantId),
          receipts:session.researchReceipts.filter(r=>r.participantId===participantId).map(r=>r.eventId),
          snapshots:role==='B'?session.tasks.filter(t=>t.phase==='FORMAL'&&this.taskTouchesParticipant(t,role))
            .map(t=>({taskAssignmentId:t.id,...this.nodes13(t)})):undefined,
        },
      }:{}),
      admission: admissionVariables(session.admissions?.find(r=>r.participantId===participantId)),
      presence: this.presenceVariables(session, participantId, role),
      ...formal,
      byPhase: { FORMAL: formal, PRACTICE: summarize('PRACTICE'), ALL: summarize('ALL') },
      participantId,
      sessionCode: session.code,
      role,
      displayRole: this.displayRole(role),
      treatments: {
        sideSchedule: this.snapshotValue(session, 'sideSchedule'),
        handoffVersion: this.snapshotValue(session, 'handoffVersion'),
        surveyRecordingVersion: this.snapshotValue(session, 'surveyRecordingVersion'),
        instructionVersion: this.snapshotValue(session, 'instructionVersion'),
        taskFormVersion: this.snapshotValue(session, 'taskFormVersion'),
        bTimingVersion: this.snapshotValue(session, 'bTimingVersion'),
        scoringRulesVersion: this.snapshotValue(session, 'scoringRulesVersion'),
        sideCorrectPoints: this.snapshotValue(session, 'sideCorrectPoints'),
        practiceTiming: this.buildPracticeTiming(session, participantId, role),
        experimentMode: session.experimentMode,
        experimentRunId: session.experimentRunId,
        experimentCondition: session.experimentCondition,
        aiEnabled: this.snapshotValue(session, 'aiEnabled'),
        aiCondition: this.snapshotValue(session, 'aiCondition'),
        aiConfigVersion: this.snapshotValue(session, 'aiConfigVersion'),
        upgradeCohort:
          session.upgradeCohort ?? this.snapshotValue(session, 'upgradeCohort'),
        sideDispatchMode:
          session.sideTaskConfig?.dispatchMode ??
          this.snapshotValue(session, 'sideDispatchMode'),
        narrativeGroup:
          session.sideTaskConfig?.narrativeGroup ??
          this.snapshotValue(session, 'narrativeGroup'),
        themeOrder:
          session.sideTaskConfig?.themeOrder ??
          this.snapshotValue(session, 'themeOrder') ??
          [],
        segmentAiStates: this.snapshotValue(session, 'segmentAiStates'),
      },
      instructions: this.buildInstructionVariables(session, participantId),
      timing:
        timestamps?.derived ??
        this.buildTimestamps(session, participant, role).derived,
      questionnaire: {
        practiceQuizAttempted: quiz.length > 0,
        practiceQuizPassed: quiz.includes(true) ? true : quiz.length && quiz.every(v => v === false) ? false : null,
        segmentSurveySubmittedCount: [2, 4, 6].filter((segmentIndex) =>
          formalQuestionnaires.some((row) => row.segmentIndex === segmentIndex),
        ).length,
        segment1Submitted: formalQuestionnaires.some(
          (row) => row.segmentIndex === 2,
        ),
        segment2Submitted: formalQuestionnaires.some(
          (row) => row.segmentIndex === 4,
        ),
        segment3Submitted: formalQuestionnaires.some(
          (row) => row.segmentIndex === 6,
        ),
        postSurveySubmitted: formalQuestionnaires.some(
          (row) => row.segmentIndex === 99,
        ),
        responseStateByStage: {
          segment1: questionnaireResponseState(2),
          segment2: questionnaireResponseState(4),
          segment3: questionnaireResponseState(6),
          postSurvey: questionnaireResponseState(99),
        },
        templateVersion:
          questionnairePayload(99)?.templateVersion ??
          questionnairePayload(6)?.templateVersion ??
          null,
        displayedItemCodesByStage: {
          segment1: questionnairePayload(2)?.displayedItemCodes ?? [],
          segment2: questionnairePayload(4)?.displayedItemCodes ?? [],
          segment3: questionnairePayload(6)?.displayedItemCodes ?? [],
          postSurvey: questionnairePayload(99)?.displayedItemCodes ?? [],
        },
        displayContextByStage: {
          segment1: questionnairePayload(2)?.displayContext ?? null,
          segment2: questionnairePayload(4)?.displayContext ?? null,
          segment3: questionnairePayload(6)?.displayContext ?? null,
          postSurvey: questionnairePayload(99)?.displayContext ?? null,
        },
        paymentPhoneConfirmed: session.progresses.some(
          (row) =>
            row.participantId === participantId &&
            row.stage === 'payment_phone_confirmed',
        ),
      },
      qualityFlags: this.buildQualityFlags(session, participantId),
    };
  }

  private handoffEvidence(session: SessionExportRecord, taskId: string) {
    const event = session.experimentEvents?.find(e => e.taskAssignmentId === taskId &&
      e.eventType === 'b_handoff_rendered' && e.participantId && e.participantId === session.pairings[0]?.participantBId);
    const payload = this.parseObject(event?.payload);
    return {
      handoffRenderedAt: event?.serverTime.toISOString() ?? null,
      handoffRenderedVersion: payload.version ?? null,
      handoffRowCount: payload.rowCount ?? null,
      handoffMissingCount: payload.missingCount ?? null,
    };
  }

  private conditions13(session:SessionExportRecord){
    const snapshot=this.parseObject(session.experimentSnapshot);
    const policy=this.parseObject(snapshot.meeting13);
    if(!snapshot.meeting13)return {};
    return {bankHash:policy.bankHash,policyHash:digest13(policy.policy),sidePairingVersion:snapshot.sidePairingVersion,
      paperCondition:snapshot.paperCondition,attentionRegime:snapshot.attentionRegime,collabSetting:snapshot.collabSetting,
      sideCorrectPoints:snapshot.sideCorrectPoints,scoringRulesVersion:snapshot.scoringRulesVersion};
  }

  private nodes13(task:SessionExportRecord['tasks'][number]) {
    if(!task.meeting13Evidence) return {};
    const evidence=this.parseObject(task.meeting13Evidence);
    const out:Record<string,unknown>={meeting13Evidence:evidence};
    for(const [node,key] of Object.entries({review:'review',preUnlock:'pre_unlock',preViewA:'pre_view_a',final:'final'})){
      const snap=this.parseObject(evidence[key]);
      if(!snap.capturedAt) continue;
      const draft=this.parseObject(snap.draft);
      const form=this.parseObject(draft.normal48);
      const count=(rows:unknown)=>Array.isArray(rows)?rows.filter(r=>r?.text?.trim()).length:null;
      out[node+'At']=snap.capturedAt;
      out[node+'Revision']=snap.revision;
      out[node+'ImportantOpportunityCount']=count(draft.opportunities);
      out[node+'ImportantRiskCount']=count(draft.risks);
      out[node+'Decision']=draft.finalDecision;
      out[node+'Confidence']=draft.confidence;
      let conflict=false;
      for(const direction of ['opportunity','risk']){
        let ones=0;
        for(const source of ['own','mentioned','other']){
          const cell=this.parseObject(this.parseObject(form[source])[direction]);
          const ids=Array.isArray(cell.selected)?cell.selected:[];
          if(ids.includes(1)) ones++;
          const prefix=node+source[0].toUpperCase()+source.slice(1)+direction[0].toUpperCase()+direction.slice(1);
          out[prefix+'Ids']=ids;
          out[prefix+'ZeroSelected']=cell.zeroSelected===true;
          out[prefix+'Unanswered']=!ids.length&&!cell.zeroSelected;
          out[prefix+'Count']=ids.length|| (cell.zeroSelected?0:null);
        }
        if(ones>1) conflict=true;
      }
      out[node+'Material1Conflict']=draft.normal48?conflict:null;
    }
    const firstMaterials=this.parseObject(evidence.first_materials);
    out.firstMaterialsAt=firstMaterials.capturedAt;
    out.firstMaterialsRevision=firstMaterials.revision;
    const before=this.parseObject(evidence.pre_unlock);
    const after=this.parseObject(evidence.final);
    if(before.draft&&after.draft) {
      const fields=(data:unknown)=>{
        const draft=this.parseObject(data);
        const grid=this.parseObject(draft.normal48);
        return [...['own','mentioned','other'].flatMap(key=>['opportunity','risk'].map(direction=>{
          const cell=this.parseObject(this.parseObject(grid[key])[direction]);
          return [cell.zeroSelected,Array.isArray(cell.selected)?[...cell.selected].sort():null];
        })),draft.opportunities,draft.risks,draft.finalDecision,draft.confidence];
      };
      const final=fields(after.draft);
      const changes=fields(before.draft).filter((field,i)=>JSON.stringify(field)!==JSON.stringify(final[i])).length;
      out.changedSinceUnlock=changes>0;
      out.changedFieldCount=changes;
    }
    return out;
  }

  private addResearchRows(
    tables: ResearchTables, session: SessionExportRecord, participant: ParticipantExportRecord,
    partnerParticipantId: string | undefined, v: ReturnType<ExportService['buildVariables']>,
    ts: ReturnType<ExportService['buildTimestamps']>,
  ) {
    const { participantId, role, sessionCode } = v;
    const snapshot=this.parseObject(session.experimentSnapshot);
    const modern=Boolean(snapshot.meeting13);
    const base = { ...this.conditions13(session), sessionCode, participantId, role, experimentCondition: session.experimentCondition,
      conditionDesignVersion:snapshot.conditionDesignVersion,taskFormVariant:this.parseObject(snapshot.taskFormVariant)[role??''],
      aiWelcomeVersion:snapshot.aiWelcomeVersion };
    const visits=new Map<string,Record<string,unknown>>();
    const receipts=(session.researchReceipts??[]).filter(e=>e.participantId===participantId)
      .map(e=>({...e,data:this.parseObject(e.body)}));
    const counts:Record<string,number>={};
    const details=new Map<string,Record<string,unknown>>();
    const tally=(key:string,n=1)=>{counts[key]=(counts[key]??0)+n;};
    if(modern && ts.formalWorkSegments.some(segment=>segment.startedAt)) {
      for(const key of ['laterCount','goCount','entryCount','confirmEnterCount','confirmStayCount','confirmUnselectedCount','materialActionCount']) tally(key,0);
      for(const e of receipts) {
        if(e.kind==='material') tally('materialActionCount');
        if(e.kind!=='entry') continue;
        tally('entryCount');
        const d=e.data;
        const choice=receipts.find(r=>r.kind==='choice'&&r.data.id===d.id);
        const confirm=receipts.find(r=>r.kind==='confirm'&&r.data.id===d.id);
        if(d.confirm) tally(!choice||choice.data.outcome==='unselected_segment_end'?'confirmUnselectedCount':
          choice.data.outcome==='enter'?'confirmEnterCount':'confirmStayCount');
        const key=d.visitId??receipts.find(r=>r.kind==='closed'&&r.data.id===d.id)?.data.visitId;
        const visit=key?ts.sideSwitches.find(row=>row.visitId===key && row.segmentIndex===e.segmentIndex):undefined;
        const link={entryId:d.id,entrySource:d.source,reminderId:d.reminderId,confirmId:d.confirm?d.id:null};
        if(visit) visits.set(String(visit.switchId),link);
        tables.add('reminders',{...base,switchId:visit?.switchId,recordKind:'entry',recordId:d.id,entryId:d.id,entrySource:d.source,
          workSegment:(e.segmentIndex+1)/2,segmentIndex:e.segmentIndex,reminderId:d.reminderId??d.linkedId,
          confirmId:d.confirm?d.id:null,pendingCountAtClick:d.pendingCount,
          taskAssignmentId:d.taskAssignmentId,companyId:d.companyId,
          shownAt:confirm?.clientAt,shown:confirm?true:null,visibleMs:choice?.data.visibleMs,
          pendingCountAtShow:confirm?.data.pendingCount,aiStreamingAtShow:confirm?.data.aiStreaming,
          resolvedAt:choice?.clientAt,outcomeDetail:choice?.data.outcome,durationMs:choice?.data.durationMs});
      }
    }
    const flag = (code: string, detail: string, reference?: string) =>
      tables.add('quality', { ...base, flag: code, detail, reference });
    for (const code of v.qualityFlags) flag(code, '见 variables.json.qualityFlags 与 online_integrity.json');
    for (const code of ts.qualityFlags) flag(code, '见 timestamps.json.qualityFlags');
    if (!v.treatments.scoringRulesVersion) flag('missing_rules_version', '旧局不按现行规则补分');
    if (v.questionnaire.practiceQuizAttempted && v.questionnaire.practiceQuizPassed !== true)
      flag('quiz_no_confirmed_pass', '无明确通过记录');
    const side = this.buildSideResponses(session, participantId);
    const messages = session.aiMessages.filter(m => m.participantId === participantId);
    const timelines = ts.companyTimelines.filter(t => t.phase === 'FORMAL');
    const submitted: Date[] = [];
    for (const timeline of timelines) {
      const task = session.tasks.find(t => t.id === timeline.taskAssignmentId)!;
      const metadata = this.buildCompanyMetadata(session, task, role);
      const answer = this.buildAnswerContent(task, role);
      if(modern&&role==='B'&&task.bCanSubmitAt&&!this.parseObject(task.meeting13Evidence).pre_unlock) flag('unlock_snapshot_missing','缺少开放前草稿',task.id);
      const memo=this.parseObject(task.aDraft).handoffMemo;
      const clues=this.parseObject(task.aDraft).materialClues;
      tables.add(role === 'A' ? 'a' : 'b', {
        ...(modern&&role==='A'?{handoffMemo:memo,cluesMentionOrdinary:clues==null?null:JSON.stringify(clues).includes('普通'),
          cluesMentionImportant:clues==null?null:JSON.stringify(clues).includes('重要')}:{}),
        ...(role==='B'?this.nodes13(task):{}),
        ...base, ...timeline, ...metadata.company, ...metadata.task, ...metadata.timing, ...metadata.aiState,
        ...answer, ...answer.observations,
      });
      if (answer.submittedAt) submitted.push(new Date(answer.submittedAt));
      else flag('company_unsubmitted', '保留草稿，未交卷', task.id);
      if (!timeline.workSegment) flag('unknown_company_start', '无法定位本角色首次开始段', task.id);
      if (timeline.bReview?.bEarlyViewFlag) flag('early_b_view', 'B早于校正门槛查看', task.id);
      if (timeline.bReview?.bEarlySubmitFlag) flag('early_b_submit', 'B早于校正门槛提交', task.id);
      if (role === 'B') for (const code of metadata.timing.bAOriginalMaterialsVisibleQualityFlags)
        flag(code, 'A材料可见窗口需复核', task.id);
    }
    for (const [i, segment] of ts.formalWorkSegments.entries()) {
      const rows = side.filter(r => r.segmentIndex === segment.segmentIndex);
      const instruction = v.instructions.bySegment[i];
      const schedule = this.parseObject(v.treatments.sideSchedule);
      const within = (r: typeof rows[number]) => !!(segment.startedAt && segment.plannedEndsAt && r.scheduledAt
        && Date.parse(r.scheduledAt) >= Date.parse(segment.startedAt) && Date.parse(r.scheduledAt) < Date.parse(segment.plannedEndsAt));
      const scheduledInWindow = segment.startedAt && segment.plannedEndsAt ? rows.filter(within).length : null;
      let paperDigest:string|undefined;
      const totals:Record<string,number>={};
      if(modern && segment.startedAt){
        const events=receipts.filter(e=>e.segmentIndex===segment.segmentIndex);
        const confirmations=events.filter(e=>e.kind==='entry'&&e.data.confirm);
        const selected=confirmations.map(e=>events.find(c=>c.kind==='choice'&&c.data.id===e.data.id)?.data.outcome);
        const plans=session.sideTaskPlans.filter(p=>p.segmentIndex===segment.segmentIndex);
        const paper=(session as SessionExportRecord&{papers13?:{segmentIndex:number;digest:string;slots:unknown}[]}).papers13?.find(p=>p.segmentIndex===i+1);
        const slots=Array.isArray(paper?.slots)?paper.slots:[];
        const collab=snapshot.collabSetting==='info_collab';
        if(!paper||digest13(slots)!==paper.digest||plans.some(p=>slots[p.queueOrder-1]?.[collab?'collab':'neutral']!==p.item.itemCode))
          flag('paper_mismatch','区组卷与本段计划不一致',String(i+1));
        paperDigest=paper?.digest;
        for(const p of plans) details.set(p.id,{pairedItemCode:slots[p.queueOrder-1]?.[collab?'neutral':'collab']});
        Object.assign(totals,{
          sharedCount:plans.filter(p=>p.slotRole==='shared_neutral').length,
          exclusiveCount:plans.filter(p=>p.slotRole!=='shared_neutral').length,
          totalChars:plans.reduce((n,p)=>n+(p.itemCharCount??0),0),
          entryCount:events.filter(e=>e.kind==='entry').length,
          materialActionCount:events.filter(e=>e.kind==='material').length,
          confirmEnterCount:selected.filter(s=>s==='enter').length,
          confirmStayCount:selected.filter(s=>typeof s==='string'&&s.startsWith('stay_')).length,
          confirmUnselectedCount:selected.filter(s=>!s||s==='unselected_segment_end').length,
          laterCount:events.filter(e=>e.kind==='choice'&&e.data.outcome==='later').length,
          goCount:events.filter(e=>e.kind==='choice'&&e.data.outcome==='go').length,
        });
      }
      if(modern && segment.startedAt) for(const type of ['modal','ticker']){
        for(const state of ['Planned','Shown','Skipped','Unknown']) totals[type+state+'Count']=0;
        for(const plan of session.sideTaskPlans.filter(p=>p.segmentIndex===segment.segmentIndex&&p.plannedReminderType===type)){
          const related=receipts.filter(r=>r.data.id===plan.id||r.data.planId===plan.id);
          const shown=related.find(r=>r.kind==='shown');
          const skipped=related.find(r=>r.kind==='skipped');
          const choice=related.find(r=>r.kind==='choice');
          const permitted=related.some(r=>r.kind==='permit');
          const state=shown?'Shown':skipped&&(!permitted||skipped.data.reason!=='missed_while_disconnected_or_reload')?'Skipped':'Unknown';
          if(shown&&!permitted) flag('timing_uncertain','呈现回执未关联服务端许可',plan.id);
          totals[type+'PlannedCount']++;
          totals[type+state+'Count']++;
          if(state==='Unknown' && plan.scheduledAt && plan.scheduledAt.getTime()<=Date.now())
            flag('missing_receipt','缺少呈现或跳过回执',plan.id);
          if(related.filter(r=>r.kind==='shown').length>1) flag('duplicate_display','多次展示回执',plan.id);
          if(choice?.data.outcome==='go') tally('goCount');
          if(choice?.data.outcome==='later') tally('laterCount');
          const detail={reminderShown:shown?true:state==='Skipped'?false:null,reminderSkipReason:state==='Skipped'?skipped?.data.reason:null,
            modalChoice:choice?.data.outcome};
          details.set(plan.id,{...details.get(plan.id),...detail});
          tables.add('reminders',{...base,recordKind:type,recordId:plan.id,planId:plan.id,reminderId:plan.id,
            segmentIndex:plan.segmentIndex,workSegment:i+1,queueOrder:plan.queueOrder,plannedAt:plan.scheduledAt,
            shownAt:shown?.clientAt,resolvedAt:choice?.clientAt,durationMs:choice?.data.durationMs,
            visibleMs:choice?.data.visibleMs,aiStreamingAtShow:shown?.data.aiStreaming,
            taskAssignmentId:shown?.data.taskAssignmentId,companyId:shown?.data.companyId,
            shown:detail.reminderShown,skipReason:detail.reminderSkipReason,pendingCountAtShow:shown?.data.pendingCount,
            outcomeGroup:state,outcomeDetail:choice?.data.outcome});
        }
      }
      for(const [key,n] of Object.entries(totals)) if(/^(modal|ticker)/.test(key)) tally(key,n);
      tables.add('segments', {
        ...totals,paperDigest,creditedMs:session.readingCredits?.find(c=>c.participantId===participantId&&c.segmentIndex===i+1)?.creditedMs,
        scheduleVersion: schedule.version, intervalSec: schedule.sideTaskContinuousIntervalSec,
        jitterSec: schedule.sideTaskContinuousJitterSec, batchTriggerSec: schedule.sideTaskBatchTriggerSec,
        scheduledInWindow,
        ...base, ...segment, ...instruction, aiLevel: this.segmentAiLevel(session, i+1),
        themeLabel: this.themeForSegment(session, i+1),
        companiesStarted: timelines.filter(t => t.workSegment === i+1).length,
        companiesSubmitted: submitted.filter(time => segment.startedAt && segment.endedAt &&
          +time >= Date.parse(segment.startedAt) && +time <= Date.parse(segment.endedAt)).length,
        plannedCount: rows.length, answeredCount: rows.filter(r => r.answeredAt).length,
        correctCount: rows.filter(r => r.isCorrect).length, accuracy: this.accuracy(rows),
        ...this.sideEvidence(rows),
        aiRequestCount: messages.filter(m => m.messageRole === 'user' && this.messagePhase(m) === 'FORMAL'
          && m.segmentIndex === segment.segmentIndex).length,
        responseState: Object.values(v.questionnaire.responseStateByStage)[i],
      });
      if (segment.durationMs !== null && (segment.validDurationMs! < 0 || segment.validDurationMs! > segment.durationMs ||
        segment.validMainMs! + segment.validSideMs! !== segment.validDurationMs))
        flag('time_balance', '时长分解不平衡', String(i+1));
      if (rows.length !== (modern?60:40)) flag('side_plan_size', `本段有${rows.length}个计划，核对版本`, String(i+1));
      if (scheduledInWindow !== null && scheduledInWindow !== rows.length)
        flag('side_schedule_window', `段内计划${scheduledInWindow}/${rows.length}，核对提前、越界或未排程`, String(i+1));
      if (segment.actualCompletedAt && rows.some(r => !r.releaseEventAt))
        flag('side_personal_release_gap', `个人到达事件${rows.filter(r => r.releaseEventAt).length}/${rows.length}，不推定已阅读`, String(i+1));
    }
    for (const row of side) {
      const value = v.treatments.sideCorrectPoints;
      const plan=session.sideTaskPlans.find(p=>p.id===row.planId);
      tables.add('side', { ...base, ...row,
        ...details.get(row.planId),slotRole:plan?.slotRole,itemCharCount:plan?.itemCharCount,
        plannedReminderType:plan?.plannedReminderType,sideCorrectPoints:modern?value:null,
        points: typeof value !== 'number' || (row.answeredAt ? row.isCorrect === null : modern?!row.releaseEventAt:!row.shownAt) ? null : row.isCorrect ? value : 0,
      });
      if (row.answeredAt && (row.reactionTimeMs === null || row.isCorrect === null))
        flag('side_answer_incomplete', '作答缺反应时或正误', row.planId);
      if (row.viewContinuityRisk) flag('side_view_continuity', '累计展示记录可能不连续', row.planId);
      if (row.answerRecordCount > 1) flag('side_answer_duplicate', '同题多条答案，核验原始记录', row.planId);
      const clicks = session.experimentEvents.filter(e => e.participantId === participantId &&
        e.sideTaskPlanId === row.planId && e.eventType === 'side_activity' && this.payloadString(e.payload,'activityKind') === 'answer');
      if (clicks.length && !row.answeredAt) flag('side_answer_unconfirmed', '有点击无入库答案，不补交', row.planId);
      if (clicks.length > 1) flag('side_multiple_clicks', '多次点击，按入库答案核查', row.planId);
    }
    tables.add('participants', {
      ...counts,
      ...(modern?{paperCondition:snapshot.paperCondition,attentionRegime:snapshot.attentionRegime,collabSetting:snapshot.collabSetting,
        sidePairingVersion:snapshot.sidePairingVersion,bankHash:this.parseObject(snapshot.meeting13).bankHash}:{}),
      ...v.treatments, ...base, ...v.ai, ...v.mainline, ...v.sideTask, ...v.timing, ...v.presence, ...v.admission,
      ...v.questionnaire, phone: participant.phone, partnerParticipantId, qualityFlags: v.qualityFlags,
    });
    for (const visit of ts.sideSwitches) tables.add('switches', { ...base, ...visit, ...visits.get(String(visit.switchId)), ...this.parseObject(visit.restart), restartDelayIncludingMaterialMs:visit.restartDelayIncludingMaterialMs, recoveryCensorReason:visit.recoveryCensorReason });
    const requests = new Map<string, typeof messages>();
    for (const message of messages) {
      const rows = requests.get(message.requestId) ?? [];
      rows.push(message);
      requests.set(message.requestId, rows);
    }
    for (const [requestId, rows] of requests) {
      const users = rows.filter(m => m.messageRole === 'user');
      const replies = rows.filter(m => m.messageRole === 'assistant');
      const [user] = users, [reply] = replies;
      const first = user ?? rows[0];
      const wait = ts.aiWaitWindows.find(w => w.requestId === requestId);
      if (rows.some(m => m.contextType === 'main' && !session.tasks.some(t =>
        t.id === m.taskAssignmentId && t.companyId === m.companyId && this.taskTouchesParticipant(t, role))))
        flag('unassigned_ai', '公司目录无法完整关联，查个人 ai_messages.jsonl', requestId);
      if (reply && !reply.errorMessage && this.aiMeasurements(reply).aiConfigVersion && user?.firstVisibleLatencyMs == null)
        flag('ai_first_visible_missing', '未确认首可见，不按零处理', requestId);
      tables.add('ai', {
        ...base, ...first, ...this.aiMeasurements(reply ?? first),
        captureAllowed:modern?Boolean(v.treatments.aiEnabled)&&this.messagePhase(first)==='FORMAL'&&this.segmentAiLevel(session,this.workSegmentFromSegmentIndex(first.segmentIndex)??0)==='ADVANCED':null,
        workSegment: this.workSegmentFromSegmentIndex(first.segmentIndex),
        startedAt: user?.createdAt, endedAt: reply?.completedAt, ...wait,
        phase: this.messagePhase(first), userCount: users.length, assistantCount: replies.length,
        question: user?.content, response: reply?.content, modelVersion: reply?.modelVersion ?? first.modelVersion,
        providerStatus: reply?.providerStatus ?? first.providerStatus, latencyMs: reply?.latencyMs ?? first.latencyMs,
      });
      if (users.length !== 1 || replies.length !== 1 || this.messagePhase(first) === 'UNKNOWN')
        flag('ai_pair_review', '非一问一答或阶段未知', requestId);
    }
    for (const index of [0,2,4,6,99]) {
      const responses = session.questionnaireAnswers.filter(r => r.participantId === participantId && r.segmentIndex === index);
      const draft = session.questionnaireDrafts.find(r => r.participantId === participantId && r.segmentIndex === index);
      const evidence = index === 0 ? { responseState: responses.length ? 'submitted' : 'no_record' }
        : this.surveyEvidence(session, participantId, index);
      if (!responses.length && index !== 0) flag(`survey_${evidence.responseState}`,
        draft ? '仅有草稿，非正式答卷' : evidence.responseState === 'activity_only'
          ? '有页面操作证据，无正式答卷' : '无操作或答卷证据，不能推断主动跳过', String(index));
      for (let i = 0; i < Math.max(1, responses.length); i++) {
        const row = responses[i];
        const payload = this.parseObject(row?.answers);
        const values = this.parseObject(row ? payload.selectedAnswers ?? payload.answers ?? row.answers : draft?.answers);
        const { templateItemsSource, templateItems } = this.questionnaireItems(row);
        const items = templateItemsSource === 'submission_snapshot' && Array.isArray(templateItems) ? templateItems : [];
        const displayed: string[] = Array.isArray(payload.displayedItemCodes) ? payload.displayedItemCodes : [];
        const codes = new Set([...displayed, ...Object.keys(values)]);
        if (row && templateItemsSource !== 'submission_snapshot')
          flag('missing_question_snapshot', '无提交题面，不按当前模板重判', `${index}:${i+1}`);
        for (const itemCode of codes.size ? codes : [null]) {
          const item = items.find(q => (q?.code ?? q?.id) === itemCode);
          tables.add('surveys', {
            ...base, segmentIndex: index, attemptNo: row ? i+1 : 0, itemCode,
            ...evidence,
            templateId: row?.templateId ?? draft?.templateId, templateVersion: payload.templateVersion, templateItemsSource,
            displayed: itemCode && displayed.length ? displayed.includes(itemCode.replace(/__followup$/, '')) : null,
            prompt: item?.prompt ?? item?.text ?? item?.label,
            answer: itemCode && row ? values[itemCode] : null, draftAnswer: itemCode && !row ? values[itemCode] : null,
            submittedAt: row?.submittedAt, correctCount: payload.correctCount, passCount: payload.passCount, passed: payload.passed,
          });
        }
      }
    }
  }

  private async writeSelfCheck(
    outputDir: string,
    sessions: SessionExportRecord[],
    counts: Record<string, number>,
  ) {
    await this.writeDynamicSelfCheck(outputDir, sessions, counts);
  }

  private async writeDynamicSelfCheck(
    outputDir: string,
    sessions: SessionExportRecord[],
    counts: Record<string, number>,
  ) {
    const participantRecords = sessions.flatMap((session) =>
      this.getParticipants(session).map((participant) => ({
        session,
        participant,
        role: this.resolveParticipantRole(session, participant.id),
        dir: join(
          outputDir,
          'sessions',
          session.code,
          'participants',
          participant.id,
        ),
      })),
    );
    const allAiMessages = sessions.flatMap((session) => session.aiMessages);
    const mainAiUserMessages = allAiMessages.filter(
      (message) =>
        message.contextType === 'main' && message.messageRole === 'user',
    );
    const sideAiUserMessages = allAiMessages.filter(
      (message) =>
        message.contextType === 'side' && message.messageRole === 'user',
    );
    const allSideRows = participantRecords.flatMap(({ session, participant }) =>
      this.buildSideResponses(session, participant.id),
    );
    const answeredSideRows = allSideRows.filter((row) => row.answeredAt);
    const missingParticipantFiles = participantRecords.flatMap(({ dir }) =>
      [
        'participant_metadata.json',
        'variables.json',
        'timestamps.json',
        join('questionnaires', 'practice_quiz.json'),
        join('questionnaires', 'segment_1.json'),
        join('questionnaires', 'segment_2.json'),
        join('questionnaires', 'segment_3.json'),
        join('questionnaires', 'post_survey.json'),
        join('practice_round', 'round_metadata.json'),
        join('side_tasks', 'side_plan.json'),
        join('side_tasks', 'side_responses.jsonl'),
        join('side_tasks', 'side_events.jsonl'),
        join('events', 'events.jsonl'),
      ].filter((relativePath) => !existsSync(join(dir, relativePath))),
    );
    const companyFileIssues = participantRecords.flatMap(
      ({ session, participant, role, dir }) =>
        session.tasks
          .filter((task) => this.taskTouchesParticipant(task, role))
          .flatMap((task) => {
            const workSegment =
              task.phase === ExperimentPhase.PRACTICE
                ? null
                : (this.workSegmentFromSegmentIndex(
                    this.taskFirstSeenSegment(session, task, role),
                  ) ?? 1);
            const base =
              task.phase === ExperimentPhase.PRACTICE
                ? join(
                    dir,
                    'practice_round',
                    'companies',
                    this.companyDirName(task.company),
                  )
                : join(
                    dir,
                    'formal_segments',
                    `segment_${workSegment}`,
                    'companies',
                    this.companyDirName(task.company),
                  );
            return [
              'company_metadata.json',
              'answer_content.json',
              'ai_chat.jsonl',
              'snapshots.jsonl',
            ]
              .map((filename) => join(base, filename))
              .filter((filePath) => !existsSync(filePath))
              .map((filePath) => `${participant.id}:${filePath}`);
          }),
    );
    const attachmentIssues = this.findAttachmentExportIssues(
      outputDir,
      sessions,
    );
    const sideRowsWithBadCorrectness = answeredSideRows.filter(
      (row) => row.isCorrect === null,
    );
    const negativeReactionRows = allSideRows.filter(
      (row) => row.reactionTimeMs !== null && row.reactionTimeMs < 0,
    );
    const mainAiWithoutAttribution = mainAiUserMessages.filter(
      (message) =>
        message.segmentIndex === null ||
        message.segmentIndex === undefined ||
        !message.taskAssignmentId ||
        !message.companyId,
    );
    const sideAiWithoutPlan = sideAiUserMessages.filter(
      (message) => !message.sideTaskPlanId,
    );
    const participantsWithoutLogin = participantRecords.filter(
      ({ session, participant }) =>
        !session.experimentEvents.some(
          (event) =>
            event.participantId === participant.id &&
            event.eventType === 'participant_login',
        ),
    );

    const rows: SelfCheckRow[] = [
      this.selfCheckRow(
        'session metadata / randomization',
        'Session, RandomizationAudit',
        'export generation',
        'sessions/*/session_metadata.json, randomization.json',
        sessions.every(
          (session) =>
            existsSync(
              join(
                outputDir,
                'sessions',
                session.code,
                'session_metadata.json',
              ),
            ) &&
            existsSync(
              join(outputDir, 'sessions', session.code, 'randomization.json'),
            ),
        ),
        `${sessions.length} sessions checked`,
      ),
      this.selfCheckRow(
        'participant tree and core files',
        'Participant, Pairing, QuestionnaireResponse',
        'export generation',
        'sessions/*/participants/*',
        missingParticipantFiles.length === 0,
        missingParticipantFiles.length
          ? `missing ${missingParticipantFiles.length} participant files`
          : `${participantRecords.length} participant folders checked`,
      ),
      this.selfCheckRow(
        'company metadata / answers / snapshots / main AI files',
        'TaskAssignment, Company, TaskSnapshot, AiMessageLog',
        'task save, segment freeze, AI request, export generation',
        'practice_round/companies/*, formal_segments/*/companies/*',
        companyFileIssues.length === 0,
        companyFileIssues.length
          ? `missing ${companyFileIssues.length} company files`
          : 'company files exist for touched tasks',
      ),
      this.selfCheckRow(
        'image attachments',
        'AiMessageLog.attachments, storage/attachments',
        'AI image upload / export generation',
        'participants/*/attachments/images + ai_chat.jsonl',
        attachmentIssues.length === 0,
        attachmentIssues.length
          ? `attachment issues: ${attachmentIssues.slice(0, 3).join('; ')}`
          : 'attachment JSON paths resolve inside participant attachments folder',
      ),
      this.selfCheckRow(
        'side task correctness',
        'SideTaskPlan, SideTaskItem.goldAnswer, SideTaskExposureLog',
        'side task answer / export generation',
        'side_tasks/side_responses.jsonl, variables.json',
        sideRowsWithBadCorrectness.length === 0,
        sideRowsWithBadCorrectness.length
          ? `${sideRowsWithBadCorrectness.length} answered rows cannot map selected answer to gold answer`
          : `${answeredSideRows.length} answered side rows checked`,
      ),
      this.selfCheckRow(
        'side task reaction time',
        'SideTaskExposureLog',
        'side task opened / answered',
        'side_tasks/side_responses.jsonl',
        negativeReactionRows.length === 0,
        negativeReactionRows.length
          ? `${negativeReactionRows.length} rows have negative reactionTimeMs`
          : 'reactionTimeMs is null or non-negative',
      ),
      this.selfCheckRow(
        'main AI task attribution',
        'AiMessageLog',
        'main AI request',
        'companies/*/ai_chat.jsonl',
        mainAiWithoutAttribution.length === 0,
        mainAiWithoutAttribution.length
          ? `${mainAiWithoutAttribution.length} main AI user messages have incomplete company/task/segment attribution`
          : mainAiUserMessages.length
            ? 'main AI user messages include companyId, taskAssignmentId, and segmentIndex'
            : 'no main AI requests in export scope',
        mainAiWithoutAttribution.length ? '有风险' : undefined,
      ),
      this.selfCheckRow(
        'side AI task attribution',
        'AiMessageLog',
        'side AI request',
        'side_tasks/side_ai_chat.jsonl',
        sideAiUserMessages.every(
          (message) => message.phase !== null && message.segmentIndex !== null,
        ),
        sideAiWithoutPlan.length
          ? `${sideAiWithoutPlan.length} side AI user messages have no sideTaskPlanId`
          : 'side AI messages include phase, segmentIndex, and selected sideTaskPlanId when available',
        sideAiWithoutPlan.length ? '有风险' : undefined,
      ),
      this.selfCheckRow(
        'login / ready events',
        'ExperimentEvent',
        'auth login / ready click',
        'participant_metadata.json, events/events.jsonl',
        participantsWithoutLogin.length === 0,
        participantsWithoutLogin.length
          ? `${participantsWithoutLogin.length} participants have no participant_login event; old sessions may fall back to Participant.createdAt`
          : 'participant_login events exist for exported participants',
        participantsWithoutLogin.length ? '有风险' : undefined,
      ),
      this.selfCheckRow(
        'variables.json summaries',
        'export post-processing',
        'export generation',
        'participants/*/variables.json',
        participantRecords.every(({ dir }) =>
          existsSync(join(dir, 'variables.json')),
        ),
        'core treatment, mainline, AI, side-task, and questionnaire summaries are present',
      ),
      this.selfCheckRow(
        'timestamp variables',
        'ExperimentEvent, AiMessageLog, SideTaskExposureLog, SessionSegmentState, TaskAssignment',
        'timestamp events, AI request, side task exposure, export generation',
        'participants/*/timestamps.json, variables.json.timing',
        participantRecords.every(({ dir }) =>
          existsSync(join(dir, 'timestamps.json')),
        ),
        'participant-level timestamp timelines and derived timing summaries are present',
      ),
      {
        variable: 'paper scoring / gold facts / complex attention variables',
        source: 'future scoring and behavior modules',
        trigger: 'post-experiment analysis',
        exportLocation: 'not in phase-one export tree',
        status: '后续模块',
        notes: 'kept out of the first recording layer by design',
      },
      {
        variable: 'AI adoption rate',
        source: 'AI logs + final text + future coding/similarity logic',
        trigger: 'post-processing',
        exportLocation: 'derived from ai_chat.jsonl and answer_content.json',
        status: '可后处理',
        notes:
          'raw logs and final drafts are saved; direct adoption score is not stored',
      },
    ];

    const expected = {
      teams: sessions.length, participants: participantRecords.length, segments: participantRecords.length * 3,
      side: participantRecords.reduce((n, p) => n + p.session.sideTaskPlans.filter(r => [1,3,5].includes(r.segmentIndex)).length, 0),
      a: participantRecords.reduce((n,p) => n + p.session.tasks.filter(t => t.phase === 'FORMAL' && p.role === 'A' && this.taskTouchesParticipant(t, 'A')).length, 0),
      b: participantRecords.reduce((n,p) => n + p.session.tasks.filter(t => t.phase === 'FORMAL' && p.role === 'B' && this.taskTouchesParticipant(t, 'B')).length, 0),
      ai: participantRecords.reduce((n, p) => n + new Set(p.session.aiMessages
        .filter(m => m.participantId === p.participant.id).map(m => m.requestId)).size, 0),
      collaboration: sessions.reduce((n,s) => n + s.tasks.filter(t => t.phase === 'FORMAL' &&
        (this.taskTouchesParticipant(t, 'A') || this.taskTouchesParticipant(t, 'B'))).length, 0),
    };
    for (const [id, count] of Object.entries(expected)) {
      const name = schema[id as keyof typeof expected].name;
      rows.push(this.selfCheckRow(name, 'session records', 'export', `analysis/${name}`,
        counts[name] === count, `expected ${count}, exported ${counts[name]}`));
    }
    const reviews = counts[schema.quality.name];
    rows.push(this.selfCheckRow('研究质量复核', '参与者与任务', 'export', `analysis/${schema.quality.name}`,
      !reviews, `${reviews} 条复核标记，不自动排除`, reviews ? '有风险' : undefined));
    const header =
      '| 文档变量 / 记录项 | 保存来源表或文件 | 写入触发点 | 导出位置 | 状态 | 备注与风险 |';
    const sep = '|---|---|---|---|---|---|';
    const body = rows
      .map(
        (row) =>
          `| ${row.variable} | ${row.source} | ${row.trigger} | ${row.exportLocation} | ${row.status} | ${row.notes} |`,
      )
      .join('\n');
    await this.storage.writeJson(
      join(outputDir, 'variable_implementation_summary.json'),
      {
        checkedAt: new Date().toISOString(),
        rawSaved: rows
          .filter((row) => row.status === '已通过')
          .map((row) => row.variable),
        risks: rows
          .filter((row) => row.status === '有风险')
          .map((row) => ({ variable: row.variable, notes: row.notes })),
        missingSource: rows
          .filter((row) => row.status === '缺失')
          .map((row) => ({ variable: row.variable, notes: row.notes })),
        postProcessable: rows
          .filter((row) => row.status === '可后处理')
          .map((row) => row.variable),
        outOfPhaseOne: rows
          .filter((row) => row.status === '后续模块')
          .map((row) => row.variable),
      },
    );
    await this.storage.writeJsonl(
      join(outputDir, 'variable_implementation_checklist.jsonl'),
      rows,
    );
    await this.storage.writeJson(
      join(outputDir, 'variable_implementation_checklist_meta.json'),
      {
        markdownFilename: 'variable_implementation_checklist.md',
        mode: 'dynamic_export_self_check',
      },
    );
    const fs = await import('fs/promises');
    await fs.writeFile(
      join(outputDir, 'variable_implementation_checklist.md'),
      `${header}\n${sep}\n${body}\n`,
      'utf8',
    );
  }

  private selfCheckRow(
    variable: string,
    source: string,
    trigger: string,
    exportLocation: string,
    passed: boolean,
    notes: string,
    overrideStatus?: SelfCheckRow['status'],
  ): SelfCheckRow {
    return {
      variable,
      source,
      trigger,
      exportLocation,
      status: overrideStatus ?? (passed ? '已通过' : '缺失'),
      notes,
    };
  }

  private findAttachmentExportIssues(
    outputDir: string,
    sessions: SessionExportRecord[],
  ) {
    const issues: string[] = [];
    for (const session of sessions) {
      for (const participant of this.getParticipants(session)) {
        const participantDir = join(
          outputDir,
          'sessions',
          session.code,
          'participants',
          participant.id,
        );
        const rows = session.aiMessages.filter(
          (message) => message.participantId === participant.id,
        );
        for (const row of rows) {
          const attachments = Array.isArray(row.attachments)
            ? row.attachments
            : [];
          for (const attachment of attachments) {
            if (!attachment || typeof attachment !== 'object') continue;
            const relativePath = this.exportAttachmentRelativePath(
              attachment as Record<string, unknown>,
            );
            if (!relativePath.startsWith('attachments/')) {
              issues.push(
                `${participant.id}:${relativePath}:not participant-relative`,
              );
              continue;
            }
            if (!existsSync(join(participantDir, relativePath))) {
              issues.push(`${participant.id}:${relativePath}:missing file`);
            }
          }
        }
      }
    }
    return issues;
  }

  private parseScope(value: Prisma.JsonValue): ExportScope {
    const raw = this.parseObject(value);
    const sessionCodes = Array.isArray(raw.sessionCodes)
      ? raw.sessionCodes.map((item) => String(item)).filter(Boolean)
      : [];
    return {
      sessionCodes,
      includeIncompleteSessions: raw.includeIncompleteSessions !== false,
    };
  }

  private getParticipants(
    session: SessionExportRecord,
  ): ParticipantExportRecord[] {
    const pairing = session.pairings[0];
    return [pairing?.participantA, pairing?.participantB].filter(
      Boolean,
    ) as ParticipantExportRecord[];
  }

  private resolveParticipantRole(
    session: SessionExportRecord,
    participantId: string,
  ): ParticipantRole | null {
    const pairing = session.pairings[0];
    if (pairing?.participantAId === participantId) return ParticipantRole.A;
    if (pairing?.participantBId === participantId) return ParticipantRole.B;
    return null;
  }

  private displayRole(role: ParticipantRole | null) {
    if (role === ParticipantRole.A) return '尽调员';
    if (role === ParticipantRole.B) return '投资经理';
    return null;
  }

  private companyCode(company: { roundLabel: string; id: string }) {
    return company.roundLabel || company.id;
  }

  private companyDirName(company: { roundLabel: string; id: string }) {
    const code = this.companyCode(company);
    const raw = code === company.id ? code : `${code}__${company.id}`;
    return raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  }

  private parseObject(value: unknown): Record<string, any> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, any>)
      : {};
  }

  private snapshotValue(session: SessionExportRecord, key: string) {
    return (
      this.parseObject(session.experimentSnapshot)[key] ??
      this.parseObject(session.randomizationAudit?.experimentRandomization)[
        key
      ] ??
      null
    );
  }

  private instructionPlan(session: SessionExportRecord) {
    return this.snapshotValue(session, 'instructionPlan') as Record<
      string,
      any
    > | null;
  }

  private instructionForSegment(
    session: SessionExportRecord,
    workSegment: number,
  ) {
    const plan = this.instructionPlan(session);
    if (!plan) return null;
    const key = String(workSegment);
    const instructionType =
      this.parseObject(plan.instructionTypes)[key] ?? null;
    const instructionTextId =
      this.parseObject(plan.instructionTextIds)[key] ?? null;
    const instructionFamily =
      this.parseObject(plan.instructionFamilies)[key] ?? null;
    return {
      instructionType,
      instructionTextId,
      instructionFamily,
      instructionVersion: plan.version ?? null,
      durationSeconds: plan.durationSeconds ?? null,
      orderType: plan.orderType ?? null,
      orderValue: plan.orderValue ?? null,
    };
  }

  private buildInstructionVariables(
    session: SessionExportRecord,
    participantId: string,
  ) {
    const completedRows = session.progresses.filter(
      (row) =>
        row.participantId === participantId &&
        row.stage === 'pre_segment_instruction_completed',
    );
    const openedRows = session.progresses.filter(
      (row) =>
        row.participantId === participantId &&
        row.stage === 'pre_segment_instruction_opened',
    );
    const bySegment = [1, 2, 3].map((workSegment) => {
      const completed = completedRows.find(
        (row) => this.progressWorkSegment(row.payload) === workSegment,
      );
      const opened = openedRows.find(
        (row) => this.progressWorkSegment(row.payload) === workSegment,
      );
      const completedPayload = this.parseObject(completed?.payload);
      const openedPayload = this.parseObject(opened?.payload);
      const plan = this.instructionForSegment(session, workSegment);
      return {
        workSegment,
        instructionType:
          completedPayload.instructionType ??
          openedPayload.instructionType ??
          plan?.instructionType ??
          null,
        instructionTextId:
          completedPayload.instructionTextId ??
          openedPayload.instructionTextId ??
          plan?.instructionTextId ??
          null,
        instructionFamily:
          completedPayload.instructionFamily ??
          openedPayload.instructionFamily ??
          plan?.instructionFamily ??
          null,
        openedAt: openedPayload.pageOpenTime ?? null,
        completedAt: completedPayload.continueClickTime ?? null,
        viewDurationSeconds: completedPayload.viewDurationSeconds ?? null,
        completed: Boolean(completed),
      };
    });
    const durations = bySegment
      .map((item) =>
        typeof item.viewDurationSeconds === 'number'
          ? item.viewDurationSeconds
          : null,
      )
      .filter((value): value is number => value !== null);
    return {
      plan: this.instructionPlan(session),
      completedCount: bySegment.filter((item) => item.completed).length,
      totalViewDurationSeconds: durations.reduce(
        (sum, value) => sum + value,
        0,
      ),
      bySegment,
    };
  }

  private progressWorkSegment(payload: unknown) {
    const data = this.parseObject(payload);
    const value = Number(data.workSegment);
    return Number.isFinite(value) ? value : null;
  }

  private segmentAiLevel(session: SessionExportRecord, workSegment: number) {
    const states = this.snapshotValue(session, 'segmentAiStates');
    if (states && typeof states === 'object')
      return states[String(workSegment)] ?? states[workSegment];
    return null;
  }

  private themeForSegment(session: SessionExportRecord, workSegment: number) {
    if (!session.sideTaskConfig) return null;
    if (workSegment === 1) return session.sideTaskConfig.segment1Theme;
    if (workSegment === 2) return session.sideTaskConfig.segment2Theme;
    return session.sideTaskConfig.segment3Theme;
  }

  private touchedCompanyIds(
    session: SessionExportRecord,
    role: ParticipantRole | null,
    segmentIndex: number,
  ) {
    return session.tasks
      .filter(task => task.phase === 'FORMAL' && this.taskTouchesParticipant(task, role))
      .filter(task => this.inSegment(session, task, role, segmentIndex))
      .map((task) => task.companyId);
  }

  private taskTouchesParticipant(
    task: SessionExportRecord['tasks'][number],
    role: ParticipantRole | null,
  ) {
    if (role === ParticipantRole.A)
      return Boolean(
        task.aStartedAt || task.aSubmittedAt ||
        task.aDraft ||
        task.phase === ExperimentPhase.PRACTICE,
      );
    if (role === ParticipantRole.B)
      return Boolean(
        task.bSequenceIndex != null || task.bAssignedAt ||
        task.bDraft ||
        task.bCompletedAt ||
        task.phase === ExperimentPhase.PRACTICE,
      );
    return false;
  }

  private inSegment(session: SessionExportRecord, task: SessionExportRecord['tasks'][number], role: ParticipantRole | null, index: number) {
    // Keep unlocated legacy answers accessible, but never impute segment 1 analytically.
    return (this.taskFirstSeenSegment(session, task, role) ?? 1) === index ||
      task.snapshots.some(s => s.segmentIndex === index && (!s.role || s.role === role));
  }

  private taskFirstSeenSegment(
    session: SessionExportRecord,
    task: SessionExportRecord['tasks'][number],
    role: ParticipantRole | null,
  ) {
    if (task.phase === ExperimentPhase.PRACTICE) return 0;
    const time = role === 'B' ? this.bAssignedAtDate(session, task.id) : task.aStartedAt;
    if (!time) return null;
    return session.segmentStates?.find(s => {
      const end = this.workEnd(session, s);
      return s.phase === 'FORMAL' && [1,3,5].includes(s.segmentIndex) &&
        s.startedAt && time >= s.startedAt && end && time < end;
    })?.segmentIndex ?? null;
  }

  private workEnd(session: SessionExportRecord, state?: SessionExportRecord['segmentStates'][number]) {
    if (this.snapshotValue(session, 'bTimingVersion') === reviewVersion &&
      state?.completedAt && state.endsAt && state.completedAt > state.endsAt) return state.endsAt;
    return state?.completedAt ?? state?.endsAt ?? null;
  }

  private bAssignedAtFromTask(task: SessionExportRecord['tasks'][number]) {
    // Practice has independent clocks; never infer B's start from A's completion.
    if (task.phase === ExperimentPhase.PRACTICE) return null;
    return task.bAssignedAt ?? null;
  }

  private bAssignmentPath(session: SessionExportRecord, taskId: string) {
    const detail = this.bAssignmentDetail(session, taskId) as Record<
      string,
      unknown
    > | null;
    return detail?.assignmentPath ?? detail?.method ?? null;
  }

  private bAssignmentDetail(session: SessionExportRecord, taskId: string) {
    const log = Array.isArray(session.randomizationAudit?.bAssignmentLog)
      ? session.randomizationAudit?.bAssignmentLog
      : [];
    return (
      log.find(
        (item: any) =>
          item?.taskAssignmentId === taskId ||
          item?.chosenTaskAssignmentId === taskId,
      ) ?? null
    );
  }

  private bAssignedAt(session: SessionExportRecord, taskId: string) {
    const task = session.tasks?.find((row) => row.id === taskId);
    if (task && this.bAssignedAtFromTask(task)) return task.bAssignedAt!.toISOString();
    if (task?.phase === ExperimentPhase.PRACTICE) {
      const participantBId = session.pairings?.[0]?.participantBId;
      const timer = (session.progresses ?? []).find((row) => row.participantId === participantBId && row.stage === 'practice_timer_started');
      const payload = this.parseObject(timer?.payload);
      return typeof payload.startedAt === 'string' ? payload.startedAt : null;
    }
    const detail = this.bAssignmentDetail(session, taskId) as Record<
      string,
      unknown
    > | null;
    return detail?.assignedAt ?? null;
  }

  private feedbackSendContext(
    session: SessionExportRecord,
    task: SessionExportRecord['tasks'][number],
    role: ParticipantRole | null,
  ) {
    if (role !== ParticipantRole.B) return null;
    const participantBId = session.pairings?.[0]?.participantBId ?? null;
    const event = (session.experimentEvents ?? [])
      .filter(
        (item) =>
          item.eventType === 'b_feedback_to_a' &&
          item.taskAssignmentId === task.id &&
          (!participantBId || item.participantId === participantBId),
      )
      .at(-1);
    if (!event) return null;

    const context = this.parseObject(
      this.parseObject(event.payload).feedbackContext,
    );
    const sourceTaskAssignmentId =
      typeof context.sourceTaskAssignmentId === 'string'
        ? context.sourceTaskAssignmentId
        : event.taskAssignmentId;
    const sourceCompanyId =
      typeof context.sourceCompanyId === 'string'
        ? context.sourceCompanyId
        : event.companyId;
    const aActiveTaskAssignmentIdAtSend =
      typeof context.aActiveTaskAssignmentIdAtSend === 'string'
        ? context.aActiveTaskAssignmentIdAtSend
        : null;
    const aActiveCompanyIdAtSend =
      typeof context.aActiveCompanyIdAtSend === 'string'
        ? context.aActiveCompanyIdAtSend
        : null;
    const sourceTask =
      (session.tasks ?? []).find(
        (item) => item.id === sourceTaskAssignmentId,
      ) ?? task;
    const activeATask = (session.tasks ?? []).find(
      (item) => item.id === aActiveTaskAssignmentIdAtSend,
    );

    return {
      sourceTaskAssignmentId,
      sourceCompanyId,
      sourceCompanyCode: sourceTask?.company
        ? this.companyCode(sourceTask.company)
        : null,
      aActiveTaskAssignmentIdAtSend,
      aActiveCompanyIdAtSend,
      aActiveCompanyCodeAtSend: activeATask?.company
        ? this.companyCode(activeATask.company)
        : null,
    };
  }

  private bAOriginalMaterialsVisibleSummary(
    session: SessionExportRecord,
    task: SessionExportRecord['tasks'][number],
    role: ParticipantRole | null,
  ) {
    if (role !== ParticipantRole.B)
      return { visibleMs: null, qualityFlags: [] as string[] };
    const participantBId = session.pairings?.[0]?.participantBId ?? null;
    const relevantEvents = (session.experimentEvents ?? []).filter(
      (event) =>
        event.taskAssignmentId === task.id &&
        (!participantBId || event.participantId === participantBId) &&
        (event.eventType === 'b_a_original_material_view_started' ||
          event.eventType === 'b_a_original_material_view_ended'),
    );
    const groups = new Map<
      string,
      {
        start?: (typeof relevantEvents)[number];
        end?: (typeof relevantEvents)[number];
      }
    >();
    for (const event of relevantEvents) {
      const exposureId = this.payloadString(event.payload, 'exposureId');
      if (!exposureId) continue;
      const group = groups.get(exposureId) ?? {};
      if (event.eventType === 'b_a_original_material_view_started') {
        if (!group.start || event.serverTime < group.start.serverTime) group.start = event;
      } else if (
        !group.end ||
        event.serverTime > group.end.serverTime
      ) {
        group.end = event;
      }
      groups.set(exposureId, group);
    }

    const qualityFlags = new Set<string>();
    const intervals: Array<{ start: number; end: number }> = [];
    for (const group of groups.values()) {
      if (!group.start) continue;
      const start = group.start.serverTime.getTime();
      let end = group.end?.serverTime.getTime() ?? null;
      if (end === null) {
        qualityFlags.add('unclosed_b_a_material_view_interval');
        end = this.bAOriginalMaterialFallbackEnd(
          session,
          task,
          participantBId,
          group.start,
        );
      }
      if (end === null || end <= start) {
        qualityFlags.add('invalid_b_a_material_view_interval');
        continue;
      }
      intervals.push({ start, end });
    }

    const visibleMs = this.mergeTimeIntervals(intervals).reduce(
      (sum, interval) => sum + interval.end - interval.start,
      0,
    );
    return { visibleMs, qualityFlags: [...qualityFlags] };
  }

  private bAOriginalMaterialFallbackEnd(
    session: SessionExportRecord,
    task: SessionExportRecord['tasks'][number],
    participantBId: string | null,
    startEvent: SessionExportRecord['experimentEvents'][number],
  ) {
    const start = startEvent.serverTime.getTime();
    const candidates: number[] = [];
    const addCandidate = (value: Date | null | undefined) => {
      if (value && value.getTime() > start) candidates.push(value.getTime());
    };
    addCandidate(task.bCompletedAt);
    addCandidate(
      (session.segmentStates ?? []).find(
        (state) => state.segmentIndex === startEvent.segmentIndex,
      )?.completedAt,
    );
    const integrityState = (session.integrityStates ?? []).find(
      (state) =>
        !participantBId || state.participantId === participantBId,
    );
    addCandidate(integrityState?.formalDropoutAt);
    for (const interval of integrityState?.intervals ?? []) {
      if (interval.intervalType === 'OFFSCREEN') addCandidate(interval.startedAt);
    }
    for (const event of session.experimentEvents ?? []) {
      if (
        event.serverTime.getTime() > start &&
        (!participantBId || event.participantId === participantBId) &&
        event.eventType === 'b_a_original_material_view_started' &&
        event.taskAssignmentId !== task.id
      ) {
        addCandidate(event.serverTime);
      }
    }
    return candidates.length > 0 ? Math.min(...candidates) : null;
  }

  private bAssignedAtDate(session: SessionExportRecord, taskId: string) {
    const assignedAt = this.bAssignedAt(session, taskId);
    if (typeof assignedAt !== 'string') return null;
    const parsed = new Date(assignedAt);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private visibleMaterials(
    materials: ReturnType<typeof normalizeMaterials>,
    role: ParticipantRole | null,
  ) {
    return materials.filter((item) => {
      const scope = this.materialScope(item);
      if (scope === 'research') return false;
      if (scope === 'shared') return true;
      if (scope === 'diligence') return role === ParticipantRole.A;
      if (scope === 'manager') return role === ParticipantRole.B;
      return true;
    });
  }

  private materialScope(item: ReturnType<typeof normalizeMaterials>[number]) {
    const metadata = item.metadata ?? {};
    if (metadata.audience === 'research') return 'research';
    if (metadata.participantRole === 'A') return 'diligence';
    if (metadata.participantRole === 'B') return 'manager';
    if (metadata.participantRole === 'shared') return 'shared';
    return 'shared';
  }

  private materialVersion(materials: ReturnType<typeof normalizeMaterials>) {
    return (
      materials.map((item) => item.metadata?.version).filter(Boolean)[0] ?? 'v1'
    );
  }

  private payloadValue(
    value: Prisma.JsonValue | null | undefined,
    key: string,
  ) {
    const object = this.parseObject(value);
    return object[key] ?? null;
  }

  private payloadString(
    value: Prisma.JsonValue | null | undefined,
    key: string,
  ) {
    const raw = this.payloadValue(value, key);
    return typeof raw === 'string' ? raw : null;
  }

  private sideTaskGoldAnswerText(
    plan: SessionExportRecord['sideTaskPlans'][number],
  ) {
    if (plan.item.goldAnswer === 'A') return plan.item.optionA;
    if (plan.item.goldAnswer === 'B') return plan.item.optionB;
    return plan.item.goldAnswer ?? null;
  }

  private sideTaskOptionKey(
    plan: SessionExportRecord['sideTaskPlans'][number],
    selectedAnswer: unknown,
  ) {
    if (selectedAnswer === plan.item.optionA) return 'A';
    if (selectedAnswer === plan.item.optionB) return 'B';
    return selectedAnswer === 'A' || selectedAnswer === 'B'
      ? selectedAnswer
      : null;
  }

  private normalizeExportAttachments(value: Prisma.JsonValue | null) {
    if (!Array.isArray(value)) return value;
    return value.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const attachment = item as Record<string, unknown>;
      const { absolutePath: _absolutePath, ...rest } = attachment;
      return {
        ...rest,
        relativePath: this.exportAttachmentRelativePath(attachment),
      };
    });
  }

  private exportAttachmentRelativePath(attachment: Record<string, unknown>) {
    const original = String(attachment.relativePath ?? '').replace(/\\/g, '/');
    const marker = '/attachments/';
    const markerIndex = original.indexOf(marker);
    if (markerIndex >= 0) return original.slice(markerIndex + 1);
    if (original.startsWith('attachments/')) return original;
    const imageRef = String(attachment.imageRef ?? '').trim();
    if (imageRef) {
      const mimeType = String(attachment.mimeType ?? '');
      const ext =
        mimeType === 'image/jpeg'
          ? 'jpg'
          : mimeType === 'image/webp'
            ? 'webp'
            : mimeType === 'image/gif'
              ? 'gif'
              : 'png';
      return `attachments/images/${imageRef}.${ext}`;
    }
    return original;
  }

  private firstEventTime(
    events: SessionExportRecord['experimentEvents'],
    eventType: string,
  ) {
    return (
      events
        .find((event) => event.eventType === eventType)
        ?.serverTime.toISOString() ?? null
    );
  }

  private overlapMany(
    start: number,
    end: number,
    intervals: Array<{ start: number; end: number }>,
  ) {
    if (end <= start) return 0;
    return this.mergeTimeIntervals(intervals).reduce(
      (sum, interval) =>
        sum +
        Math.max(
          Math.min(end, interval.end) - Math.max(start, interval.start),
          0,
        ),
      0,
    );
  }

  private mergeTimeIntervals(intervals: Array<{ start: number; end: number }>) {
    const sorted = intervals
      .filter(
        (interval) =>
          Number.isFinite(interval.start) &&
          Number.isFinite(interval.end) &&
          interval.end > interval.start,
      )
      .sort((a, b) => a.start - b.start);
    const merged: Array<{ start: number; end: number }> = [];
    for (const interval of sorted) {
      const current = merged[merged.length - 1];
      if (!current || interval.start > current.end) {
        merged.push({ ...interval });
      } else {
        current.end = Math.max(current.end, interval.end);
      }
    }
    return merged;
  }

  private overlapWithinWork(
    start: number,
    end: number,
    workIntervals: Array<{ start: number; end: number }>,
    excludedIntervals: Array<{ start: number; end: number }>,
  ) {
    return workIntervals.reduce((sum, work) => {
      const overlapStart = Math.max(start, work.start);
      const overlapEnd = Math.min(end, work.end);
      return (
        sum + this.overlapMany(overlapStart, overlapEnd, excludedIntervals)
      );
    }, 0);
  }

  private buildIntegrityExclusions(
    session: SessionExportRecord,
    participantId: string,
    cutoff: number,
  ) {
    const state =
      session.integrityStates.find(
        (item) => item.participantId === participantId,
      ) ?? null;
    const toInterval = (interval: {
      startedAt: Date;
      endedAt: Date | null;
    }) => ({
      start: interval.startedAt.getTime(),
      end: interval.endedAt?.getTime() ?? cutoff,
    });
    const invalidInactivity = this.mergeTimeIntervals(
      (state?.intervals ?? [])
        .filter((interval) => interval.intervalType === 'INACTIVITY')
        .map(toInterval),
    );
    const offscreenViolation = this.mergeTimeIntervals(
      (state?.intervals ?? [])
        .filter(
          (interval) =>
            interval.intervalType === 'OFFSCREEN' && interval.isViolation,
        )
        .map(toInterval),
    );
    const disconnect = this.mergeTimeIntervals(
      (state?.intervals ?? [])
        .filter((interval) => interval.intervalType === 'DISCONNECT')
        .map(toInterval),
    );
    const postDropout =
      state?.hasFormalDropout && state.formalDropoutAt
        ? this.mergeTimeIntervals([
            { start: state.formalDropoutAt.getTime(), end: cutoff },
          ])
        : [];
    const invalidBehavior = this.mergeTimeIntervals([
      ...invalidInactivity,
      ...offscreenViolation,
    ]);
    const total = this.mergeTimeIntervals([
      ...invalidBehavior,
      ...disconnect,
      ...postDropout,
    ]);
    return {
      invalidInactivity,
      offscreenViolation,
      invalidBehavior,
      disconnect,
      postDropout,
      total,
    };
  }

  private findIntervalForTime<T extends { start: number; end: number }>(
    intervals: T[],
    time: number,
  ) {
    return (
      intervals.find(
        (interval) => time >= interval.start && time <= interval.end,
      ) ?? null
    );
  }

  private timeWithin(time: number, start: number, end: number) {
    return time >= start && time <= end;
  }

  private roundRatio(value: number) {
    return Math.round(value * 10000) / 10000;
  }

  private meanNumber(values: number[]) {
    return values.length
      ? Math.round(
          values.reduce((sum, value) => sum + value, 0) / values.length,
        )
      : null;
  }

  private medianNumber(values: number[]) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[middle]
      : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
  }

  private buildTimestamps(
    session: SessionExportRecord,
    participant: ParticipantExportRecord,
    role: ParticipantRole | null,
  ) {
    const participantId = participant.id;
    const exportCutoff = ['TERMINATED', 'COMPLETED'].includes(session.status) && session.updatedAt
      ? Math.min(Date.now(), +session.updatedAt) : Date.now();
    const events = session.experimentEvents
      .filter((event) => event.participantId === participantId && event.phase !== 'PRACTICE' && event.segmentIndex !== 0)
      .sort((a, b) => a.serverTime.getTime() - b.serverTime.getTime());
    const rawFormalWorkSegments = [1, 3, 5].map((segmentIndex) => {
      const state = session.segmentStates.find(
        (item) =>
          item.phase === ExperimentPhase.FORMAL &&
          item.segmentIndex === segmentIndex,
      );
      const startedAt = state?.startedAt ?? null;
      const end = this.workEnd(session, state);
      const cutoff = end && +end > exportCutoff;
      const endedAt = !startedAt || +startedAt > exportCutoff ? null : cutoff ? new Date(exportCutoff) : end;
      return {
        workSegment: this.workSegmentFromSegmentIndex(segmentIndex),
        segmentIndex,
        startedAt: startedAt?.toISOString() ?? null,
        plannedEndsAt: state?.endsAt?.toISOString() ?? null,
        actualCompletedAt: state?.completedAt?.toISOString() ?? null,
        endTimeSource: !endedAt ? null : cutoff ? 'observation_cutoff' : state?.completedAt
          ? end === state.completedAt ? 'actual_completed_at' : 'deadline_cap' : 'planned_fallback',
        endedAt: endedAt?.toISOString() ?? null,
        durationMs:
          startedAt && endedAt
            ? Math.max(endedAt.getTime() - startedAt.getTime(), 0)
            : null,
      };
    });
    const workIntervals = rawFormalWorkSegments
      .filter((segment) => segment.startedAt && segment.endedAt)
      .map((segment) => ({
        start: new Date(segment.startedAt!).getTime(),
        end: new Date(segment.endedAt!).getTime(),
        segmentIndex: segment.segmentIndex,
        workSegment: segment.workSegment,
      }));
    const exclusions = this.buildIntegrityExclusions(
      session,
      participantId,
      exportCutoff,
    );
    const excludedForWork = (
      excludedIntervals: Array<{ start: number; end: number }>,
    ) =>
      workIntervals.reduce(
        (sum, interval) =>
          sum +
          this.overlapMany(interval.start, interval.end, excludedIntervals),
        0,
      );
    const formalWorkSegments = rawFormalWorkSegments.map((segment) => {
      if (
        !segment.startedAt ||
        !segment.endedAt ||
        segment.durationMs === null
      ) {
        return {
          ...segment,
          invalidInactivityExcludedMs: null,
          offscreenViolationExcludedMs: null,
          invalidBehaviorExcludedMs: null,
          disconnectExcludedMs: null,
          postDropoutExcludedMs: null,
          totalExcludedMs: null,
          validDurationMs: null,
        };
      }
      const start = new Date(segment.startedAt).getTime();
      const end = new Date(segment.endedAt).getTime();
      const invalidInactivityExcludedMs = this.overlapMany(
        start,
        end,
        exclusions.invalidInactivity,
      );
      const offscreenViolationExcludedMs = this.overlapMany(
        start,
        end,
        exclusions.offscreenViolation,
      );
      const invalidBehaviorExcludedMs = this.overlapMany(
        start,
        end,
        exclusions.invalidBehavior,
      );
      const disconnectExcludedMs = this.overlapMany(
        start,
        end,
        exclusions.disconnect,
      );
      const postDropoutExcludedMs = this.overlapMany(
        start,
        end,
        exclusions.postDropout,
      );
      const totalExcludedMs = this.overlapMany(start, end, exclusions.total);
      return {
        ...segment,
        invalidInactivityExcludedMs,
        offscreenViolationExcludedMs,
        invalidBehaviorExcludedMs,
        disconnectExcludedMs,
        postDropoutExcludedMs,
        totalExcludedMs,
        validDurationMs: Math.max(segment.durationMs - totalExcludedMs, 0),
      };
    });
    const eligibleWorkMs = workIntervals.reduce(
      (sum, interval) => sum + Math.max(interval.end - interval.start, 0),
      0,
    );
    const sideEvents = events.filter(
      (event) =>
        event.eventType === 'side_area_entered' ||
        event.eventType === 'main_area_returned',
    );
    const sideSwitches: Array<Record<string, unknown>> = [];
    const visits: Array<{ start: number; end: number }> = [];
    const assigned: Array<{ start: number; end: number; taskId: string; switchId: string }> = [];
    const observedEnd = Math.max(0, ...workIntervals.map(w => w.end));
    const windows = session.tasks.filter(t => t.phase === 'FORMAL' && this.taskTouchesParticipant(t, role))
      .flatMap(t => {
        const start = role === 'A' ? t.aStartedAt : this.bAssignedAtDate(session, t.id);
        const submitted = role === 'A' ? t.aSubmittedAt : t.bCompletedAt;
        const end = submitted ?? (role === 'A' ? t.frozenAt : null);
        // A's freeze is not B's exit. Bound an open assignment by observed work, never invent a submission.
        const until = end ? +end : observedEnd;
        return start && until > +start ? [{ start: +start, end: until, id: t.id, censored: !end }] : [];
      });
    const qualityFlags = new Set<string>();
    const mainlineActivities = events
      .filter(
        (event) =>
          event.eventType === 'mainline_activity' ||
          event.eventType === 'main_context_activity',
      )
      .map((event) => ({
        eventId: event.id,
        at: event.serverTime.toISOString(),
        companyId: event.companyId,
        taskAssignmentId: event.taskAssignmentId,
        workSegment: this.workSegmentFromSegmentIndex(event.segmentIndex),
        segmentIndex: event.segmentIndex,
        activityKind:
          this.payloadString(event.payload, 'activityKind') ?? 'unknown',
        anchorType: this.payloadString(event.payload, 'anchorType'),
        anchorEventId: this.payloadString(event.payload, 'anchorEventId'),
      }));

    const used = new Set<string>();
    const seen = new Set<string>();
    for (const [index, event] of sideEvents.entries()) {
      if (event.eventType !== 'side_area_entered') continue;
      const segmentInterval = this.findIntervalForTime(workIntervals, +event.serverTime);
      if (!segmentInterval || (event.segmentIndex != null && event.segmentIndex !== segmentInterval.segmentIndex)) {
        qualityFlags.add('side_outside_work');
        continue;
      }
      const visitId = this.payloadString(event.payload, 'visitId');
      if (visitId && seen.has(visitId)) { qualityFlags.add('duplicate_visit_id'); continue; }
      if (visitId) seen.add(visitId);
      if (visitId && sideEvents.slice(0,index).some(e => e.eventType === 'main_area_returned' &&
        this.payloadString(e.payload, 'visitId') === visitId)) {
        qualityFlags.add('side_close_before_entry');
        continue;
      }
      const following = sideEvents.slice(index + 1).filter(e =>
        e.segmentIndex === event.segmentIndex && +e.serverTime <= segmentInterval.end);
      const next = following.find(e => e.eventType === 'side_area_entered' &&
        (!visitId || this.payloadString(e.payload, 'visitId') !== visitId));
      const returned = following.find(e => e.eventType === 'main_area_returned' && !used.has(e.id) &&
        this.payloadString(e.payload, 'visitId') === visitId &&
        (visitId || ((!next || e.serverTime < next.serverTime) &&
          (!event.taskAssignmentId || !e.taskAssignmentId || e.taskAssignmentId === event.taskAssignmentId))));
      if (returned) used.add(returned.id);
      const main = mainlineActivities.find(a => a.segmentIndex === event.segmentIndex && Date.parse(a.at) > +event.serverTime);
      const endTime = returned ? +returned.serverTime :
        Math.min(next?.serverTime.getTime() ?? Infinity, main ? Date.parse(main.at) : Infinity, segmentInterval.end);
      const late = !returned && visitId && endTime === segmentInterval.end
        && formalWorkSegments.some(s => s.segmentIndex === segmentInterval.segmentIndex && s.actualCompletedAt)
        ? sideEvents.slice(index + 1).find(e => e.eventType === 'main_area_returned' && !used.has(e.id)
          && +e.serverTime > endTime && this.payloadString(e.payload, 'visitId') === visitId
          && ['unmount', 'pagehide'].includes(this.payloadString(e.payload, 'source') ?? ''))
        : null;
      if (late) used.add(late.id);
      if (!returned && !late) qualityFlags.add('unclosed_side_interval');
      const source = returned ? this.payloadString(returned.payload, 'source') ?? 'return_event'
        : late ? 'segment_end_late_close'
        : endTime === next?.serverTime.getTime() ? 'next_entry_cutoff'
        : main && endTime === Date.parse(main.at) ? 'main_activity_cutoff' : 'segment_or_export_cutoff';
      const explicit = !!returned && !['pagehide', 'unmount'].includes(source);
      visits.push({ start: +event.serverTime, end: endTime });
      // Split at every assignment boundary. Waiting and ambiguous portions never count twice.
      const bounds = [+event.serverTime, ...windows.flatMap(w => [w.start, w.end])
        .filter(x => x > +event.serverTime && x < endTime).sort((a,b) => a-b), endTime];
      const taskIds = new Set<string>();
      let unassignedMs = 0;
      for (let i = 1; i < bounds.length; i++) {
        const start = bounds[i-1], end = bounds[i];
        if (end <= start) continue;
        const matches = windows.filter(w => w.start <= start && w.end >= end);
        if (matches.length !== 1) {
          unassignedMs += end - start;
          qualityFlags.add(matches.length ? 'side_assignment_ambiguous' : 'side_without_company_window');
          continue;
        }
        const taskId = matches[0].id;
        assigned.push({ start, end, taskId, switchId: event.id });
        taskIds.add(taskId);
      }
      if (!event.taskAssignmentId && taskIds.size) qualityFlags.add('side_assignment_inferred');
      const durationMs = this.overlapMany(
        event.serverTime.getTime(),
        endTime,
        workIntervals,
      );
      const invalidBehaviorExcludedMs = this.overlapWithinWork(
        event.serverTime.getTime(),
        endTime,
        workIntervals,
        exclusions.invalidBehavior,
      );
      const disconnectExcludedMs = this.overlapWithinWork(
        event.serverTime.getTime(),
        endTime,
        workIntervals,
        exclusions.disconnect,
      );
      const postDropoutExcludedMs = this.overlapWithinWork(
        event.serverTime.getTime(),
        endTime,
        workIntervals,
        exclusions.postDropout,
      );
      const totalExcludedMs = this.overlapWithinWork(
        event.serverTime.getTime(),
        endTime,
        workIntervals,
        exclusions.total,
      );
      const targets = windows.filter(w => w.start <= endTime && endTime < w.end);
      const target = returned?.taskAssignmentId ?? (targets.length === 1 ? targets[0].id : event.taskAssignmentId);
      const restartActivity = explicit && target ? mainlineActivities.find(a =>
        a.segmentIndex === event.segmentIndex && Date.parse(a.at) >= endTime &&
        Date.parse(a.at) <= segmentInterval.end && (!next || Date.parse(a.at) < +next.serverTime) &&
        a.taskAssignmentId === target) : null;
      const recovery: Record<string,unknown>={};
      if(this.parseObject(session.experimentSnapshot).meeting13){
        const limit=Math.min(segmentInterval.end, next?+next.serverTime:Infinity,
          windows.find(w=>w.id===target)?.end??Infinity,
          ...exclusions.disconnect.filter(w=>w.end>endTime).map(w=>Math.max(w.start,endTime)),
          ...session.researchReceipts.filter(r=>r.participantId===participantId&&r.kind==='shown'&&+r.receivedAt>=endTime).map(r=>+r.receivedAt));
        const material=explicit&&target?session.researchReceipts.find(r=>r.participantId===participantId&&r.kind==='material'&&
          r.segmentIndex===event.segmentIndex&&this.parseObject(r.body).taskAssignmentId===target&&+r.receivedAt>=endTime&&+r.receivedAt<limit):null;
        const main=restartActivity?Date.parse(restartActivity.at):Infinity;
        const first=Math.min(material?+material.receivedAt:Infinity,main);
        if(explicit&&target&&first<limit) recovery.restartDelayIncludingMaterialMs=first-endTime;
        else recovery.recoveryCensorReason=!explicit?'no_return':!target?'no_company':limit===segmentInterval.end?'segment_end':'interrupted';
      }
      sideSwitches.push({
        ...recovery,
        switchId: event.id,
        visitId, closeEventId: returned?.id ?? late?.id ?? null, intervalEndAt: new Date(endTime).toISOString(),
        lateCloseMs: late ? +late.serverTime - endTime : null,
        censoredTaskIds: windows.filter(w => w.censored && taskIds.has(w.id)).map(w => w.id),
        assignedTaskIds: [...taskIds], unassignedMs, firstMainEventId: restartActivity?.eventId ?? null,
        companyId: event.companyId,
        taskAssignmentId: event.taskAssignmentId,
        sideTaskPlanId: event.sideTaskPlanId,
        workSegment: this.workSegmentFromSegmentIndex(event.segmentIndex),
        segmentIndex: event.segmentIndex,
        enteredAt: event.serverTime.toISOString(),
        returnedAt: explicit ? returned!.serverTime.toISOString() : null,
        durationMs,
        invalidBehaviorExcludedMs,
        disconnectExcludedMs,
        postDropoutExcludedMs,
        totalExcludedMs,
        validDurationMs: Math.max(durationMs - totalExcludedMs, 0),
        closedBy: source,
        restart:
          restartActivity && returned
            ? {
                firstMainActivityAt: restartActivity.at,
                activityKind: restartActivity.activityKind,
                delayMs: Math.max(
                  new Date(restartActivity.at).getTime() -
                    returned.serverTime.getTime(),
                  0,
                ),
              }
            : null,
      });
      if (explicit && !restartActivity)
        qualityFlags.add('main_activity_missing_after_side_return');
    }
    if (sideEvents.some(e => e.eventType === 'main_area_returned' && !used.has(e.id)))
      qualityFlags.add('unmatched_side_close');

    const mergedVisits = this.mergeTimeIntervals(visits);
    const totalSideTimeMs = excludedForWork(mergedVisits);
    if (totalSideTimeMs < sideSwitches.reduce((sum, item) => sum + Number(item.durationMs), 0))
      qualityFlags.add('overlapping_side_visits');
    const totalMainTimeMs = Math.max(eligibleWorkMs - totalSideTimeMs, 0);
    const invalidInactivityExcludedMs = excludedForWork(
      exclusions.invalidInactivity,
    );
    const offscreenViolationExcludedMs = excludedForWork(
      exclusions.offscreenViolation,
    );
    const invalidBehaviorExcludedMs = excludedForWork(
      exclusions.invalidBehavior,
    );
    const disconnectExcludedMs = excludedForWork(exclusions.disconnect);
    const postDropoutExcludedMs = excludedForWork(exclusions.postDropout);
    const totalExcludedMs = excludedForWork(exclusions.total);
    const validEligibleWorkMs = Math.max(eligibleWorkMs - totalExcludedMs, 0);
    const validSideTimeMs = totalSideTimeMs - mergedVisits.reduce((sum, visit) =>
      sum + this.overlapWithinWork(visit.start, visit.end, workIntervals, exclusions.total), 0);
    const segmentTimes = formalWorkSegments.map(segment => {
      const sideMs = segment.startedAt && segment.endedAt
        ? this.overlapMany(Date.parse(segment.startedAt), Date.parse(segment.endedAt), mergedVisits) : null;
      const validSideMs = sideMs === null ? null : sideMs - this.overlapWithinWork(
        Date.parse(segment.startedAt!), Date.parse(segment.endedAt!), mergedVisits, exclusions.total);
      return {
        ...segment, sideMs, validSideMs,
        mainMs: sideMs === null ? null : segment.durationMs! - sideMs,
        validMainMs: validSideMs === null ? null : segment.validDurationMs! - validSideMs,
      };
    });
    const validMainTimeMs = Math.max(validEligibleWorkMs - validSideTimeMs, 0);
    const aiWaitWindows = this.buildAiWaitWindows(
      session,
      participantId,
      events,
      mainlineActivities,
      workIntervals,
      mergedVisits,
      windows,
      qualityFlags,
    );
    const restartDelays = sideSwitches
      .map((item) => (item.restart as { delayMs?: number } | null)?.delayMs)
      .filter((value): value is number => typeof value === 'number');
    const aiReturnDelays = aiWaitWindows
      .map((item) => item.returnDelayAfterAIResponseMs)
      .filter((value): value is number => typeof value === 'number');
    const companyTimelines = session.tasks
      .filter((task) => this.taskTouchesParticipant(task, role))
      .map((task) => {
        const bAssignedAt = this.bAssignedAtDate(session, task.id);
        const enteredAt =
          role === ParticipantRole.A ? task.aStartedAt : bAssignedAt;
        const recordedExit =
          role === ParticipantRole.A
            ? (task.aSubmittedAt ?? task.frozenAt)
            : task.bCompletedAt;
        const window = windows.find(w => w.id === task.id);
        const exitedAt = recordedExit ?? (window?.censored ? new Date(window.end) : null);
        const first = this.taskFirstSeenSegment(session, task, role);
        if (first === null) qualityFlags.add('unknown_company_start_segment');
        const wallMs = enteredAt && exitedAt && exitedAt >= enteredAt ? +exitedAt - +enteredAt : null;
        const companyTotalMs = wallMs !== null && first && workIntervals.length
          ? this.overlapMany(+enteredAt!, +exitedAt!, workIntervals) : null;
        const pieces = assigned.filter(v => v.taskId === task.id);
        const companyVisits = this.mergeTimeIntervals(pieces);
        const companySideMs = companyTotalMs === null ? null : this.overlapMany(+enteredAt!, +exitedAt!, companyVisits);
        const companyValidSideMs = companySideMs === null ? null : companySideMs -
          this.overlapWithinWork(+enteredAt!, +exitedAt!, companyVisits, exclusions.total);
        const companyTotalExcludedMs =
          enteredAt && exitedAt && companyTotalMs !== null
            ? this.overlapWithinWork(
                enteredAt.getTime(),
                exitedAt.getTime(),
                workIntervals,
                exclusions.total,
              )
            : null;
        const companyValidTotalMs =
          companyTotalMs === null || companyTotalExcludedMs === null
            ? null
            : Math.max(companyTotalMs - companyTotalExcludedMs, 0);
        const boundedCompanyValidSideMs =
          companyValidTotalMs === null || companyValidSideMs === null
            ? null
            : Math.min(companyValidSideMs, companyValidTotalMs);
        return {
          phase: task.phase,
          wallMs,
          workMs: companyTotalMs,
          nonWorkMs: companyTotalMs === null ? null : wallMs! - companyTotalMs,
          companyId: task.companyId,
          companyCode: this.companyCode(task.company),
          taskAssignmentId: task.id,
          workSegment: this.workSegmentFromSegmentIndex(
            first,
          ),
          enteredAt: enteredAt?.toISOString() ?? null,
          ...(role === 'B' ? { bReview: this.reviewTiming(session, task) } : {}),
          exitedAt: recordedExit?.toISOString() ?? null,
          observedUntil: exitedAt?.toISOString() ?? null,
          rightCensored: window?.censored ?? null,
          sideMs: companySideMs,
          mainMs:
            companyTotalMs === null || companySideMs === null
              ? null
              : Math.max(companyTotalMs - companySideMs, 0),
          totalExcludedMs: companyTotalExcludedMs,
          validTotalMs: companyValidTotalMs,
          validSideMs: boundedCompanyValidSideMs,
          validMainMs:
            companyValidTotalMs === null || boundedCompanyValidSideMs === null
              ? null
              : Math.max(companyValidTotalMs - boundedCompanyValidSideMs, 0),
          switchVisitCount: new Set(pieces.map(v => v.switchId)).size,
          aiWaitCount: aiWaitWindows.filter(
            (item) =>
              item.taskAssignmentId === task.id ||
              item.companyId === task.companyId,
          ).length,
        };
      });

    if (workIntervals.length < 3)
      qualityFlags.add('missing_work_segment_boundary');
    return {
      schemaVersion:this.parseObject(session.experimentSnapshot).meeting13?5:4,
      generatedAt: new Date().toISOString(),
      sessionCode: session.code,
      participantId,
      role,
      displayRole: this.displayRole(role),
      timezone: 'Asia/Shanghai',
      sourceFiles: [
        'events/events.jsonl',
        'side_tasks/side_events.jsonl',
        'formal_segments/*/companies/*/ai_chat.jsonl',
        'formal_segments/*/companies/*/company_metadata.json',
      ],
      formalWorkSegments: segmentTimes,
      companyTimelines,
      sideSwitches,
      aiWaitWindows,
      mainlineActivities,
      derived: {
        eligibleWorkMs,
        totalMainTimeMs,
        totalSideTimeMs,
        mainTimeShare: eligibleWorkMs
          ? this.roundRatio(totalMainTimeMs / eligibleWorkMs)
          : null,
        sideTimeShare: eligibleWorkMs
          ? this.roundRatio(totalSideTimeMs / eligibleWorkMs)
          : null,
        invalidInactivityExcludedMs,
        offscreenViolationExcludedMs,
        invalidBehaviorExcludedMs,
        disconnectExcludedMs,
        postDropoutExcludedMs,
        totalExcludedMs,
        validEligibleWorkMs,
        validMainTimeMs,
        validSideTimeMs,
        validMainTimeShare: validEligibleWorkMs
          ? this.roundRatio(validMainTimeMs / validEligibleWorkMs)
          : null,
        validSideTimeShare: validEligibleWorkMs
          ? this.roundRatio(validSideTimeMs / validEligibleWorkMs)
          : null,
        switchCount: sideSwitches.length,
        switchVisitCount: sideSwitches.length,
        switchTransitionCount: sideSwitches.reduce(
          (sum, item) => sum + (item.returnedAt ? 2 : 1),
          0,
        ),
        meanRestartDelayMs: this.meanNumber(restartDelays),
        medianRestartDelayMs: this.medianNumber(restartDelays),
        aiWaitCount: aiWaitWindows.length,
        sideDuringAIWaitCount: aiWaitWindows.filter(
          (item) => item.sideDuringAIWait,
        ).length,
        mainDuringAIWaitCount: aiWaitWindows.filter(
          (item) => item.mainDuringAIWait,
        ).length,
        idleDuringAIWaitCount: aiWaitWindows.filter(
          (item) => item.idleDuringAIWait,
        ).length,
        meanReturnDelayAfterAIResponseMs: this.meanNumber(aiReturnDelays),
        medianReturnDelayAfterAIResponseMs: this.medianNumber(aiReturnDelays),
      },
      qualityFlags: Array.from(qualityFlags).sort(),
    };
  }

  private buildAiWaitWindows(
    session: SessionExportRecord,
    participantId: string,
    events: SessionExportRecord['experimentEvents'],
    mainlineActivities: Array<{
      eventId: string;
      segmentIndex: number | null;
      at: string;
      anchorType: string | null;
      activityKind: string;
      companyId: string | null;
      taskAssignmentId: string | null;
    }>,
    workIntervals: Array<{ start: number; end: number; segmentIndex: number }>,
    visits: Array<{ start: number; end: number }>,
    windows: Array<{ start: number; end: number; id: string }>,
    qualityFlags: Set<string>,
  ) {
    const aiRows = session.aiMessages.filter(
      (message) => message.participantId === participantId && this.messagePhase(message) === 'FORMAL',
    );
    const requestIds = Array.from(
      new Set(aiRows.map((message) => message.requestId)),
    );
    const sideActivities = events.filter(
      (event) =>
        event.eventType === 'side_activity' ||
        event.eventType === 'side_area_entered',
    );
    const mainActivities = events.filter(
      (event) =>
        event.eventType === 'main_context_activity' ||
        event.eventType === 'mainline_activity',
    );
    return requestIds.map((requestId) => {
      const rows = aiRows.filter((message) => message.requestId === requestId);
      const user = rows.find((message) => message.messageRole === 'user');
      const assistant = rows.find(
        (message) => message.messageRole === 'assistant',
      );
      const startedEvent = events.find(
        (event) =>
          event.eventType === 'ai_wait_started' &&
          this.payloadString(event.payload, 'requestId') === requestId,
      );
      const endedEvent = events.find(
        (event) =>
          event.eventType === 'ai_wait_ended' &&
          this.payloadString(event.payload, 'requestId') === requestId,
      );
      const startedAt = startedEvent?.serverTime ?? user?.createdAt ?? null;
      const endedAt =
        endedEvent?.serverTime ??
        assistant?.completedAt ??
        assistant?.createdAt ??
        null;
      if (!endedAt) qualityFlags.add('missing_ai_wait_end');
      if (!startedAt) qualityFlags.add('missing_ai_wait_start');
      if (startedAt && endedAt && endedAt.getTime() < startedAt.getTime())
        qualityFlags.add('negative_or_zero_interval');
      const startMs = startedAt?.getTime() ?? 0;
      const endMs = endedAt?.getTime() ?? startMs;
      const sideDuringAIWait = sideActivities.some((event) =>
        this.timeWithin(event.serverTime.getTime(), startMs, endMs),
      );
      const mainDuringAIWait = mainActivities.some((event) =>
        this.timeWithin(event.serverTime.getTime(), startMs, endMs),
      );
      const segment = user?.segmentIndex ?? assistant?.segmentIndex;
      const targets = windows.filter(w => w.start <= endMs && endMs < w.end);
      const taskId = user?.taskAssignmentId ?? assistant?.taskAssignmentId ?? (targets.length === 1 ? targets[0].id : null);
      const interval = workIntervals.find(w => w.segmentIndex === segment && w.start <= endMs && endMs <= w.end);
      const nextRequest = Math.min(Infinity, ...aiRows.filter(m => m.messageRole === 'user' &&
        m.requestId !== requestId && +m.createdAt > startMs).map(m => +m.createdAt));
      const valid = !!startedAt && !!endedAt && endMs >= startMs;
      const firstMainAfter = valid && interval && taskId ? mainlineActivities.find(a =>
        a.segmentIndex === segment && a.taskAssignmentId === taskId &&
        Date.parse(a.at) >= endMs && Date.parse(a.at) <= interval.end && Date.parse(a.at) < nextRequest) : null;
      if (endedAt && !firstMainAfter)
        qualityFlags.add('main_activity_missing_after_ai_response');
      return {
        requestId,
        firstMainAfterAIEventId: firstMainAfter?.eventId ?? null,
        sidePanelOverlapMs: valid ? this.overlapMany(startMs, endMs, visits) : null,
        sideDetailEventDuringAIWait: valid ? session.sideTaskExposureLogs.some(e =>
          e.participantId === participantId && ['side_task_opened','side_task_view_ended','side_task_answered'].includes(e.eventType)
          && this.timeWithin(+e.eventAt, startMs, endMs)) : null,
        ...this.aiMeasurements(assistant ?? user),
        firstVisibleLatencyMs: user?.firstVisibleLatencyMs ?? null,
        renderLatencyMs: user?.renderLatencyMs ?? null,
        contextType: user?.contextType ?? assistant?.contextType ?? null,
        companyId: user?.companyId ?? assistant?.companyId ?? null,
        taskAssignmentId:
          user?.taskAssignmentId ?? assistant?.taskAssignmentId ?? null,
        sideTaskPlanId:
          user?.sideTaskPlanId ?? assistant?.sideTaskPlanId ?? null,
        workSegment: this.workSegmentFromSegmentIndex(
          user?.segmentIndex ?? assistant?.segmentIndex ?? null,
        ),
        segmentIndex: user?.segmentIndex ?? assistant?.segmentIndex ?? null,
        startedAt: startedAt?.toISOString() ?? null,
        endedAt: endedAt?.toISOString() ?? null,
        durationMs:
          startedAt && endedAt
            ? Math.max(endedAt.getTime() - startedAt.getTime(), 0)
            : null,
        eligibleDurationMs:
          startedAt && endedAt
            ? this.overlapMany(
                startedAt.getTime(),
                endedAt.getTime(),
                workIntervals,
              )
            : null,
        endedBy:
          assistant?.providerStatus ??
          this.payloadString(endedEvent?.payload, 'providerStatus') ??
          null,
        sideDuringAIWait: startedAt && endedAt && endMs >= startMs ? sideDuringAIWait : null,
        mainDuringAIWait: startedAt && endedAt && endMs >= startMs ? mainDuringAIWait : null,
        idleDuringAIWait: startedAt && endedAt && endMs >= startMs ? !sideDuringAIWait && !mainDuringAIWait : null,
        returnDelayAfterAIResponseMs:
          endedAt && firstMainAfter
            ? Math.max(
                new Date(firstMainAfter.at).getTime() - endedAt.getTime(),
                0,
              )
            : null,
        firstMainActivityAfterResponseAt: firstMainAfter?.at ?? null,
      };
    });
  }

  private buildQualityFlags(
    session: SessionExportRecord,
    participantId: string,
  ) {
    const flags: string[] = [];
    if (this.buildSessionIntegrityFlags(session).excludeTeamForExit) flags.push('exclude_team_for_exit');
    if (session.experimentEvents.some((event) => event.eventType === 'platform_service_interruption')) flags.push('platform_interruption_requires_review');
    if (session.status !== 'COMPLETED') flags.push('session_not_completed');
    const practice = session.questionnaireAnswers.some(
      (row) =>
        row.participantId === participantId &&
        row.phase === ExperimentPhase.PRACTICE,
    );
    if (!practice) flags.push('missing_practice_quiz');
    const integrity = session.integrityStates.find(
      (state) => state.participantId === participantId,
    );
    if (integrity?.hasInvalidInactivity) flags.push('invalid_inactivity');
    if (integrity?.hasOffscreenViolation) flags.push('offscreen_violation');
    if (integrity?.hasConnectionLoss) flags.push('connection_loss');
    if (integrity?.hasFormalDropout) flags.push('formal_dropout');
    return flags;
  }

  private presenceVariables(session: SessionExportRecord, id: string, role: ParticipantRole | null) {
    const data = session.presence?.data as Presence | undefined;
    const own = session.integrityStates.find(i => i.participantId === id && i.hasFormalDropout);
    const partner = session.integrityStates.some(i => i.participantId !== id && i.hasFormalDropout);
    const quit = data?.quit;
    const start = session.segmentStates.find(s => s.phase === 'FORMAL' && s.segmentIndex === 1)?.startedAt;
    const ready = session.experimentEvents.find(e => e.eventType === 'formal_ready' && e.participantId === id)?.serverTime;
    const barrier = session.experimentEvents.find(e => e.eventType === 'pre_segment_instruction_started' && e.segmentIndex === 1)?.serverTime;
    const practiceEnd = session.experimentEvents.find(e => e.eventType === 'practice_completed')?.serverTime ?? session.practiceCompletedAt;
    const cutoff = start?.getTime() ?? quit?.at ?? data?.stop?.at ?? Date.now();
    const endWait = barrier?.getTime() ?? quit?.at ?? data?.stop?.at;
    const wait = ready && endWait && endWait >= +ready ? (endWait - +ready) / 1000 : null;
    const history = data?.history.filter(h => h.role === role) ?? [];
    const gaps = history.filter(h => h.kind === '重连' && h.since && h.since < cutoff)
      .map(h => Math.min(h.at, cutoff) - h.since!);
    const last = role && data?.[role].last;
    const open = !!(last && last + 30000 <= cutoff);
    if (last && open) gaps.push(cutoff - last - 30000);
    const observed = !!(data && last && (last <= cutoff || history.some(e => e.kind === '首次连接' && e.at <= cutoff)));
    const reason = own?.formalDropoutReason ?? (quit?.role === role ? 'participant_confirmed_quit' : null);
    return {
      excludeTeamForExit: this.buildSessionIntegrityFlags(session).excludeTeamForExit,
      formalStartedAt: start?.toISOString() ?? null,
      preFormalDisconnected: observed ? gaps.length > 0 : null,
      preFormalDisconnectCount: observed ? gaps.length : null,
      preFormalDisconnectSeconds: observed ? gaps.reduce((a,b)=>a+b,0)/1000 : null,
      preFormalDisconnectOpen: observed ? open : null,
      formalReadyWaitSeconds: wait,
      abnormalWaiting: data ? history.some(e=>e.kind === '异常等待') ||
        !!(ready && practiceEnd && (endWait ?? Date.now()) - Math.max(+ready,+practiceEnd) >= 300000) : null,
      exitPhase: own ? 'FORMAL_WORK' : quit?.role === role ? quit.phase : null, exitReason: reason,
      terminationSource: own ? (reason === 'participant_confirmed_quit' ? 'participant' : 'system')
        : quit?.role === role ? 'participant' : data?.stop ? 'admin' : null,
      affectedByPartnerExit: partner || (!!quit && quit.role !== role) ? true : data || own ? false : null,
    };
  }

  private buildSessionIntegrityFlags(session: SessionExportRecord) {
    const states = session.integrityStates;
    const invalid = states.some((state) => state.hasInvalidInactivity);
    const offscreen = states.some((state) => state.hasOffscreenViolation);
    const connectionLoss = states.some((state) => state.hasConnectionLoss);
    const dropout = states.some((state) => state.hasFormalDropout);
    const excluded = dropout || !!session.presence?.held || session.status === 'TERMINATED';
    const platformInterruption = session.experimentEvents.some((event) => event.eventType === 'platform_service_interruption');
    return {
      hasAnyParticipantInvalidInactivity: invalid,
      hasAnyParticipantOffscreenViolation: offscreen,
      hasAnyParticipantConnectionLoss: connectionLoss,
      hasAnyParticipantFormalDropout: dropout,
      hasPlatformInterruption: platformInterruption,
      requiresPlatformReview: platformInterruption,
      presenceVersion: session.presence ? 'presence_v1' : null,
      excludeTeamForExit: excluded,
      preFormalTerminated: session.presence?.closed ?? null,
      sessionDataUsable: !(invalid || offscreen || excluded || platformInterruption),
    };
  }

  private buildOnlineIntegrity(
    session: SessionExportRecord,
    participantId: string,
  ) {
    const state =
      session.integrityStates.find(
        (item) => item.participantId === participantId,
      ) ?? null;
    const snapshot = this.parseObject(session.experimentSnapshot);
    const events = session.experimentEvents.filter(
      (event) =>
        event.eventType === 'platform_service_interruption' || event.participantId === participantId &&
        (event.eventType.startsWith('idle_prompt_') ||
          event.eventType.startsWith('clipboard_') ||
          event.eventType.includes('dropout') ||
          event.eventType === 'integrity_commitment_completed'),
    );
    return {
      schemaVersion: 1,
      participantId,
      sessionCode: session.code,
      configSnapshot: this.parseObject(snapshot.onlineIntegrity),
      qualitySummary: state
        ? {
            currentState: state.currentState,
            lastHeartbeatAt: state.lastHeartbeatAt?.toISOString() ?? null,
            lastValidActivityAt:
              state.lastValidActivityAt?.toISOString() ?? null,
            hasInvalidInactivity: state.hasInvalidInactivity,
            hasOffscreenViolation: state.hasOffscreenViolation,
            hasConnectionLoss: state.hasConnectionLoss,
            hasFormalDropout: state.hasFormalDropout,
            inactivityIntervalCount: state.inactivityIntervalCount,
            offscreenIntervalCount: state.offscreenIntervalCount,
            offscreenViolationCount: state.offscreenViolationCount,
            disconnectIntervalCount: state.disconnectIntervalCount,
            inactivityTotalMs: state.inactivityTotalMs,
            offscreenTotalMs: state.offscreenTotalMs,
            disconnectTotalMs: state.disconnectTotalMs,
            formalDropoutAt: state.formalDropoutAt?.toISOString() ?? null,
            formalDropoutReason: state.formalDropoutReason,
            integrityCommitmentAt:
              state.integrityCommitmentAt?.toISOString() ?? null,
            comprehensionPassedAt:
              state.comprehensionPassedAt?.toISOString() ?? null,
            comprehensionAnswers: state.comprehensionAnswers,
            finalSelfReport: state.finalSelfReport,
          }
        : null,
      intervals: (state?.intervals ?? []).map((interval) => ({
        intervalId: interval.id,
        intervalType: interval.intervalType,
        role: interval.role,
        segmentIndex: interval.segmentIndex,
        taskAssignmentId: interval.taskAssignmentId,
        companyId: interval.companyId,
        startedAt: interval.startedAt.toISOString(),
        endedAt: interval.endedAt?.toISOString() ?? null,
        durationMs: interval.durationMs,
        isViolation: interval.isViolation,
        idleCountdownStartedAt:
          interval.idleCountdownStartedAt?.toISOString() ?? null,
        promptShownAt: interval.promptShownAt?.toISOString() ?? null,
        confirmationDeadlineAt:
          interval.confirmationDeadlineAt?.toISOString() ?? null,
        confirmedAt: interval.confirmedAt?.toISOString() ?? null,
        invalidStartedAt: interval.invalidStartedAt?.toISOString() ?? null,
        invalidEndedAt: interval.invalidEndedAt?.toISOString() ?? null,
        triggerReason: interval.triggerReason,
        endReason: interval.endReason,
        metadata: interval.metadata,
      })),
      events: events.map((event) => ({
        eventId: event.id,
        eventType: event.eventType,
        role: event.role,
        segmentIndex: event.segmentIndex,
        taskAssignmentId: event.taskAssignmentId,
        companyId: event.companyId,
        serverTime: event.serverTime.toISOString(),
        clientTime: event.clientTime?.toISOString() ?? null,
        payload: event.payload,
      })),
    };
  }

  private durationMinutes(
    state?: { startedAt: Date | null; endsAt: Date | null } | null,
  ) {
    if (!state?.startedAt || !state.endsAt) return null;
    return Math.round(
      (state.endsAt.getTime() - state.startedAt.getTime()) / 60000,
    );
  }

  private meanTimeToViewA(tasks: SessionExportRecord['tasks']) {
    const values = tasks
      .filter((task) => task.aUnlockedForBAt && task.bViewedAInfoAt)
      .map(
        (task) =>
          (task.bViewedAInfoAt!.getTime() - task.aUnlockedForBAt!.getTime()) /
          1000,
      );
    return values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : null;
  }

  private meanBSubmitDelay(tasks: SessionExportRecord['tasks']) {
    const values = tasks
      .filter((task) => task.aUnlockedForBAt && task.bCompletedAt)
      .map(
        (task) =>
          (task.bCompletedAt!.getTime() - task.aUnlockedForBAt!.getTime()) /
          1000,
      );
    return values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : null;
  }

  private sideEvidence(rows: ReturnType<ExportService['buildSideResponses']>) {
    const gradable = rows.filter(r => r.answeredAt && r.isCorrect !== null);
    const counts = (pool: string) => {
      const items = rows.filter(r => r.poolType === pool);
      return { planned: items.length, shared: items.filter(r => r.releasedAt).length,
        personal: items.filter(r => r.releaseEventAt).length, detail: items.filter(r => r.firstViewedAt).length,
        answered: items.filter(r => r.answeredAt).length };
    };
    return {
      sharedReleaseCount: rows.filter(r => r.releasedAt).length,
      detailViewedCount: rows.filter(r => r.firstViewedAt).length,
      coopExposure: counts('合作叙事池'), neutralExposure: counts('普通中性池'),
      personalReleaseCount: rows.filter(r => r.releaseEventAt).length,
      sharedOnlyCount: rows.filter(r => r.releaseSource === 'shared_only').length,
      gradableCount: gradable.length,
      ungradableCount: rows.filter(r => r.answeredAt && r.isCorrect === null).length,
      accuracyGradable: this.accuracy(gradable),
    };
  }

  private accuracy(
    rows: Array<{ answeredAt: string | null; isCorrect: boolean | null }>,
  ) {
    const answered = rows.filter((row) => row.answeredAt);
    if (!answered.length) return null;
    return answered.filter((row) => row.isCorrect).length / answered.length;
  }

  private workSegmentFromSegmentIndex(segmentIndex: number | null) {
    if (segmentIndex === 0) return 0;
    if (segmentIndex === 1) return 1;
    if (segmentIndex === 3) return 2;
    if (segmentIndex === 5) return 3;
    return null;
  }

  private formatStamp(date: Date) {
    return date
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\..+$/, '')
      .replace('T', '_');
  }

  private countImageAttachments(sessions: SessionExportRecord[]) {
    return sessions.reduce(
      (sum, session) =>
        sum +
        session.aiMessages.filter(
          (message) =>
            Array.isArray(message.attachments) &&
            message.attachments.length > 0,
        ).length,
      0,
    );
  }
}
