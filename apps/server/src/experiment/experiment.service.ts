import { answerTiming } from '../recording/side-timing';
import { lockPresence, requirePartner } from './presence';
import {
  BadRequestException,
  Injectable,
  Logger,
  MessageEvent,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  AiLevel,
  ExperimentConfig,
  ExperimentPhase,
  Pairing,
  Participant,
  ParticipantRole,
  Prisma,
  QuestionnaireTemplate,
  RuntimePhase,
  SegmentType,
  Session,
  SessionStatus,
  SessionSegmentState,
  TaskAssignment,
} from '@prisma/client';
import { Observable, Subject, Subscription } from 'rxjs';
import { checkDraftVersion, readDraftVersions } from './draft-version';
import { bReview, reviewVersion, reviewWindowMs } from './b-review';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { buildMaterialPublicUrl, normalizeMaterials } from '../admin/materials';
import { ExperimentAuditService } from '../recording/experiment-audit.service';
import { validateNumericAnswers, validateRecognition } from '../questionnaire/validate-answers';
import { arrivalSeconds, scheduleSnapshot } from './side-schedule';
import { reading13 } from './reading13';
import { checkNormal48 } from './normal48';
import {
  FORMAL_QUESTIONNAIRE_TEMPLATE_ID,
  formalQuestionnaireTemplateJson,
} from '../questionnaire/three-chapter-v1-1';
import {
  PRE_SEGMENT_INSTRUCTION_TEXTS,
  fallbackInstructionPlan,
  parseInstructionPlan,
  workSegmentFromRuntimeSegment,
} from './pre-segment-instructions';

type EnterExperimentInput = {
  nickname?: string;
  role?: ParticipantRole;
};

type RecordProgressInput = {
  sessionCode: string;
  role: ParticipantRole;
  stage: string;
  payload?: Prisma.InputJsonValue;
};

type RecordTimestampEventInput = {
  participantId: string;
  eventType: string;
  clientTime?: string;
  role?: ParticipantRole;
  taskAssignmentId?: string;
  companyId?: string;
  sideTaskPlanId?: string;
  phase?: 'PRACTICE' | 'FORMAL' | 'practice' | 'formal';
  segmentIndex?: number;
  payload?: Prisma.InputJsonValue;
};

type DraftSelector = {
  role: ParticipantRole;
  participantId?: string;
  section?: 'main' | 'feedback';
};

type SnapshotRecord = {
  id: string;
  role: string | null;
  section: string | null;
  payload: Prisma.JsonValue;
  createdAt: Date;
};

type SessionStreamEnvelope = MessageEvent & {
  type: string;
  data: unknown;
};

type RuntimeSession = Session & {
  segmentStates?: SessionSegmentState[];
  pairings: (Pairing & {
    participantA: Participant | null;
    participantB: Participant | null;
  })[];
  tasks: TaskAssignment[];
  questionnaireAnswers: {
    participantId: string;
    segmentIndex: number;
    phase: ExperimentPhase;
    answers: Prisma.JsonValue;
  }[];
  aiMessages?: {
    participantId: string | null;
    contextType: string;
    phase: ExperimentPhase | null;
    segmentIndex: number | null;
    messageRole: string;
    attachments: Prisma.JsonValue | null;
  }[];
};

type RuntimeExperimentSnapshot = {
  experimentMode?: string;
  experimentCondition?: string | null;
  aiEnabled?: boolean;
  aiCondition?: string;
  practiceAiState?: AiLevel | string | null;
  upgradeCohort?: string | null;
  segmentAiStates?: Record<string, AiLevel | string>;
  sideDispatchMode?: string;
  narrativeGroup?: string;
  themeOrder?: string[];
  instructionPlan?: Record<string, unknown>;
  fixedVariables?: Record<string, string>;
  onlineIntegrity?: OnlineIntegrityConfigSnapshot;
};

type OnlineIntegrityConfigSnapshot = {
  enabled: boolean;
  idlePromptSeconds: number;
  idleConfirmationGraceSeconds: number;
  heartbeatIntervalSeconds: number;
  connectionLostGraceSeconds: number;
  dropoutTimeoutSeconds: number;
  offscreenViolationSeconds: number;
  fullscreenRequired: boolean;
  authorizedDialogMaxSeconds: number;
  pasteAfterOffscreenWindowSeconds: number;
};

type RuntimeConfig = ExperimentConfig & {
  activeQuestionnaireTemplate: QuestionnaireTemplate | null;
  practiceQuizTemplate: QuestionnaireTemplate | null;
};

type BarrierTarget = 'practice' | 'formal';
type FormalQuestionnaireKind = 'segment_survey' | 'post_survey';

const PRACTICE_TUTORIAL_STEPS = [
  'material_tab',
  'task_acknowledge',
  'ai_message',
  'sidetask_open',
  'sidetask_answer',
] as const;

const TIMESTAMP_EVENT_TYPES = new Set([
  'work_segment_started',
  'work_segment_ended',
  'company_context_entered',
  'company_context_exited',
  'side_area_entered',
  'main_area_returned',
  'mainline_activity',
  'main_context_activity',
  'side_activity',
  'ai_wait_started',
  'ai_wait_ended',
  'b_a_original_material_view_started',
  'b_a_original_material_view_ended',
  'b_handoff_rendered',
  'survey_opened',
  'survey_submit_attempt',
  'survey_submit_failed',
]);

@Injectable()
export class ExperimentService implements OnModuleInit, OnModuleDestroy {
  private readonly sessionStreams = new Map<string, Subject<SessionStreamEnvelope>>();
  private readonly sessionEventCache = new Map<string, SessionStreamEnvelope[]>();
  private readonly logger = new Logger(ExperimentService.name);
  private integritySweepTimer?: NodeJS.Timeout;
  private nextSessionEventId = 1;
  private readonly streamInstanceId = randomUUID();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: ExperimentAuditService,
  ) {}

  onModuleInit() {
    this.integritySweepTimer = setInterval(() => {
      void this.sweepOnlineIntegrityStates().catch((error: unknown) => {
        this.logger.warn(`Online integrity sweep failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, 5000);
    this.integritySweepTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.integritySweepTimer) clearInterval(this.integritySweepTimer);
  }

  async createSession(_input: EnterExperimentInput = {}) {
    return {
      ok: false,
      error: 'Legacy endpoint removed. Please use /auth/login.',
    };
  }

  async joinSession(_sessionCode: string, _input: EnterExperimentInput = {}) {
    return {
      ok: false,
      error: 'Legacy endpoint removed. Please use /auth/login.',
    };
  }

  createSessionEventStream(sessionCode: string, participantId?: string, lastEventId?: string): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let disposed = false;
      let lastRuntimeSignature = '';
      const sessionStream = this.getSessionStream(sessionCode);
      const replayEvents = this.getReplayEvents(sessionCode, lastEventId);

      const emitRuntime = async () => {
        if (disposed) return;
        try {
          const runtime = await this.getRuntime(sessionCode, participantId);
          const signature = JSON.stringify(runtime);
          if (signature === lastRuntimeSignature) return;
          lastRuntimeSignature = signature;
          subscriber.next({ id: this.issueSessionEventId(), type: 'runtime', data: runtime, retry: 1000 });
        } catch (error) {
          subscriber.next({
            id: this.issueSessionEventId(),
            type: 'runtime_error',
            retry: 1000,
            data: {
              message:
                error instanceof Error ? error.message : `Failed to refresh runtime for ${sessionCode}`,
            },
          });
        }
      };

      for (const event of replayEvents) {
        subscriber.next(event);
      }

      const sessionSubscription: Subscription = sessionStream.subscribe((event) => {
        if (event.type === 'runtime_invalidated') {
          void emitRuntime();
          return;
        }
        subscriber.next(event);
      });

      const intervalHandle = setInterval(() => {
        void emitRuntime();
      }, 2000);

      void emitRuntime();

      return () => {
        disposed = true;
        clearInterval(intervalHandle);
        sessionSubscription.unsubscribe();
      };
    });
  }

  async startPractice(sessionCode: string) {
    const config = await this.ensureConfig();
    const session = await this.prisma.session.findUnique({ where: { code: sessionCode } });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await lockPresence(tx, sessionCode);
      const latest = await tx.session.findUniqueOrThrow({ where: { code: sessionCode } });
      if (latest.runtimePhase !== RuntimePhase.PRACTICE_QUIZ) throw new BadRequestException('当前不是测试题阶段');
      await this.startPracticePhase(tx, session.id, config, now);
    });

    this.emitRuntimeInvalidated(sessionCode);
    return { ok: true };
  }

  async getPracticeQuiz(sessionCode: string) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    const template = synced.config.practiceQuizTemplate ?? synced.config.activeQuestionnaireTemplate;
    const items = this.normalizeQuestionnaireItems(template?.items);

    return {
      ok: true,
      questionnaire: template
        ? {
            id: template.id,
            title: template.title,
            items,
          }
        : null,
      passCount: this.resolvePracticeQuizPassCount(synced.config.practiceQuizPassCount, items.length),
    };
  }

  async submitPracticeQuiz(sessionCode: string, participantId: string, answers: Prisma.InputJsonValue) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    const participant = await this.prisma.participant.findUnique({ where: { id: participantId } });
    if (!participant) throw new NotFoundException('Participant not found');

    const template = synced.config.practiceQuizTemplate ?? synced.config.activeQuestionnaireTemplate;
    if (!template) {
      throw new BadRequestException('Practice quiz template is not configured');
    }

    const items = this.normalizeQuestionnaireItems(template.items);
    const rawAnswerMap = answers && typeof answers === 'object' ? (answers as Record<string, unknown>) : {};
    const selectedAnswers = Object.fromEntries(
      items.map((item) => [item.id, typeof rawAnswerMap[item.id] === 'string' ? String(rawAnswerMap[item.id]) : '']),
    ) as Prisma.InputJsonObject;
    const correctCount = items.reduce((count, item) => {
      if (!item.correctOption) return count;
      return selectedAnswers[item.id] === item.correctOption ? count + 1 : count;
    }, 0);
    const passCount = this.resolvePracticeQuizPassCount(synced.config.practiceQuizPassCount, items.length);
    const passed = correctCount >= passCount;
    const payload: Prisma.InputJsonObject = {
      selectedAnswers,
      correctCount,
      passCount,
      passed,
    };

    await this.prisma.$transaction(async (tx) => {
      // 双方可能同时提交测试题；锁住同一 session，确保第二个事务能看到
      // 第一个人的通过记录并只推进一次测试轮教学阶段。
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`practice-quiz:${sessionCode}`}))`;
      await lockPresence(tx, sessionCode);
      await tx.questionnaireResponse.create({
        data: {
          sessionId: session.id,
          participantId,
          templateId: template.id,
          phase: ExperimentPhase.PRACTICE,
          segmentIndex: 0,
          answers: { ...payload, templateItems: template.items as Prisma.InputJsonValue },
        },
      });

      await tx.taskProgress.createMany({
        data: [
          {
            sessionId: session.id,
            participantId,
            stage: 'practice_quiz_submitted',
            payload,
          },
          {
            sessionId: session.id,
            participantId,
            stage: passed ? 'practice_quiz_passed' : 'practice_quiz_failed',
            payload,
          },
        ],
      });

      if (!passed) return;

      const pairing = await tx.pairing.findFirst({
        where: { sessionId: session.id },
        select: { participantAId: true, participantBId: true },
      });
      if (!pairing?.participantAId || !pairing.participantBId) return;

      const passedRows = await tx.questionnaireResponse.findMany({
        where: {
          sessionId: session.id,
          phase: ExperimentPhase.PRACTICE,
          segmentIndex: 0,
        },
        select: { participantId: true, answers: true },
        orderBy: { submittedAt: 'desc' },
      });

      const latestPassedByParticipant = new Map<string, boolean>();
      for (const row of passedRows) {
        if (latestPassedByParticipant.has(row.participantId)) continue;
        latestPassedByParticipant.set(
          row.participantId,
          Boolean((row.answers as Record<string, unknown> | null)?.passed),
        );
      }

      const bothPassed =
        latestPassedByParticipant.get(pairing.participantAId) === true &&
        latestPassedByParticipant.get(pairing.participantBId) === true;

      if (!bothPassed) return;

      const currentSession = await tx.session.findUnique({
        where: { id: session.id },
        select: { runtimePhase: true },
      });
      if (currentSession?.runtimePhase !== RuntimePhase.PRACTICE_QUIZ) return;

      await this.startPracticeTutorialPhase(tx, session.id, synced.config, new Date());
    });

    await this.audit.recordMany([
      {
        sessionId: session.id,
        participantId,
        role: participant.role,
        eventType: 'practice_quiz_submitted',
        phase: ExperimentPhase.PRACTICE,
        segmentIndex: 0,
        payload,
      },
      {
        sessionId: session.id,
        participantId,
        role: participant.role,
        eventType: passed ? 'practice_quiz_passed' : 'practice_quiz_failed',
        phase: ExperimentPhase.PRACTICE,
        segmentIndex: 0,
        payload,
      },
    ]);

    this.emitRuntimeInvalidated(sessionCode);
    if (passed) {
      await this.tryStartPracticeAfterGate(sessionCode);
    }
    return { ok: true, correctCount, passCount, passed };
  }

  async readyPractice(sessionCode: string, participantId: string) {
    const result = await this.markBarrierReady(sessionCode, participantId, 'practice');
    this.emitRuntimeInvalidated(sessionCode);
    return result;
  }

  async completePractice(sessionCode: string) {
    const { session } = await this.syncRuntime(sessionCode);
    if (session.runtimePhase === RuntimePhase.PRACTICE) {
      throw new BadRequestException('测试轮由双方各自计时结束，不能提前结束');
    }
    this.emitRuntimeInvalidated(sessionCode);
    return { ok: true };
  }

  async readyFormal(sessionCode: string, participantId: string) {
    const result = await this.markBarrierReady(sessionCode, participantId, 'formal');
    this.emitRuntimeInvalidated(sessionCode);
    return result;
  }

  async receipts(code:string, input:{participantId:string;segmentIndex:number;claim?:string;events:unknown[]}) {
    const {participantId,segmentIndex,claim,events}=input;
    const session=await this.prisma.session.findUniqueOrThrow({where:{code},include:{pairings:true}});
    if(!session.pairings[0] || !participantId || ![session.pairings[0].participantAId,session.pairings[0].participantBId].includes(participantId) ||
      !(session.experimentSnapshot as any)?.meeting13 ||
      ![1,3,5].includes(segmentIndex) || !Array.isArray(events) || events.length>64 ||
      JSON.stringify(events).length>32768) throw new BadRequestException('Invalid receipt batch');
    const role=this.resolveParticipantRole(session.pairings[0],participantId);
    const key={sessionId:session.id,participantId,segmentIndex};
    const rows=events.map(raw=>{
      const event=raw as Record<string,unknown>;
      if(typeof event?.eventId!=='string'|| !/^[a-f0-9-]{36}$/.test(event.eventId) ||
        !['shown','skipped','choice','entry','confirm','material','closed'].includes(String(event.kind)) ||
        typeof event.clientAt!=='number'|| !Number.isFinite(new Date(event.clientAt).getTime()))
        throw new BadRequestException('Invalid receipt');
      return {...key,eventId:event.eventId,kind:String(event.kind),clientAt:new Date(event.clientAt),body:event as Prisma.InputJsonObject};
    });
    if(rows.length) await this.prisma.researchReceipt.createMany({data:rows,skipDuplicates:true});
    if(!claim) return {ok:true};
    await this.assertRoleCanContinue(session.id,role);
    const plan=await this.prisma.sideTaskPlan.findFirst({where:{id:claim,sessionId:session.id,segmentIndex}});
    const now=Date.now();
    if(session.runtimePhase!==RuntimePhase.FORMAL_WORK || session.currentSegmentIndex!==segmentIndex ||
       !session.currentSegmentEnds || session.currentSegmentEnds.getTime()<=now ||
       !plan?.scheduledAt || !['modal','ticker'].includes(plan.plannedReminderType??'') ||
       now<plan.scheduledAt.getTime() || now-plan.scheduledAt.getTime()>=20000 || plan.isArchivedAtSegmentEnd)
      return {granted:false};
    const result=await this.prisma.researchReceipt.createMany({skipDuplicates:true,data:[{
      ...key,eventId:`permit:${claim}`,kind:'permit',body:{planId:claim,type:plan.plannedReminderType},
    }]});
    return {granted:result.count===1};
  }

  async readingPulse(sessionCode:string, participantId:string, pulse:{segment:number;epoch:string;seq:number;elapsed:number;visible:boolean}) {
    const session=await this.prisma.session.findUniqueOrThrow({where:{code:sessionCode},include:{pairings:true}});
    if(session.runtimePhase!==RuntimePhase.PRE_SEGMENT_INSTRUCTION || !(session.experimentSnapshot as any)?.meeting13 ||
       pulse.segment!==workSegmentFromRuntimeSegment(session.currentSegmentIndex) || !session.pairings[0] ||
       !/^[a-f0-9-]{36}$/.test(pulse.epoch) || !Number.isSafeInteger(pulse.seq) || pulse.seq<0 ||
       !Number.isFinite(pulse.elapsed) || pulse.elapsed<0 || typeof pulse.visible!=='boolean') throw new BadRequestException('Invalid pulse');
    if(!participantId||![session.pairings[0].participantAId,session.pairings[0].participantBId].includes(participantId)) throw new BadRequestException('Invalid reader');
    const role=this.resolveParticipantRole(session.pairings[0],participantId);
    await this.assertRoleCanContinue(session.id,role);
    const key={sessionId:session.id,participantId,segmentIndex:pulse.segment};
    return this.prisma.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(key)}))`;
      const where={sessionId_participantId_segmentIndex:key};
      const old=await tx.readingCredit.findUnique({where});
      const lastAt=new Date();
      const same=old?.epoch===pulse.epoch;
      if(old && (same ? pulse.seq<=old.seq : pulse.seq!==0)) return {creditedMs:old.creditedMs,stale:!same};
      const gap=old ? +lastAt-+old.lastAt : 0;
      const credit=old?.visible && same && pulse.seq===old.seq+1 && gap<=3000
        ? Math.max(0,Math.floor(Math.min(2500,gap,pulse.elapsed))) : 0;
      const data={lastAt,epoch:pulse.epoch,seq:pulse.seq,visible:pulse.visible,creditedMs:Math.min(15000,(old?.creditedMs??0)+credit)};
      await tx.readingCredit.upsert({where,create:{...key,...data},update:data});
      return {creditedMs:data.creditedMs,stale:false};
    });
  }

  async openPreSegmentInstruction(sessionCode: string, participantId: string) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    if (session.runtimePhase !== RuntimePhase.PRE_SEGMENT_INSTRUCTION) {
      throw new BadRequestException('Current session phase does not support pre-segment instruction');
    }
    const pairing = session.pairings[0];
    if (!pairing) throw new BadRequestException('Session pairing record is missing');
    const role = this.resolveParticipantRole(pairing, participantId);
    await this.assertRoleCanContinue(session.id, role);
    const workSegment = workSegmentFromRuntimeSegment(session.currentSegmentIndex);
    const now = new Date();
    const instruction = this.resolvePreSegmentInstruction(session);
    const payload = {
      workSegment,
      segmentIndex: session.currentSegmentIndex,
      instructionType: instruction.instructionType,
      instructionTextId: instruction.instructionTextId,
      instructionFamily: instruction.instructionFamily,
      instructionVersion: instruction.plan.version,
      pageOpenTime: now.toISOString(),
      continueEnabledTime: new Date(now.getTime() + instruction.durationSeconds * 1000).toISOString(),
    } as Prisma.InputJsonObject;

    await this.prisma.$transaction(async (tx) => {
      const existingRows = await tx.taskProgress.findMany({
        where: { sessionId: session.id, participantId, stage: 'pre_segment_instruction_opened' },
        orderBy: { createdAt: 'desc' },
      });
      const existing = existingRows.find((row) => this.progressWorkSegment(row.payload) === workSegment);
      if (existing) return;
      await tx.taskProgress.create({ data: { sessionId: session.id, participantId, stage: 'pre_segment_instruction_opened', payload } });
      await tx.experimentEvent.create({
        data: {
          sessionId: session.id,
          participantId,
          role,
          eventType: 'pre_segment_instruction_opened',
          phase: ExperimentPhase.FORMAL,
          segmentIndex: session.currentSegmentIndex,
          serverTime: now,
          payload,
        },
      });
    });

    this.emitRuntimeInvalidated(sessionCode);
    return { ok: true };
  }

  async completePreSegmentInstruction(sessionCode: string, participantId: string) {
    const config = await this.ensureConfig();
    const integrityContext = await this.getIntegrityContext(sessionCode, participantId);
    await this.assertRoleCanContinue(integrityContext.session.id, integrityContext.role);
    const result = await this.prisma.$transaction(async (tx) => {
      // 两名参与者通常会在 15 秒门槛到达后同时点击继续；串行化屏障，
      // 保证第二个事务能看到第一个完成记录并启动正式工作段。
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pre-segment-instruction:${sessionCode}`}))`;
      const presence = await lockPresence(tx, sessionCode);
      const session = await tx.session.findUnique({
        where: { code: sessionCode },
        include: {
          pairings: { include: { participantA: true, participantB: true } },
          tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] },
          questionnaireAnswers: true,
        },
      });
      if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);
      if (session.runtimePhase !== RuntimePhase.PRE_SEGMENT_INSTRUCTION) {
        throw new BadRequestException('Current session phase does not support pre-segment instruction');
      }
      const pairing = session.pairings[0];
      if (!pairing) throw new BadRequestException('Session pairing record is missing');
      if (participantId !== pairing.participantAId && participantId !== pairing.participantBId) {
        throw new BadRequestException('Participant does not belong to this session');
      }

      const role = participantId === pairing.participantAId ? ParticipantRole.A : ParticipantRole.B;
      const workSegment = workSegmentFromRuntimeSegment(session.currentSegmentIndex);
      const instruction = this.resolvePreSegmentInstruction(session);
      const openedRows = await tx.taskProgress.findMany({
        where: { sessionId: session.id, participantId, stage: 'pre_segment_instruction_opened' },
        orderBy: { createdAt: 'desc' },
      });
      const opened = openedRows.find((row) => this.progressWorkSegment(row.payload) === workSegment);
      if (!opened) throw new BadRequestException('Instruction page has not been opened');

      const openedAt = this.progressDate(opened.payload, 'pageOpenTime') ?? opened.createdAt;
      const enabledAt = new Date(openedAt.getTime() + instruction.durationSeconds * 1000);
      if ((session.experimentSnapshot as any)?.meeting13) {
        const credit=await tx.readingCredit.findUnique({where:{sessionId_participantId_segmentIndex:{
          sessionId:session.id,participantId,segmentIndex:workSegment,
        }}});
        if(!credit?.visible || credit.creditedMs<15000 || Date.now()-credit.lastAt.getTime()>3000)
          throw new BadRequestException('Reading credit incomplete');
      }
      const now = new Date();
      if (now < enabledAt) {
        throw new BadRequestException('Instruction reading time has not elapsed');
      }

      const completedRows = await tx.taskProgress.findMany({
        where: { sessionId: session.id, stage: 'pre_segment_instruction_completed' },
        orderBy: { createdAt: 'asc' },
      });
      const selfCompleted = completedRows.some(
        (row) => row.participantId === participantId && this.progressWorkSegment(row.payload) === workSegment,
      );
      if (!selfCompleted) {
        const payload = {
          workSegment,
          segmentIndex: session.currentSegmentIndex,
          instructionType: instruction.instructionType,
          instructionTextId: instruction.instructionTextId,
          instructionFamily: instruction.instructionFamily,
          instructionVersion: instruction.plan.version,
          pageOpenTime: openedAt.toISOString(),
          continueEnabledTime: enabledAt.toISOString(),
          continueClickTime: now.toISOString(),
          viewDurationSeconds: Math.max(0, Math.round((now.getTime() - openedAt.getTime()) / 1000)),
        } as Prisma.InputJsonObject;
        await tx.taskProgress.create({ data: { sessionId: session.id, participantId, stage: 'pre_segment_instruction_completed', payload } });
        await tx.experimentEvent.create({
          data: {
            sessionId: session.id,
            participantId,
            role,
            eventType: 'pre_segment_instruction_completed',
            phase: ExperimentPhase.FORMAL,
            segmentIndex: session.currentSegmentIndex,
            serverTime: now,
            payload,
          },
        });
      }

      const refreshedCompleted = await tx.taskProgress.findMany({
        where: { sessionId: session.id, stage: 'pre_segment_instruction_completed' },
        select: { participantId: true, payload: true },
      });
      const completedIds = new Set(
        refreshedCompleted
          .filter((row) => this.progressWorkSegment(row.payload) === workSegment)
          .map((row) => row.participantId),
      );
      const droppedB = pairing.participantBId
        ? await tx.participantIntegrityState.findUnique({
            where: { sessionId_participantId: { sessionId: session.id, participantId: pairing.participantBId } },
          })
        : null;
      const bothCompleted =
        Boolean(pairing.participantAId && completedIds.has(pairing.participantAId)) &&
        Boolean(pairing.participantBId && (completedIds.has(pairing.participantBId) || droppedB?.hasFormalDropout));
      if (!bothCompleted) return { ok: true, started: false, waiting: true };

      if (workSegment === 1) requirePartner(presence, role, +now);
      await this.startFormalWorkSegmentTx(tx, session.id, session.currentSegmentIndex, config, now, workSegment === 1);
      const aNextTask = session.tasks.find((task) => task.phase === ExperimentPhase.FORMAL && !task.aSubmittedAt);
      if (aNextTask) {
        await this.restoreTaskDraftsFromLatestFreeze(tx, session.id, aNextTask.id, session.currentSegmentIndex);
      }
      return { ok: true, started: true, waiting: false };
    });

    this.emitRuntimeInvalidated(sessionCode);
    return result;
  }

  async getSessionState(sessionCode: string) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    const pairing = session.pairings[0] ?? null;

    return {
      ok: true,
      session: {
        id: session.id,
        code: session.code,
        status: session.status,
        runtimePhase: session.runtimePhase,
        currentSegmentIndex: session.currentSegmentIndex,
        currentSegmentType: session.currentSegmentType,
        createdAt: session.createdAt,
      },
      pairing: pairing ? { matched: Boolean(pairing.participantBId) } : null,
    };
  }

  async getRuntime(sessionCode: string, participantId?: string) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    const config = synced.config;
    const pairing = session.pairings[0];
    if (!pairing) throw new BadRequestException('Session pairing record is missing');

    if (!participantId || ![pairing.participantAId, pairing.participantBId].includes(participantId)) {
      throw new BadRequestException('参与者与当前场次不符');
    }
    const assignedRole = this.resolveParticipantRole(pairing, participantId);
    const currentParticipant = assignedRole === ParticipantRole.A ? pairing.participantA : pairing.participantB;

    let roleTask: TaskAssignment | undefined;
    if (session.runtimePhase === RuntimePhase.PRACTICE) {
      roleTask = session.tasks.find((task) => task.phase === ExperimentPhase.PRACTICE);
    } else if (assignedRole === ParticipantRole.B) {
      roleTask = session.tasks
        .filter((t) => t.phase === ExperimentPhase.FORMAL && t.bSequenceIndex !== null && !t.bCompletedAt)
        .sort((a, b) => (b.bSequenceIndex ?? 0) - (a.bSequenceIndex ?? 0))[0];
    } else {
      roleTask = session.tasks.find((task) => task.phase === ExperimentPhase.FORMAL && !task.aSubmittedAt);
    }

    const currentCompany = roleTask
      ? await this.prisma.company.findUnique({ where: { id: roleTask.companyId } })
      : null;
    const fallbackCompany =
      currentCompany && !this.hasUsableMaterials(currentCompany)
        ? await this.prisma.company.findUnique({ where: { id: 'company-p01-baseline' } })
        : null;
    const syncState = await this.getSyncState(session, assignedRole);
    const aiVersion = (session.experimentSnapshot as { aiConfigVersion?: string } | null)?.aiConfigVersion;
    const aiSettings = aiVersion
      ? (await this.prisma.aiProfile.findUnique({ where: { id: aiVersion } }))?.settings as { basicDisplayName?: string; advancedDisplayName?: string } | null
      : await this.prisma.aiSettings.findUnique({ where: { id: 'default' } });
    const practiceQuizItems = this.normalizeQuestionnaireItems(
      config.practiceQuizTemplate?.items ?? config.activeQuestionnaireTemplate?.items,
    );
    const practiceQuizPassed = participantId
      ? session.questionnaireAnswers.some(
          (answer) =>
            answer.participantId === participantId &&
            answer.phase === ExperimentPhase.PRACTICE &&
            answer.segmentIndex === 0 &&
            Boolean((answer.answers as Record<string, unknown> | null)?.passed),
        )
      : false;
    const practiceTutorialState = participantId
      ? await this.getPracticeTutorialState(session.id, participantId)
      : null;
    const paymentPhoneConfirmed = participantId
      ? Boolean(await this.prisma.taskProgress.findFirst({
          where: { sessionId: session.id, participantId, stage: 'payment_phone_confirmed' },
          select: { id: true },
        }))
      : false;
    const isPracticePhase = session.runtimePhase === RuntimePhase.PRACTICE;
    const currentTaskPhase = isPracticePhase ? ExperimentPhase.PRACTICE : ExperimentPhase.FORMAL;
    const practiceTimerEndsAt =
      isPracticePhase && participantId ? await this.getPracticeTimerEndsAt(session.id, participantId) : null;
    const activeQuestionnaire = participantId
      ? this.buildActiveQuestionnaire(session, config, assignedRole, participantId)
      : null;
    const questionnaireDraft = participantId && activeQuestionnaire
      ? await this.prisma.questionnaireDraft.findUnique({
          where: {
            sessionId_participantId_phase_segmentIndex: {
              sessionId: session.id,
              participantId,
              phase: ExperimentPhase.FORMAL,
              segmentIndex: activeQuestionnaire.segmentIndex,
            },
          },
        })
      : null;
    const questionnaireSubmitted = participantId
      ? this.hasSubmittedQuestionnaire(session, participantId, activeQuestionnaire?.segmentIndex ?? session.currentSegmentIndex)
      : false;
    const review = assignedRole === ParticipantRole.B && roleTask && !isPracticePhase
      ? bReview(roleTask, session.segmentStates ?? []) : null;
    const bAccessReady = assignedRole === ParticipantRole.B && this.isBAccessReady(session, roleTask);
    const onlineIntegrity = this.onlineIntegrityConfig(session.experimentSnapshot);
    if (participantId && onlineIntegrity.enabled && session.runtimePhase === RuntimePhase.FORMAL_WORK) {
      await this.ensureIntegrityState(session.id, participantId, assignedRole, new Date());
      await this.evaluateConnectionStates(session.id, onlineIntegrity, new Date());
    }
    const integrityStates = participantId
      ? await this.prisma.participantIntegrityState.findMany({ where: { sessionId: session.id } })
      : [];
    const selfIntegrity = participantId
      ? integrityStates.find((state) => state.participantId === participantId) ?? null
      : null;

    return {
      ok: true,
      assignedRole,
      aForm13: (session.experimentSnapshot as any)?.taskFormVariant?.A,
      bForm13: (session.experimentSnapshot as any)?.taskFormVariant?.B,
      meeting13: Boolean((session.experimentSnapshot as any)?.meeting13),
      maskedPhone: this.maskPhone(currentParticipant?.phone),
      phase: this.mapRuntimePhase(session.runtimePhase),
      segmentIndex: session.currentSegmentIndex,
      segmentType: session.currentSegmentType,
      segmentRemainingSeconds: this.getRemainingSeconds(practiceTimerEndsAt ?? session.currentSegmentEnds),
      currentTask: roleTask
        ? {
            id: roleTask.id,
            sortOrder: roleTask.sortOrder,
            sequenceIndex: roleTask.sequenceIndex,
            company: currentCompany ? this.serializeCompany(currentCompany, assignedRole, fallbackCompany,
              bAccessReady && !!roleTask.bViewedAMaterialsAt) : null,
            aSubmittedAt: roleTask.aSubmittedAt,
            aUnlockedForBAt: roleTask.aUnlockedForBAt,
            bViewedAInfoAt: roleTask.bViewedAInfoAt,
            bViewedAMaterialsAt: roleTask.bViewedAMaterialsAt,
            bCanSubmitAt: roleTask.bCanSubmitAt,
            bAssignedAt: roleTask.bAssignedAt,
            bReviewCompletedAt: roleTask.bReviewCompletedAt,
            bReviewRemainingSeconds: review?.bReviewRemainingSeconds ?? null,
            bCompletedAt: roleTask.bCompletedAt,
            aAiLevelAtWindow: roleTask.aAiLevelAtWindow,
            bPreAAiLevel: roleTask.bPreAAiLevel,
            bPostAAiLevel: roleTask.bPostAAiLevel,
            crossUpgradeBoundaryFlag: roleTask.crossUpgradeBoundaryFlag,
          }
        : null,
      taskRemainingSeconds:
        assignedRole === ParticipantRole.A && roleTask ? this.getRemainingSeconds(roleTask.aDeadlineAt)
          : session.runtimePhase === RuntimePhase.FORMAL_WORK ? review?.bReviewRemainingSeconds ?? null : null,
      aInfoUnlocked: assignedRole === ParticipantRole.B ? bAccessReady : Boolean(roleTask?.aUnlockedForBAt),
      bHasViewedAInfo: Boolean(roleTask?.bViewedAInfoAt),
      bHasViewedAMaterials: Boolean(roleTask?.bViewedAMaterialsAt),
      bCanSubmit: bAccessReady && !roleTask?.bCompletedAt,
      isIdle: !roleTask,
      isFrozen: Boolean(roleTask?.frozenAt),
      isPreA: assignedRole === ParticipantRole.B && Boolean(roleTask && !roleTask.aSubmittedAt),
      questionnaireSubmitted,
      paymentPhoneConfirmed,
      experimentMode: session.experimentMode,
      experimentSnapshot: session.experimentSnapshot,
      practiceDurationMinutes: this.practiceDurationForRole(session, config, assignedRole),
      onlineIntegrity: {
        config: onlineIntegrity,
        commitmentCompleted: Boolean(selfIntegrity?.comprehensionPassedAt),
        outcome: participantId ? this.integrityOutcome(assignedRole, participantId, integrityStates) : 'ACTIVE',
        self: selfIntegrity,
        qualityFlags: this.integrityQualityFlags(integrityStates),
      },
      instructionBlocks: this.buildInstructionBlocks(config.instructionBlocks, session.experimentMode),
      aiEnabled: this.parseExperimentSnapshot(session.experimentSnapshot)?.aiEnabled !== false,
      aiLevel: this.getCurrentAiLevel(config, session.currentSegmentIndex, session),
      aiDisplayNames: {
        basic: aiSettings?.basicDisplayName || 'aiseek',
        advanced: aiSettings?.advancedDisplayName || 'aiseek pro',
      },
      aiUpgradeNotice: this.buildAiUpgradeNotice(config, session),
      feedbackNotificationDurationSec: config.feedbackNotificationDurationSec,
      preSegmentInstruction: participantId
        ? await this.getPreSegmentInstructionRuntime(session, participantId)
        : null,
      ...(await this.getSideTaskRuntime(session, config, participantId)),
      syncState,
      questionnaireTemplate: activeQuestionnaire?.questionnaire ?? null,
      questionnaireDraft: questionnaireDraft
        ? {
            status: questionnaireDraft.status,
            answers: questionnaireDraft.answers,
            firstStartedAt: questionnaireDraft.firstStartedAt,
            lastSavedAt: questionnaireDraft.lastSavedAt,
            submittedAt: questionnaireDraft.submittedAt,
          }
        : null,
      practiceQuizTemplate:
        (!practiceQuizPassed || this.mapRuntimePhase(session.runtimePhase) === 'practice_quiz') && config.practiceQuizTemplate
          ? {
              id: config.practiceQuizTemplate.id,
              title: config.practiceQuizTemplate.title,
              items: practiceQuizItems.map(({ id, prompt, options }) => ({ id, prompt, options })),
            }
          : null,
      practiceQuizPassCount: this.resolvePracticeQuizPassCount(config.practiceQuizPassCount, practiceQuizItems.length),
      practiceQuizPassed,
      practiceTutorialState: isPracticePhase || session.runtimePhase === RuntimePhase.FORMAL_READY ? practiceTutorialState : null,
    };
  }

  async recordProgress(input: RecordProgressInput) {
    const session = await this.prisma.session.findUnique({
      where: { code: input.sessionCode },
      include: {
        pairings: {
          include: {
            participantA: true,
            participantB: true,
          },
        },
      },
    });

    if (!session) throw new NotFoundException(`Session ${input.sessionCode} not found`);
    const pairing = session.pairings[0];
    if (!pairing) throw new BadRequestException('Session pairing record is missing');

    const participant = input.role === ParticipantRole.A ? pairing.participantA : pairing.participantB;
    if (!participant) {
      throw new BadRequestException(`Participant with role ${input.role} has not joined yet`);
    }

    const rawPayload =
      input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
        ? { ...(input.payload as Record<string, unknown>) }
        : {};
    const taskId =
      typeof rawPayload.taskId === 'string' ? rawPayload.taskId : '';
    const task = taskId
      ? await this.prisma.taskAssignment.findFirst({
          where: { id: taskId, sessionId: session.id },
        })
      : null;

    let persistedPayload = input.payload ?? null;
    if (input.stage === 'b_feedback_to_a' || input.stage === 'b_feedback_submitted') {
      if (input.role !== ParticipantRole.B || !task) throw new BadRequestException('反馈来源无效');
      this.assertBAccessReady(session, task, '反馈');
    }
    if (input.stage === 'b_feedback_to_a') {
      if (task?.phase === ExperimentPhase.PRACTICE || session.runtimePhase === RuntimePhase.PRACTICE) {
        throw new BadRequestException('测试轮不提供反馈环节');
      }
      if (input.role !== ParticipantRole.B || !task || task.bSequenceIndex === null) {
        throw new BadRequestException('B 反馈缺少有效的来源任务');
      }
      const activeATask = await this.prisma.taskAssignment.findFirst({
        where: {
          sessionId: session.id,
          phase: task.phase,
          aStartedAt: { not: null },
          aSubmittedAt: null,
        },
        orderBy: { aStartedAt: 'desc' },
        select: { id: true, companyId: true },
      });
      persistedPayload = {
        ...rawPayload,
        feedbackContext: {
          sourceTaskAssignmentId: task.id,
          sourceCompanyId: task.companyId,
          aActiveTaskAssignmentIdAtSend: activeATask?.id ?? null,
          aActiveCompanyIdAtSend: activeATask?.companyId ?? null,
        },
      } as Prisma.InputJsonValue;
    }

    const progress = await this.prisma.taskProgress.create({
      data: {
        sessionId: session.id,
        participantId: participant.id,
        stage: input.stage,
        payload: persistedPayload ?? Prisma.JsonNull,
      },
    });

    await this.audit.record({
      sessionId: session.id,
      participantId: participant.id,
      taskAssignmentId: task?.id ?? null,
      companyId: task?.companyId ?? null,
      role: input.role,
      eventType: input.stage,
      phase: task?.phase ?? session.currentPhase ?? null,
      segmentIndex: session.currentSegmentIndex,
      payload: persistedPayload,
    });

    const eventPayload = {
      id: progress.id,
      stage: progress.stage,
      payload: ['a_form_saved', 'b_workspace_saved', 'b_feedback_saved', 'b_feedback_submitted'].includes(input.stage)
        ? { taskId } : progress.payload,
      createdAt: progress.createdAt,
      role: input.role,
    };
    this.emitSessionEvent(input.sessionCode, {
      type: input.stage,
      data: eventPayload,
    });

    if (input.stage === 'practice_tutorial_completed') {
      await this.startPracticeTimerForParticipant(input.sessionCode, participant.id, input.role);
    }

    return {
      ok: true,
      progress: {
        id: progress.id,
        stage: progress.stage,
        sessionId: progress.sessionId,
        createdAt: progress.createdAt,
      },
    };
  }

  async integrityHeartbeat(sessionCode: string, input: {
    participantId: string;
    lastValidActivityAt?: string;
    clientTime?: string;
  }) {
    const context = await this.getIntegrityContext(sessionCode, input.participantId);
    const { session, role, config } = context;
    const now = new Date();
    if (!config.enabled || session.runtimePhase !== RuntimePhase.FORMAL_WORK) {
      return { ok: true, monitoring: false, phase: this.mapRuntimePhase(session.runtimePhase) };
    }

    const lastValidActivityAt = this.safeClientTime(input.lastValidActivityAt, now);
    const state = await this.prisma.participantIntegrityState.upsert({
      where: { sessionId_participantId: { sessionId: session.id, participantId: input.participantId } },
      update: {
        lastHeartbeatAt: now,
        ...(lastValidActivityAt ? { lastValidActivityAt } : {}),
      },
      create: {
        sessionId: session.id,
        participantId: input.participantId,
        role,
        lastHeartbeatAt: now,
        lastValidActivityAt: lastValidActivityAt ?? now,
      },
    });
    await this.closeOpenIntegrityInterval(state.id, 'DISCONNECT', now, 'heartbeat_restored');
    await this.refreshIntegrityCurrentState(state.id, now);
    await this.evaluateConnectionStates(session.id, config, now);
    const states = await this.prisma.participantIntegrityState.findMany({ where: { sessionId: session.id } });
    return {
      ok: true,
      monitoring: true,
      serverTime: now.toISOString(),
      outcome: this.integrityOutcome(role, input.participantId, states),
      qualityFlags: this.integrityQualityFlags(states),
    };
  }

  async recordIntegrityEvent(sessionCode: string, input: {
    participantId: string;
    eventType: string;
    clientTime?: string;
    intervalId?: string;
    payload?: Prisma.InputJsonValue;
  }) {
    const allowed = new Set([
      'offscreen_started', 'offscreen_ended', 'inactivity_started', 'inactivity_ended',
      'idle_prompt_shown', 'idle_prompt_confirmed', 'valid_activity', 'clipboard_copy', 'clipboard_paste',
      'partner_dropout_notice_shown',
    ]);
    if (!allowed.has(input.eventType)) throw new BadRequestException('Unsupported integrity event');
    const { session, role, config } = await this.getIntegrityContext(sessionCode, input.participantId);
    if (!config.enabled || session.runtimePhase !== RuntimePhase.FORMAL_WORK) {
      return { ok: true, ignored: true, reason: 'outside_formal_work' };
    }
    const now = new Date();
    const clientTime = this.safeClientTime(input.clientTime, now);
    const payload = input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
      ? input.payload as Record<string, unknown>
      : {};
    const state = await this.prisma.participantIntegrityState.upsert({
      where: { sessionId_participantId: { sessionId: session.id, participantId: input.participantId } },
      update: {},
      create: { sessionId: session.id, participantId: input.participantId, role, lastHeartbeatAt: now, lastValidActivityAt: now },
    });
    if (state.hasFormalDropout) return { ok: true, ignored: true, reason: 'formal_dropout' };

    if (input.eventType === 'offscreen_started' || input.eventType === 'inactivity_started') {
      const intervalType = input.eventType === 'offscreen_started' ? 'OFFSCREEN' : 'INACTIVITY';
      const existing = await this.prisma.onlineIntegrityInterval.findFirst({
        where: { integrityStateId: state.id, intervalType, endedAt: null },
        orderBy: { startedAt: 'desc' },
      });
      if (existing) return { ok: true, intervalId: existing.id, duplicate: true };
      let interval;
      try {
        interval = await this.prisma.onlineIntegrityInterval.create({
          data: {
            sessionId: session.id,
            participantId: input.participantId,
            integrityStateId: state.id,
            role,
            intervalType,
            segmentIndex: session.currentSegmentIndex,
            taskAssignmentId: typeof payload.taskAssignmentId === 'string' ? payload.taskAssignmentId : null,
            companyId: typeof payload.companyId === 'string' ? payload.companyId : null,
            startedAt: now,
            triggerReason: typeof payload.triggerReason === 'string' ? payload.triggerReason : input.eventType,
            idleCountdownStartedAt: intervalType === 'INACTIVITY' ? this.safeClientTime(payload.idleCountdownStartedAt, now) : null,
            promptShownAt: intervalType === 'INACTIVITY' ? this.safeClientTime(payload.promptShownAt, now) : null,
            confirmationDeadlineAt: intervalType === 'INACTIVITY' ? this.safeClientTime(payload.confirmationDeadlineAt, now) : null,
            invalidStartedAt: intervalType === 'INACTIVITY' ? now : null,
            metadata: { clientTime: clientTime?.toISOString() ?? null, authorizedDialog: Boolean(payload.authorizedDialog) } as Prisma.InputJsonValue,
            openIntervalKey: `${state.id}:${intervalType}`,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const duplicate = await this.prisma.onlineIntegrityInterval.findFirst({
            where: { integrityStateId: state.id, intervalType, endedAt: null },
            orderBy: { startedAt: 'desc' },
          });
          if (duplicate) return { ok: true, intervalId: duplicate.id, duplicate: true };
        }
        throw error;
      }
      const updatedState = await this.prisma.participantIntegrityState.update({
        where: { id: state.id },
        data: {
          currentState: intervalType,
          stateStartedAt: now,
          ...(intervalType === 'INACTIVITY'
            ? { hasInvalidInactivity: true, inactivityIntervalCount: { increment: 1 } }
            : { offscreenIntervalCount: { increment: 1 } }),
        },
      });
      if (intervalType === 'INACTIVITY' && updatedState.inactivityIntervalCount >= 2) {
        await this.markFormalDropout(
          state.id,
          session.id,
          input.participantId,
          role,
          'repeated_invalid_inactivity',
          now,
        );
        return { ok: true, intervalId: interval.id, formalDropout: true };
      }
      await this.refreshIntegrityCurrentState(state.id, now);
      return { ok: true, intervalId: interval.id };
    }

    if (input.eventType === 'offscreen_ended' || input.eventType === 'inactivity_ended' || input.eventType === 'valid_activity') {
      const intervalType = input.eventType === 'offscreen_ended' ? 'OFFSCREEN' : 'INACTIVITY';
      const closed = await this.closeOpenIntegrityInterval(
        state.id,
        intervalType,
        now,
        typeof payload.endReason === 'string' ? payload.endReason : input.eventType,
        input.intervalId,
        config,
      );
      if (input.eventType === 'valid_activity') {
        await this.prisma.participantIntegrityState.update({ where: { id: state.id }, data: { lastValidActivityAt: now } });
      }
      return { ok: true, interval: closed };
    }

    const clipboardTask = input.eventType.startsWith('clipboard_') && typeof payload.taskAssignmentId === 'string'
      ? await this.prisma.taskAssignment.findFirst({
          where: { id: payload.taskAssignmentId, sessionId: session.id },
          select: { id: true, companyId: true },
        })
      : null;
    const safePayload = input.eventType.startsWith('clipboard_')
      ? {
          charCount: Math.max(0, Math.min(100000, Number(payload.charCount) || 0)),
          contentHash: typeof payload.contentHash === 'string' ? payload.contentHash.slice(0, 128) : null,
          classification: ['platform_internal', 'platform_external', 'unknown'].includes(String(payload.classification))
            ? String(payload.classification) : 'unknown',
          afterOffscreen: Boolean(payload.afterOffscreen),
          taskAssignmentId: clipboardTask?.id ?? null,
          companyId: clipboardTask?.companyId ?? null,
        }
      : { clientTime: clientTime?.toISOString() ?? null };
    await this.prisma.experimentEvent.create({
      data: {
        sessionId: session.id,
        participantId: input.participantId,
        role,
        eventType: input.eventType,
        phase: ExperimentPhase.FORMAL,
        segmentIndex: session.currentSegmentIndex,
        taskAssignmentId: clipboardTask?.id ?? null,
        companyId: clipboardTask?.companyId ?? null,
        clientTime,
        payload: safePayload as Prisma.InputJsonValue,
      },
    });
    if (input.eventType === 'idle_prompt_confirmed') {
      await this.prisma.participantIntegrityState.update({ where: { id: state.id }, data: { lastValidActivityAt: now } });
    }
    return { ok: true };
  }

  async submitIntegrityCommitment(sessionCode: string, input: {
    participantId: string;
    accepted: boolean;
    answers: Prisma.InputJsonValue;
  }) {
    const { session, role } = await this.getIntegrityContext(sessionCode, input.participantId);
    const answers = input.answers && typeof input.answers === 'object' && !Array.isArray(input.answers)
      ? input.answers as Record<string, unknown> : {};
    const passed = input.accepted && ['formalOnly', 'offscreenRule', 'dropoutRule', 'privacyRule'].every((key) => answers[key] === true);
    if (!passed) throw new BadRequestException('请勾选承诺并正确回答全部线上实验规则题');
    const now = new Date();
    await this.prisma.participantIntegrityState.upsert({
      where: { sessionId_participantId: { sessionId: session.id, participantId: input.participantId } },
      update: { role, integrityCommitmentAt: now, comprehensionAnswers: answers as Prisma.InputJsonValue, comprehensionPassedAt: now },
      create: { sessionId: session.id, participantId: input.participantId, role, integrityCommitmentAt: now, comprehensionAnswers: answers as Prisma.InputJsonValue, comprehensionPassedAt: now },
    });
    await this.prisma.experimentEvent.create({ data: { sessionId: session.id, participantId: input.participantId, role, eventType: 'integrity_commitment_completed', phase: ExperimentPhase.FORMAL, serverTime: now } });
    return { ok: true, passed: true };
  }

  async formalQuit(sessionCode: string, participantId: string, reason?: string) {
    const { session, role, config } = await this.getIntegrityContext(sessionCode, participantId);
    if (session.runtimePhase !== RuntimePhase.FORMAL_WORK) throw new BadRequestException('只能在正式工作段执行正式退出');
    const state = await this.ensureIntegrityState(session.id, participantId, role, new Date());
    await this.markFormalDropout(state.id, session.id, participantId, role, reason?.trim() || 'participant_confirmed_quit', new Date());
    const states = await this.prisma.participantIntegrityState.findMany({ where: { sessionId: session.id } });
    return { ok: true, outcome: this.integrityOutcome(role, participantId, states), config };
  }

  async recordTimestampEvent(sessionCode: string, input: RecordTimestampEventInput) {
    if (!TIMESTAMP_EVENT_TYPES.has(input.eventType)) {
      throw new BadRequestException(`Unsupported timestamp event type: ${input.eventType}`);
    }
    const session = await this.prisma.session.findUnique({
      where: { code: sessionCode },
      include: {
        pairings: true,
        tasks: { select: { id: true, companyId: true, phase: true } },
      },
    });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);
    const participantInSession = session.pairings.some(
      (pairing) => pairing.participantAId === input.participantId || pairing.participantBId === input.participantId,
    );
    if (!participantInSession) throw new BadRequestException('Participant does not belong to this session');

    const payload =
      input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
        ? { ...(input.payload as Record<string, unknown>) }
        : {};
    const clientEventId = typeof payload.clientEventId === 'string' ? payload.clientEventId : null;
    if (clientEventId) {
      const existing = await this.prisma.experimentEvent.findFirst({
        where: {
          sessionId: session.id,
          participantId: input.participantId,
          eventType: input.eventType,
          payload: { path: ['clientEventId'], equals: clientEventId },
        },
      });
      if (existing) {
        return { ok: true, duplicate: true, eventId: existing.id };
      }
    }

    const task = input.taskAssignmentId
      ? session.tasks.find((item) => item.id === input.taskAssignmentId)
      : null;
    if (input.taskAssignmentId && !task) throw new BadRequestException('Task assignment does not belong to this session');
    if (input.eventType === 'b_handoff_rendered' && (!task || task.phase !== 'FORMAL'
      || session.pairings[0]?.participantBId !== input.participantId || input.role !== 'B'))
      throw new BadRequestException('交接展示事件必须来自本局的B');
    if (input.eventType.startsWith('survey_') && ![2, 4, 6, 99].includes(input.segmentIndex ?? -1))
      throw new BadRequestException('无效问卷阶段');
    const isAMaterialExposureEvent =
      input.eventType === 'b_a_original_material_view_started' ||
      input.eventType === 'b_a_original_material_view_ended';
    if (isAMaterialExposureEvent) {
      const pairing = session.pairings[0];
      if (!task || input.role !== ParticipantRole.B || pairing?.participantBId !== input.participantId) {
        throw new BadRequestException('A 原始材料查看事件必须来自当前 Session 的 B 任务');
      }
      const exposureId = typeof payload.exposureId === 'string' ? payload.exposureId.trim() : '';
      if (!exposureId) throw new BadRequestException('A 原始材料查看事件缺少 exposureId');
    }

    const phase = input.phase
      ? `${input.phase}`.toUpperCase() === 'PRACTICE'
        ? ExperimentPhase.PRACTICE
        : ExperimentPhase.FORMAL
      : task?.phase ?? session.currentPhase ?? null;
    const event = await this.prisma.experimentEvent.create({
      data: {
        sessionId: session.id,
        participantId: input.participantId,
        taskAssignmentId: input.taskAssignmentId ?? null,
        companyId: task?.companyId ?? input.companyId ?? null,
        sideTaskPlanId: input.sideTaskPlanId ?? null,
        role: input.role ?? null,
        eventType: input.eventType,
        phase,
        segmentIndex: input.segmentIndex ?? session.currentSegmentIndex,
        clientTime: input.clientTime ? new Date(input.clientTime) : null,
        payload: Object.keys(payload).length > 0 ? (payload as Prisma.InputJsonValue) : Prisma.JsonNull,
      },
    });

    return { ok: true, eventId: event.id };
  }

  async getSessionProgress(sessionCode: string) {
    const session = await this.prisma.session.findUnique({
      where: { code: sessionCode },
      include: {
        progresses: {
          include: { participant: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);

    return {
      ok: true,
      session: {
        id: session.id,
        code: session.code,
        status: session.status,
      },
      progresses: session.progresses.map((progress) => ({
        id: progress.id,
        stage: progress.stage,
        payload: progress.payload,
        createdAt: progress.createdAt,
        participant: {
          id: progress.participant.id,
          role: progress.participant.role,
          nickname: progress.participant.nickname,
          phone: progress.participant.phone,
        },
      })),
    };
  }

  async getSessionTasks(sessionCode: string) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    const companies = await this.prisma.company.findMany({
      where: { id: { in: session.tasks.map((task) => task.companyId) } },
    });
    const companyMap = new Map(companies.map((company) => [company.id, company]));
    const baselineCompany = companyMap.get('company-p01-baseline')
      ?? (await this.prisma.company.findUnique({ where: { id: 'company-p01-baseline' } }));

    return {
      ok: true,
      tasks: session.tasks.map((task) => ({
        id: task.id,
        phase: task.phase,
        sortOrder: task.sortOrder,
        sequenceIndex: task.sequenceIndex,
        aSubmittedAt: task.aSubmittedAt,
        aUnlockedForBAt: task.aUnlockedForBAt,
        bViewedAInfoAt: task.bViewedAInfoAt,
        bCanSubmitAt: task.bCanSubmitAt,
        bCompletedAt: task.bCompletedAt,
        frozenAt: task.frozenAt,
        company: companyMap.get(task.companyId)
          ? this.serializeCompany(
              companyMap.get(task.companyId)!,
              null,
              this.hasUsableMaterials(companyMap.get(task.companyId)!)
                ? null
                : baselineCompany,
            )
          : null,
        aDraft: task.aDraft,
        bDraft: task.bDraft,
        bFeedbackDraft: task.bFeedbackDraft,
      })),
    };
  }

  async getTaskDraft(sessionCode: string, taskId: string, selector: DraftSelector) {
    const session = await this.prisma.session.findUnique({ where: { code: sessionCode } });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);

    const task = await this.prisma.taskAssignment.findFirst({
      where: { id: taskId, sessionId: session.id },
    });
    if (!task) throw new NotFoundException('Task not found');
    const pairing = await this.prisma.pairing.findFirst({ where: { sessionId: session.id } });
    if (!selector.participantId || ![ParticipantRole.A, ParticipantRole.B].includes(selector.role)
      || (selector.section === 'feedback' && selector.role !== ParticipantRole.B)) throw new BadRequestException('草稿请求无效');
    if (task.phase === ExperimentPhase.PRACTICE) {
      const owner = selector.role === ParticipantRole.A ? pairing?.participantAId : pairing?.participantBId;
      if (!owner || selector.participantId !== owner || selector.section === 'feedback') {
        throw new BadRequestException('测试轮仅可读取自己的任务表，不提供角色交互或反馈');
      }
    } else if (selector.participantId === pairing?.participantBId) {
      if (selector.role === ParticipantRole.A || selector.section === 'feedback') this.assertBAccessReady(session, task, '读取');
      if (selector.role === ParticipantRole.A) {
        if (!task.bViewedAInfoAt) throw new BadRequestException('请先查看 A 的任务结果');
        const data = (task.aDraft ?? {}) as Record<string, unknown>;
        return { ok: true, taskId, shared: true, payload: {
          materialClues: data.materialClues, noteTypes: data.noteTypes,
          handoffMemo: data.handoffMemoChoice === '本次不填写' ? '' : data.handoffMemo,
          handoffMemoChoice: data.handoffMemoChoice,
        } };
      }
    } else if (selector.participantId !== pairing?.participantAId || selector.role !== ParticipantRole.A) {
      throw new BadRequestException('无权读取该任务表');
    }

    return {
      ok: true,
      taskId: task.id,
      payload: this.pickDraftPayload(task, selector),
      revision: readDraftVersions(task.draftVersions)[`${selector.role}:${selector.section ?? 'main'}`]?.revision ?? 0,
    };
  }

  async getTaskSnapshots(sessionCode: string, taskId: string) {
    const session = await this.prisma.session.findUnique({ where: { code: sessionCode } });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);

    const task = await this.prisma.taskAssignment.findFirst({
      where: { id: taskId, sessionId: session.id },
      include: { snapshots: { orderBy: { createdAt: 'desc' } } },
    });
    if (!task) throw new NotFoundException('Task not found');

    return {
      ok: true,
      taskId: task.id,
      snapshots: task.snapshots,
    };
  }

  async restoreLatestSnapshot(sessionCode: string, taskId: string) {
    const session = await this.prisma.session.findUnique({ where: { code: sessionCode } });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);
    const task = await this.prisma.taskAssignment.findFirst({ where: { id: taskId, sessionId: session.id } });
    if (!task) throw new NotFoundException('Task not found');

    const latestSnapshots = (await this.prisma.taskSnapshot.findMany({
      where: {
        sessionId: session.id,
        taskAssignmentId: task.id,
        snapshotType: 'work_segment_freeze',
      },
      orderBy: { createdAt: 'desc' },
      take: 3,
    })) as SnapshotRecord[];
    if (latestSnapshots.length === 0) {
      return { ok: true, restored: false };
    }

    const data: Prisma.TaskAssignmentUpdateInput = {};
    for (const snapshot of latestSnapshots) {
      if (snapshot.section === 'main' && snapshot.role === 'A') data.aDraft = this.toDraftValue(snapshot.payload);
      if (snapshot.section === 'main' && snapshot.role === 'B') data.bDraft = this.toDraftValue(snapshot.payload);
      if (snapshot.section === 'feedback' && snapshot.role === 'B') {
        data.bFeedbackDraft = this.toDraftValue(snapshot.payload);
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${task.id}`}))`;
      const latest = await tx.taskAssignment.findUniqueOrThrow({ where: { id: task.id } });
      if ((session.experimentSnapshot as any)?.meeting13 && task.phase==='FORMAL') {
        const state=await tx.session.findUniqueOrThrow({where:{id:session.id},include:{segmentStates:true,pairings:true}});
        if(latest.frozenAt || state.runtimePhase!=='FORMAL_WORK'||!state.currentSegmentEnds||state.currentSegmentEnds<=new Date()
          || (data.aDraft!==undefined && latest.aSubmittedAt)) throw new BadRequestException('任务不可恢复');
        if(data.bDraft!==undefined||data.bFeedbackDraft!==undefined){
          if(latest.bCompletedAt||latest.bSequenceIndex===null) throw new BadRequestException('任务不可恢复');
          await this.captureReview(tx,latest,state,state.segmentStates,state.pairings[0]?.participantBId);
          if(data.bFeedbackDraft!==undefined) this.assertBAccessReady(state,latest,'恢复反馈');
          if(data.bDraft!==undefined) checkNormal48(data.bDraft,this.isBAccessReady(state,latest));
        }
      }
      const versions = { ...readDraftVersions(latest.draftVersions) };
      for (const snapshot of latestSnapshots) {
        if (!snapshot.role || !snapshot.section) continue;
        const key = `${snapshot.role}:${snapshot.section}`;
        versions[key] = { revision: (versions[key]?.revision ?? 0) + 1 };
      }
      await tx.taskAssignment.update({ where: { id: task.id }, data: { ...data, draftVersions: versions as Prisma.InputJsonValue } });
    });

    const latestFreeze = latestSnapshots[0];
    await this.prisma.taskSnapshot.create({
      data: {
        sessionId: session.id,
        taskAssignmentId: task.id,
        snapshotType: 'restored_from_freeze',
        scope: 'mainline',
        segmentIndex: null,
        role: null,
        section: null,
        restoreSourceSnapshotId: latestFreeze.id,
        takenReason: 'manual_restore_latest',
        label: `恢复自冻结快照 ${latestFreeze.createdAt.toISOString()}`,
        payload: {
          restoredSections: latestSnapshots.map((snapshot) => ({
            id: snapshot.id,
            role: snapshot.role,
            section: snapshot.section,
          })),
        } as Prisma.InputJsonValue,
      } as Prisma.TaskSnapshotUncheckedCreateInput,
    });

    this.emitRuntimeInvalidated(sessionCode);
    return { ok: true, restored: true };
  }

  async saveTaskDraft(
    sessionCode: string,
    taskId: string,
    body: {
      role: ParticipantRole;
      participantId?: string;
      section?: 'main' | 'feedback';
      payload: Prisma.InputJsonValue;
      expectedRevision?: number;
      mutationId?: string;
    },
  ) {
    if (![ParticipantRole.A, ParticipantRole.B].includes(body.role)
      || (body.section !== undefined && body.section !== 'main' && body.section !== 'feedback')
      || (body.role === ParticipantRole.A && body.section === 'feedback')) {
      throw new BadRequestException('草稿角色或区域无效');
    }
    if (body.mutationId !== undefined && (typeof body.mutationId !== 'string' || body.mutationId.length > 512)) throw new BadRequestException('草稿请求标识无效');
    const session = await this.prisma.session.findUnique({ where: { code: sessionCode } });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);
    await this.assertRoleCanContinue(session.id, body.role);

    const task = await this.prisma.taskAssignment.findFirst({ where: { id: taskId, sessionId: session.id } });
    if (!task) throw new NotFoundException('Task not found');

    if (task.phase === ExperimentPhase.PRACTICE && body.section === 'feedback') {
      throw new BadRequestException('测试轮不提供反馈环节');
    }
    const pair = await this.prisma.pairing.findFirst({ where: { sessionId: session.id } });
    if (!body.participantId || body.participantId !== (body.role === 'A' ? pair?.participantAId : pair?.participantBId)) {
      throw new BadRequestException('参与者与任务角色不符');
    }
    if (task.phase === ExperimentPhase.PRACTICE) {
      await this.syncRuntime(sessionCode);
      const latest = await this.prisma.taskAssignment.findUnique({ where: { id: task.id } });
      if (body.role === ParticipantRole.A ? latest?.aSubmittedAt : latest?.bCompletedAt) {
        throw new BadRequestException('你的测试轮已结束，不能继续修改');
      }
    }

    const data: Prisma.TaskAssignmentUpdateInput = {};
    if (body.role === ParticipantRole.A) {
      data.aDraft = body.payload;
    } else if (body.section === 'feedback') {
      data.bFeedbackDraft = body.payload;
    } else {
      data.bDraft = body.payload;
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (task.phase === ExperimentPhase.PRACTICE || body.role === 'B' || (session.experimentSnapshot as any)?.meeting13) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${task.id}`}))`;
      if (task.phase === ExperimentPhase.PRACTICE) {
        const latest = await tx.taskAssignment.findUniqueOrThrow({ where: { id: task.id } });
        const completed = body.role === ParticipantRole.A ? latest.aSubmittedAt : latest.bCompletedAt;
        const pairing = await tx.pairing.findFirst({ where: { sessionId: session.id } });
        const participantId = body.role === ParticipantRole.A ? pairing?.participantAId : pairing?.participantBId;
        if (!participantId) throw new BadRequestException('测试轮角色尚未分配');
        const timer = await tx.taskProgress.findFirst({ where: { sessionId: session.id, participantId, stage: 'practice_timer_started' }, orderBy: { createdAt: 'asc' } });
        const endsAt = timer ? this.practiceTimerEndsAt(timer.payload) : null;
        if (completed || (endsAt && endsAt <= new Date())) throw new BadRequestException('你的测试轮已结束，不能继续修改');
      }
      const latest = await tx.taskAssignment.findUniqueOrThrow({ where: { id: task.id } });
      const version = checkDraftVersion(latest.draftVersions, `${body.role}:${body.section ?? 'main'}`, body.expectedRevision, body.mutationId);
      if (!version.duplicate && task.phase==='FORMAL' && body.role==='A' && (session.experimentSnapshot as any)?.meeting13){
        const state=await tx.session.findUniqueOrThrow({where:{id:session.id}});
        const now=new Date();
        if(state.runtimePhase!=='FORMAL_WORK'||!state.currentSegmentEnds||state.currentSegmentEnds<=now||latest.aSubmittedAt||latest.frozenAt||
          !latest.aDeadlineAt||latest.aDeadlineAt<=now) throw new BadRequestException('当前任务已暂停或结束');
      }
      if (!version.duplicate && task.phase === 'FORMAL' && body.role === 'B') {
        const state = await tx.session.findUniqueOrThrow({ where: { id: session.id }, include: { segmentStates: true } });
        if (latest.bCompletedAt || latest.frozenAt || latest.bSequenceIndex === null || state.runtimePhase !== 'FORMAL_WORK'
          || !state.currentSegmentEnds || state.currentSegmentEnds <= new Date()) throw new BadRequestException('当前任务已暂停或结束');
        await this.captureReview(tx, latest, state, state.segmentStates, pair!.participantBId);
        if (body.section === 'feedback') this.assertBAccessReady(state, latest, '反馈');
      }
      if ((session.experimentSnapshot as any)?.meeting13 && !version.duplicate && data.bDraft !== undefined) {
        checkNormal48(data.bDraft,this.isBAccessReady(await tx.session.findUniqueOrThrow({where:{id:session.id}}),latest));
      }
      if (!version.duplicate) await tx.taskAssignment.update({ where: { id: task.id }, data: { ...data, draftVersions: version.versions as Prisma.InputJsonValue } });
      return { ok: true, revision: version.revision, duplicate: version.duplicate };
    });
    if (result.duplicate) return result;
    await this.recordProgress({
      sessionCode,
      role: body.role,
      stage:
        body.role === ParticipantRole.A
          ? 'a_form_saved'
          : body.section === 'feedback'
            ? 'b_feedback_saved'
            : 'b_workspace_saved',
      payload: { taskId, ...(body.payload as object) },
    });

    this.emitRuntimeInvalidated(sessionCode);
    return result;
  }

  async viewAInfo(sessionCode: string, taskId: string, participantId?: string) {
    return this.viewA(sessionCode, taskId, participantId, 'bViewedAInfoAt');
  }

  async viewAMaterials(sessionCode: string, taskId: string, participantId?: string) {
    return this.viewA(sessionCode, taskId, participantId, 'bViewedAMaterialsAt');
  }

  private async viewA(sessionCode: string, taskId: string, participantId: string | undefined, field: 'bViewedAInfoAt' | 'bViewedAMaterialsAt') {
    const { session } = await this.syncRuntime(sessionCode);
    if (!participantId || session.pairings[0]?.participantBId !== participantId) throw new BadRequestException('仅限当前 B');
    await this.assertRoleCanContinue(session.id, ParticipantRole.B);
    const first = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${taskId}`}))`;
      const task = await tx.taskAssignment.findFirstOrThrow({ where: { id: taskId, sessionId: session.id }, include: { session: true } });
      this.assertBAccessReady(task.session, task, '查看');
      if (task[field]) return false;
      await tx.taskAssignment.update({ where: { id: taskId }, data: { [field]: new Date(),
        ...this.evidence13(task,session,field==='bViewedAInfoAt'?'pre_view_a':'first_materials') } });
      return true;
    });
    if (first) {
      await this.recordProgress({
        sessionCode,
        role: ParticipantRole.B,
        stage: field === 'bViewedAInfoAt' ? 'b_viewed_a_info' : 'b_viewed_a_materials',
        payload: { taskId },
      });
    }
    this.emitRuntimeInvalidated(sessionCode);

    return { ok: true, taskId, first };
  }

  async getQuestionnaire(sessionCode: string, participantId?: string) {
    const synced = await this.syncRuntime(sessionCode);
    const pairing = synced.session.pairings[0];
    const assignedRole = this.resolveParticipantRole(pairing, participantId);
    await this.assertRoleCanContinue(synced.session.id, assignedRole);
    const active = participantId
      ? this.buildActiveQuestionnaire(synced.session, synced.config, assignedRole, participantId)
      : null;
    if (!active) {
      return { ok: true, questionnaire: null };
    }

    const draft = participantId
      ? await this.prisma.questionnaireDraft.findUnique({
          where: {
            sessionId_participantId_phase_segmentIndex: {
              sessionId: synced.session.id,
              participantId,
              phase: ExperimentPhase.FORMAL,
              segmentIndex: active.segmentIndex,
            },
          },
        })
      : null;
    return {
      ok: true,
      questionnaire: active.questionnaire,
      draft: draft ? { status: draft.status, answers: draft.answers, lastSavedAt: draft.lastSavedAt } : null,
    };
  }

  private async lockSurvey(tx: Prisma.TransactionClient, sessionCode: string, participantId: string, index: number) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
    const current = await tx.session.findUniqueOrThrow({
      where: { code: sessionCode }, select: { runtimePhase: true, currentSegmentIndex: true, currentSegmentEnds: true,
        pairings: { select: { participantAId: true, participantBId: true } } },
    });
    if (!participantId || !current.pairings.some(p => p.participantAId === participantId || p.participantBId === participantId))
      throw new BadRequestException('参与者不属于当前场次');
    const valid = [2, 4].includes(index)
      ? current.runtimePhase === RuntimePhase.FORMAL_BREAK && current.currentSegmentIndex === index
        && current.currentSegmentEnds && +current.currentSegmentEnds > Date.now()
      : [6, 99].includes(index) && current.runtimePhase === RuntimePhase.END;
    if (!valid) throw new BadRequestException('问卷阶段已结束，请刷新');
  }

  async saveQuestionnaireDraft(sessionCode: string, participantId: string, answers: Prisma.InputJsonValue, segmentIndex: number) {
    const synced = await this.syncRuntime(sessionCode);
    const pairing = synced.session.pairings[0];
    const assignedRole = this.resolveParticipantRole(pairing, participantId);
    await this.assertRoleCanContinue(synced.session.id, assignedRole);
    const active = this.buildActiveQuestionnaire(synced.session, synced.config, assignedRole, participantId);
    if (!active) throw new BadRequestException('No active questionnaire for current phase');
    if (segmentIndex !== active.segmentIndex) throw new BadRequestException('问卷阶段不匹配，请刷新');
    return this.prisma.$transaction(async tx => {
      await this.lockSurvey(tx, sessionCode, participantId, segmentIndex);
      const existingSubmission = await tx.questionnaireResponse.findFirst({
        where: {
          sessionId: synced.session.id,
          participantId,
          phase: ExperimentPhase.FORMAL,
          segmentIndex: active.segmentIndex,
        },
        select: { id: true },
      });
      if (existingSubmission) return { ok: true, ignored: true, reason: 'already_submitted' };
      const safeAnswers = answers && typeof answers === 'object' && !Array.isArray(answers)
        ? answers
        : {};
      validateRecognition(active.questionnaire.items, safeAnswers as Record<string, unknown>, true);
      const draft = await tx.questionnaireDraft.upsert({
        where: {
          sessionId_participantId_phase_segmentIndex: {
            sessionId: synced.session.id,
            participantId,
            phase: ExperimentPhase.FORMAL,
            segmentIndex: active.segmentIndex,
          },
        },
        update: {
          questionnaireKind: active.kind,
          templateId: synced.config.activeQuestionnaireTemplate?.id,
          answers: safeAnswers,
          status: 'DRAFT',
          submittedAt: null,
        },
        create: {
          sessionId: synced.session.id,
          participantId,
          phase: ExperimentPhase.FORMAL,
          segmentIndex: active.segmentIndex,
          questionnaireKind: active.kind,
          templateId: synced.config.activeQuestionnaireTemplate?.id,
          answers: safeAnswers,
        },
      });
      return { ok: true, status: draft.status, lastSavedAt: draft.lastSavedAt };
    });
  }

  async submitQuestionnaire(sessionCode: string, participantId: string, answers: Prisma.InputJsonValue, segmentIndex: number) {
    const synced = await this.syncRuntime(sessionCode);
    const participant = await this.prisma.participant.findUnique({ where: { id: participantId } });
    if (!participant) throw new NotFoundException('Participant not found');
    const pairing = synced.session.pairings[0];
    const assignedRole = this.resolveParticipantRole(pairing, participantId);
    await this.assertRoleCanContinue(synced.session.id, assignedRole);
    const active = this.buildActiveQuestionnaire(synced.session, synced.config, assignedRole, participantId);
    if (!active) throw new BadRequestException('No active questionnaire for current phase');
    if (segmentIndex !== active.segmentIndex) throw new BadRequestException('问卷阶段不匹配，请刷新');

    const answerObject = answers && typeof answers === 'object' && !Array.isArray(answers)
      ? answers as Record<string, unknown>
      : {};
    const submittedSections = active.questionnaire.sections.map((section: any) => ({
      ...section,
      items: section.items.filter((item: any) => this.questionnaireItemVisible(item, answerObject)),
    })).filter((section: any) => section.items.length > 0);
    const submittedItems = submittedSections.flatMap((section: any) => section.items);
    validateNumericAnswers(submittedItems, answerObject);
    validateRecognition(submittedItems, answerObject);
    const submittedCodes = new Set(submittedItems.map((item: any) => item.code));
    const submittedAnswers = Object.fromEntries(Object.entries(answerObject).filter(([key]) => {
      const baseCode = key.endsWith('__followup') ? key.slice(0, -'__followup'.length) : key;
      return submittedCodes.has(baseCode);
    }));
    const payload = {
      kind: active.kind,
      templateVersion: active.questionnaire.templateVersion,
      title: active.questionnaire.title,
      experimentMode: synced.session.experimentMode,
      role: assignedRole,
      segmentIndex: active.segmentIndex,
      workSegment: active.questionnaire.workSegment ?? null,
      submittedAt: new Date().toISOString(),
      displayedItemCodes: submittedItems.map((item: any) => item.code),
      displayContext: active.questionnaire.displayContext,
      items: submittedItems,
      answers: submittedAnswers,
    };

    const saved = await this.prisma.$transaction(async tx => {
      await this.lockSurvey(tx, sessionCode, participantId, segmentIndex);
      const existing = await tx.questionnaireResponse.findFirst({
        where: { sessionId: synced.session.id, participantId, phase: ExperimentPhase.FORMAL, segmentIndex },
      });
      if (existing) return false;
      await tx.questionnaireResponse.create({
        data: {
          sessionId: synced.session.id,
          participantId,
          templateId: synced.config.activeQuestionnaireTemplate?.id,
          phase: ExperimentPhase.FORMAL,
          segmentIndex: active.segmentIndex,
          answers: payload as Prisma.InputJsonValue,
        },
      });
      await tx.questionnaireDraft.upsert({
        where: {
          sessionId_participantId_phase_segmentIndex: {
            sessionId: synced.session.id,
            participantId,
            phase: ExperimentPhase.FORMAL,
            segmentIndex: active.segmentIndex,
          },
        },
        update: {
          questionnaireKind: active.kind,
          templateId: synced.config.activeQuestionnaireTemplate?.id,
          answers: submittedAnswers as Prisma.InputJsonValue,
          status: 'SUBMITTED',
          submittedAt: new Date(),
        },
        create: {
          sessionId: synced.session.id,
          participantId,
          phase: ExperimentPhase.FORMAL,
          segmentIndex: active.segmentIndex,
          questionnaireKind: active.kind,
          templateId: synced.config.activeQuestionnaireTemplate?.id,
          answers: submittedAnswers as Prisma.InputJsonValue,
          status: 'SUBMITTED',
          submittedAt: new Date(),
        },
      });
      if (active.kind === 'post_survey') {
        const selfReport = Object.fromEntries(
          Object.entries(submittedAnswers).filter(([key]) => key.startsWith('POST-INT-') || key.startsWith('POST-ONLINE-')),
        );
        await tx.participantIntegrityState.updateMany({
          where: { sessionId: synced.session.id, participantId },
          data: { finalSelfReport: selfReport as Prisma.InputJsonValue },
        });
      }

      await tx.taskProgress.create({
        data: {
          sessionId: synced.session.id,
          participantId,
          stage: `${active.kind}_submitted`,
          payload: payload as Prisma.InputJsonValue,
        },
      });
      await tx.experimentEvent.create({ data: {
        sessionId: synced.session.id, participantId, role: assignedRole,
        eventType: `${active.kind}_submitted`, phase: ExperimentPhase.FORMAL,
        segmentIndex, payload: payload as Prisma.InputJsonValue,
      } });
      return true;
    });
    if (!saved) return { ok: true, duplicate: true };

    this.emitSessionEvent(sessionCode, {
      type: `${active.kind}_submitted`,
      data: { participantId, payload },
    });
    this.emitRuntimeInvalidated(sessionCode);

    return { ok: true };
  }

  async answerSideTask(
    sessionCode: string,
    planId: string,
    participantId: string,
    answer: string,
    timing?: unknown,
  ) {
    const synced = await this.syncRuntime(sessionCode);
    const pairing = synced.session.pairings[0];
    if (!participantId || ![pairing?.participantAId, pairing?.participantBId].includes(participantId))
      throw new BadRequestException('参与者不属于当前实验');
    const plan = await this.prisma.sideTaskPlan.findUnique({
      where: { id: planId },
      include: { item: { select: { optionA: true, optionB: true } } },
    });
    if (!plan || plan.sessionId !== synced.session.id) {
      throw new NotFoundException('任务2题目不存在');
    }

    // Check if already answered by this participant (idempotent per participant).
    const readAnswer = () => this.prisma.sideTaskExposureLog.findFirst({
      where: { sideTaskPlanId: planId, participantId, eventType: 'side_task_answered' },
      orderBy: { eventAt: 'asc' }, select: { payload: true },
    });
    const replay = (row: { payload: Prisma.JsonValue }) =>
      ({ ok: true, duplicate: true, answer: (row.payload as Prisma.JsonObject)?.answer });
    const existing = await readAnswer();
    if (existing) return replay(existing);
    const role = this.resolveParticipantRole(pairing, participantId);
    await this.assertRoleCanContinue(synced.session.id, role);
    const now = new Date();
    if (synced.session.runtimePhase !== RuntimePhase.FORMAL_WORK ||
        !synced.session.currentSegmentEnds || synced.session.currentSegmentEnds <= now ||
        plan.segmentIndex !== synced.session.currentSegmentIndex || plan.isArchivedAtSegmentEnd ||
        !plan.scheduledAt || plan.scheduledAt > now || ![plan.item.optionA, plan.item.optionB].includes(answer))
      throw new BadRequestException('题目不在可作答范围或选项无效');
    const data = { sessionId: synced.session.id, participantId, sideTaskPlanId: planId,
      eventType: 'side_task_answered', payload: { answer, ...answerTiming(timing) } as Prisma.InputJsonValue };
    try {
      await this.prisma.$transaction([
        this.prisma.sideTaskExposureLog.create({ data: { ...data, eventAt: now,
          deduplicationKey: `side-task-answer:${participantId}:${planId}` } }),
        this.prisma.experimentEvent.create({ data: { ...data, role, serverTime: now,
          phase: ExperimentPhase.FORMAL, segmentIndex: plan.segmentIndex } }),
      ]);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const saved = await readAnswer();
        if (saved) return replay(saved);
      }
      throw error;
    }

    this.emitRuntimeInvalidated(sessionCode);
    return { ok: true, answer };
  }

  async recordSideTaskExposure(
    sessionCode: string,
    planId: string,
    participantId: string,
    eventType: string,
    payload?: Record<string, unknown>,
  ) {
    if (!['side_task_released', 'side_task_notified', 'side_task_opened', 'side_task_view_ended'].includes(eventType))
      throw new BadRequestException('无效的任务2展示事件');
    const synced = await this.syncRuntime(sessionCode);
    const pairing = synced.session.pairings[0];
    if (!participantId || ![pairing?.participantAId, pairing?.participantBId].includes(participantId))
      throw new BadRequestException('参与者不属于当前实验');
    const plan = await this.prisma.sideTaskPlan.findUnique({
      where: { id: planId },
      select: { id: true, sessionId: true, releasedAt: true },
    });
    if (!plan || plan.sessionId !== synced.session.id) {
      throw new NotFoundException('任务2题目不存在');
    }

    const now = new Date();

    // For side_task_released: update plan.releasedAt (idempotent)
    if (eventType === 'side_task_released' && !plan.releasedAt) {
      await this.prisma.sideTaskPlan.updateMany({
        where: { id: planId, releasedAt: null },
        data: { releasedAt: now },
      });
    }

    const deduplicationKey = eventType === 'side_task_released'
      ? `side-task-release:${participantId}:${planId}`
      : null;
    try {
      await this.prisma.sideTaskExposureLog.create({
        data: {
          sessionId: synced.session.id,
          participantId,
          sideTaskPlanId: planId,
          eventType,
          eventAt: now,
          payload: (payload ?? null) as Prisma.InputJsonValue,
          deduplicationKey,
        },
      });
    } catch (error) {
      if (
        deduplicationKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { ok: true, duplicate: true };
      }
      throw error;
    }

    if (eventType === 'side_task_released') {
      this.emitRuntimeInvalidated(sessionCode);
    }

    return { ok: true };
  }

  async aSubmitTask(sessionCode: string, taskId: string) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    await this.assertRoleCanContinue(session.id, ParticipantRole.A);
    const task = session.tasks.find((item) => item.id === taskId);
    if (!task) throw new NotFoundException('Task not found');
    if (task.phase === ExperimentPhase.PRACTICE) throw new BadRequestException('测试轮到点自动提交，不支持手动提交');
    if (task.aSubmittedAt) return { ok: true, taskId, duplicate: true };

    const now = new Date();
    if (task.aDeadlineAt && now < task.aDeadlineAt) {
      throw new BadRequestException('5 分钟窗口尚未结束，请继续完成任务表');
    }
    await this.prisma.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${taskId}`}))`;
      const latest=await tx.taskAssignment.findUniqueOrThrow({where:{id:taskId},include:{session:true}});
      if(latest.aSubmittedAt) return;
      if(latest.session.runtimePhase!=='FORMAL_WORK'||latest.frozenAt||!latest.aDeadlineAt||latest.aDeadlineAt>now)
        throw new BadRequestException('任务尚未到提交时点');
      await tx.taskAssignment.update({
      where: { id: taskId },
      data: {
        aSubmittedAt: now,
        aUnlockedForBAt: now,
        bCanSubmitAt: this.gateAt(latest,now),
        ...(latest.bReviewCompletedAt?this.evidence13(latest,session,'pre_unlock'):{}),
        bPostAAiLevel: task.bPostAAiLevel ?? this.getTaskAiLevel(synced.config, session.currentSegmentIndex, session),
        crossUpgradeBoundaryFlag: this.hasCrossUpgradeBoundary({
          ...task,
          bPostAAiLevel: task.bPostAAiLevel ?? this.getTaskAiLevel(synced.config, session.currentSegmentIndex, session),
        }),
        aRemainingSeconds: this.computeRemainingSeconds(task.aDeadlineAt),
      },
      });
    });

    await this.recordProgress({
      sessionCode,
      role: ParticipantRole.A,
      stage: 'a_task_submitted',
      payload: { taskId, sortOrder: task.sortOrder },
    });
    this.emitRuntimeInvalidated(sessionCode);

    return { ok: true, taskId };
  }

  async bCompleteTask(sessionCode: string, taskId: string, participantId?: string) {
    const synced = await this.syncRuntime(sessionCode);
    const session = synced.session;
    await this.assertRoleCanContinue(session.id, ParticipantRole.B);
    const task = session.tasks.find((item) => item.id === taskId);
    if (!task) throw new NotFoundException('Task not found');
    if (task.phase === ExperimentPhase.PRACTICE) throw new BadRequestException('测试轮到点自动提交，不提供反馈环节');
    if (!participantId || session.pairings[0]?.participantBId !== participantId) throw new BadRequestException('仅限当前 B');
    if (!task.aUnlockedForBAt) throw new BadRequestException('A 信息尚未解锁');
    if (task.bCompletedAt) return { ok: true, taskId, duplicate: true };
    this.assertBAccessReady(session, task, '提交');

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${taskId}`}))`;
      const latest = await tx.taskAssignment.findUniqueOrThrow({ where: { id: taskId }, include: { session: true } });
      if (latest.bCompletedAt) return { ok: true, taskId, duplicate: true };
      this.assertBAccessReady(latest.session, latest, '提交');
      if((latest.session.experimentSnapshot as any)?.meeting13 && latest.bDraft!=null) checkNormal48(latest.bDraft,true);
      await tx.taskAssignment.update({
        where: { id: taskId },
        data: { bCompletedAt: new Date(), ...this.evidence13(latest,latest.session,'final') },
      });

      // FORMAL 阶段：B 完成后从池中分配下一个公司
      if (task.phase === ExperimentPhase.FORMAL) {
        const allTasks = await tx.taskAssignment.findMany({
          where: { sessionId: session.id, phase: ExperimentPhase.FORMAL },
          orderBy: { sortOrder: 'asc' },
        });
        await this.assignNextTaskForB(
          tx,
          session.id,
          allTasks,
          this.getTaskAiLevel(synced.config, session.currentSegmentIndex, session),
        );
      }

      const participantB = session.pairings[0]?.participantB;
      if (participantB) {
        const eventType = 'b_task_completed';
        await tx.taskProgress.create({
          data: {
            sessionId: session.id,
            participantId: participantB.id,
            stage: eventType,
            payload: { taskId, sortOrder: task.sortOrder },
          },
        });
        await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
          data: {
            sessionId: session.id,
            participantId: participantB.id,
            taskAssignmentId: taskId,
            companyId: task.companyId,
            role: ParticipantRole.B,
            eventType,
            phase: task.phase,
            segmentIndex: session.currentSegmentIndex,
            payload: { taskId, sortOrder: task.sortOrder } as Prisma.InputJsonValue,
          },
        });
      }

      const remaining = task.phase === ExperimentPhase.FORMAL
        ? await tx.taskAssignment.count({
            where: { sessionId: session.id, phase: ExperimentPhase.FORMAL, bCompletedAt: null },
          })
        : 1;
      const allDone = task.phase === ExperimentPhase.FORMAL && remaining === 0;

      if (allDone) {
        await tx.session.update({
          where: { id: session.id },
          data: { status: SessionStatus.COMPLETED, runtimePhase: RuntimePhase.END },
        });
      }

      return { ok: true, taskId, allDone };
    });

    if ('duplicate' in result) return result;
    this.emitSessionEvent(sessionCode, {
      type: 'b_task_completed',
      data: { taskId, sortOrder: task.sortOrder },
    });
    this.emitRuntimeInvalidated(sessionCode);

    return result;
  }

  private async markBarrierReady(sessionCode: string, participantId: string, target: BarrierTarget) {
    await this.syncRuntime(sessionCode);
    const config = await this.ensureConfig();
    const stage = target === 'practice' ? 'practice_ready' : 'formal_ready';
    const waitingPhase = target === 'practice' ? RuntimePhase.PRACTICE_READY : RuntimePhase.FORMAL_READY;
    const activePhases: RuntimePhase[] =
      target === 'practice'
        ? [RuntimePhase.PRACTICE_QUIZ, RuntimePhase.PRACTICE]
        : [RuntimePhase.PRE_SEGMENT_INSTRUCTION, RuntimePhase.FORMAL_WORK, RuntimePhase.FORMAL_BREAK, RuntimePhase.END];

    const result = await this.prisma.$transaction(async (tx) => {
      // 两名参与者常会在同一秒点击“已准备”。串行化同一 session 的屏障事务，
      // 避免两个事务都只看到自己的 ready 记录，最后把阶段错误地留在 waiting。
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-barrier:${sessionCode}`}))`;
      const presence = await lockPresence(tx, sessionCode);
      const session = await tx.session.findUnique({
        where: { code: sessionCode },
        include: {
          pairings: { include: { participantA: true, participantB: true } },
        },
      });
      if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);

      const pairing = session.pairings[0];
      if (!pairing) throw new BadRequestException('Session pairing record is missing');
      if (participantId !== pairing.participantAId && participantId !== pairing.participantBId) {
        throw new BadRequestException('Participant does not belong to this session');
      }

      if (activePhases.includes(session.runtimePhase)) {
        return { ok: true, started: true, waiting: false };
      }

      const expectedPhase: RuntimePhase[] =
        target === 'practice'
          ? [RuntimePhase.INSTRUCTION, RuntimePhase.PRACTICE_READY]
          : [RuntimePhase.PRACTICE, RuntimePhase.FORMAL_READY];
      if (!expectedPhase.includes(session.runtimePhase)) {
        throw new BadRequestException('Current session phase does not support this readiness action');
      }

      if (target === 'formal') {
        const passedQuiz = await tx.questionnaireResponse.findFirst({
          where: {
            sessionId: session.id,
            participantId,
            phase: ExperimentPhase.PRACTICE,
            segmentIndex: 0,
          },
          orderBy: { submittedAt: 'desc' },
        });
        if (!passedQuiz || !Boolean((passedQuiz.answers as Record<string, unknown> | null)?.passed)) {
          throw new BadRequestException('尚未通过测试题');
        }

        const tutorialCompleted = await tx.taskProgress.findFirst({
          where: {
            sessionId: session.id,
            participantId,
            stage: 'practice_tutorial_completed',
          },
        });
        if (!tutorialCompleted) {
          throw new BadRequestException('尚未完成测试轮教学引导');
        }

        {
          const integrityCommitment = await tx.participantIntegrityState.findUnique({
            where: { sessionId_participantId: { sessionId: session.id, participantId } },
          });
          if (!integrityCommitment?.comprehensionPassedAt) {
            throw new BadRequestException('尚未完成线上实验规则承诺与理解题');
          }
        }

        const practiceTask = await tx.taskAssignment.findFirst({
          where: { sessionId: session.id, phase: ExperimentPhase.PRACTICE },
        });
        if (!practiceTask) {
          throw new BadRequestException('测试轮任务不存在');
        }

        const isParticipantA = participantId === pairing.participantAId;
        if (isParticipantA) {
          if (!practiceTask.aSubmittedAt) {
            throw new BadRequestException('角色A测试轮尚未结束');
          }
        } else if (!practiceTask.bCompletedAt) {
          throw new BadRequestException('角色B测试轮尚未结束');
        }
      }

      const existing = await tx.taskProgress.findFirst({
        where: { sessionId: session.id, participantId, stage },
      });
      if (!existing) {
        await tx.taskProgress.create({
          data: {
            sessionId: session.id,
            participantId,
            stage,
            payload: { target } satisfies Prisma.InputJsonValue,
          },
        });
        await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
          data: {
            sessionId: session.id,
            participantId,
            role: participantId === pairing.participantAId ? ParticipantRole.A : ParticipantRole.B,
            eventType: stage,
            phase: target === 'practice' ? ExperimentPhase.PRACTICE : ExperimentPhase.FORMAL,
            segmentIndex: session.currentSegmentIndex,
            payload: { target } as Prisma.InputJsonValue,
          },
        });
      }

      const readyIds = new Set(
        (
          await tx.taskProgress.findMany({
            where: { sessionId: session.id, stage },
            select: { participantId: true },
          })
        ).map((item) => item.participantId),
      );
      const aReady = Boolean(pairing.participantAId && readyIds.has(pairing.participantAId));
      const bReady = Boolean(pairing.participantBId && readyIds.has(pairing.participantBId));
      const bothReady = aReady && bReady;
      const now = new Date();

      if (!bothReady) {
        if (!(target === 'formal' && session.runtimePhase === RuntimePhase.PRACTICE)) {
          await tx.session.update({
            where: { id: session.id },
            data: {
              runtimePhase: waitingPhase,
              currentSegmentStarts: null,
              currentSegmentEnds: null,
            },
          });
        }
        return { ok: true, started: false, waiting: true };
      }

      if (target === 'practice') {
        await tx.session.update({
          where: { id: session.id },
          data: {
            runtimePhase: RuntimePhase.PRACTICE_QUIZ,
            currentSegmentStarts: null,
            currentSegmentEnds: null,
          },
        });
      } else {
        requirePartner(presence, participantId === pairing.participantAId ? 'A' : 'B', +now);
        await this.startPreSegmentInstructionTx(tx, session.id, 1, now, true);
      }

      return { ok: true, started: true, waiting: false };
    });

    return result;
  }

  private async syncRuntime(sessionCode: string) {
    const config = await this.ensureConfig();

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
      const session = await tx.session.findUnique({
        where: { code: sessionCode },
        include: {
          presence: { select: { held: true } },
          pairings: { include: { participantA: true, participantB: true } },
          tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] },
          segmentStates: true,
          questionnaireAnswers: true,
        },
      });

      if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);
      if (session.presence?.held || session.runtimePhase === RuntimePhase.END || session.status === SessionStatus.COMPLETED || session.status === SessionStatus.TERMINATED) return;

      const now = new Date();

      if (session.runtimePhase === RuntimePhase.PRACTICE) {
        const advanced = await this.syncPracticeParticipantTimers(tx, session, config, now);
        if (advanced) return;
        // Only personal clocks control practice; no shared deadline or formal A-window path.
        return;
      }

      if (session.runtimePhase === RuntimePhase.FORMAL_WORK) {
        const current = session.tasks.find(t => t.phase === 'FORMAL' && t.bSequenceIndex !== null && !t.bCompletedAt);
        if (current && !current.bReviewCompletedAt && session.currentSegmentEnds && session.currentSegmentEnds > now && !current.bAssignedAt) {
          // Only a genuinely resumed old company may use its audit timestamp. Never guess from A.
          const audit = await tx.randomizationAudit.findUnique({ where: { sessionId: session.id } });
          const log = Array.isArray(audit?.bAssignmentLog) ? audit.bAssignmentLog : [];
          const row = log.map(v => v as Record<string, unknown>).find(v => v?.taskAssignmentId === current.id || v?.chosenTaskAssignmentId === current.id);
          const start = typeof row?.assignedAt === 'string' ? new Date(row.assignedAt) : null;
          if (start && Number.isFinite(+start)) {
            await tx.taskAssignment.update({ where: { id: current.id }, data: { bAssignedAt: start } });
          }
        }
        if (current && !current.bReviewCompletedAt) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${current.id}`}))`;
          const latest = await tx.taskAssignment.findUniqueOrThrow({ where: { id: current.id } });
          await this.captureReview(tx, latest, session, session.segmentStates, session.pairings[0]?.participantBId);
          Object.assign(current,latest);
        }
      }

      if (session.runtimePhase === RuntimePhase.FORMAL_WORK && session.currentSegmentEnds && session.currentSegmentEnds <= now) {
        const currentATask = session.tasks.find((task) => !task.aSubmittedAt);
        if (currentATask?.aDeadlineAt && currentATask.aDeadlineAt <= now) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${currentATask.id}`}))`;
          const lockedTask=await tx.taskAssignment.findUniqueOrThrow({where:{id:currentATask.id}});
          const snapshotAt = currentATask.aDeadlineAt;
          await tx.taskAssignment.update({
            where: { id: currentATask.id },
            data: {
              aSubmittedAt: snapshotAt,
              aUnlockedForBAt: snapshotAt,
              bCanSubmitAt: this.gateAt(currentATask, snapshotAt),
              ...(lockedTask.bReviewCompletedAt ? this.evidence13(lockedTask,session,'pre_unlock') : {}),
              bPostAAiLevel: this.getTaskAiLevel(config, session.currentSegmentIndex, session),
              crossUpgradeBoundaryFlag: this.hasCrossUpgradeBoundary(currentATask),
              aRemainingSeconds: 0,
            },
          });
          const participantAId = session.pairings[0]?.participantAId;
          if (participantAId) {
            await tx.taskProgress.create({
              data: {
                sessionId: session.id,
                participantId: participantAId,
                stage: 'a_task_auto_submitted',
                payload: { taskId: currentATask.id, sortOrder: currentATask.sortOrder, reason: 'deadline_before_segment_end' },
              },
            });
          }
        } else if (currentATask && currentATask.aStartedAt && !currentATask.aSubmittedAt) {
          const resumedAt = currentATask.resumedAt ?? currentATask.aStartedAt;
          const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - resumedAt.getTime()) / 1000));
          const remaining = Math.max(0, (currentATask.aRemainingSeconds ?? 300) - elapsedSeconds);
          await tx.taskAssignment.update({
            where: { id: currentATask.id },
            data: {
              frozenAt: now,
              aDeadlineAt: null,
              aRemainingSeconds: remaining,
            },
          });
        }
        await this.advanceAfterWork(tx, session, config, now);
        return;
      }

      if (session.runtimePhase === RuntimePhase.FORMAL_BREAK && session.currentSegmentEnds && session.currentSegmentEnds <= now) {
        await this.advanceAfterBreak(tx, session, config, now);
        return;
      }

      if (session.runtimePhase === RuntimePhase.FORMAL_WORK) {
        const currentATask = session.tasks.find((task) => !task.aSubmittedAt);
        if (currentATask) {
          if (!currentATask.aStartedAt || currentATask.frozenAt) {
            await this.activateCurrentATask(
              tx,
              currentATask,
              session.currentSegmentEnds,
              now,
              this.getTaskAiLevel(config, session.currentSegmentIndex, session),
            );
          }
        }
      }

      // 池分配：确保 B 在 FORMAL_WORK 阶段有分配的公司
      if (session.runtimePhase === RuntimePhase.FORMAL_WORK) {
        const bHasCurrent = session.tasks.some(
          (t) => t.bSequenceIndex !== null && !t.bCompletedAt,
        );
        if (!bHasCurrent) {
          const formalTasks = session.tasks.filter((t) => t.phase === ExperimentPhase.FORMAL);
          await this.assignNextTaskForB(
            tx,
            session.id,
            formalTasks,
            this.getTaskAiLevel(config, session.currentSegmentIndex, session),
          );
        }
      }
    });

    const session = await this.prisma.session.findUnique({
      where: { code: sessionCode },
      include: {
        pairings: { include: { participantA: true, participantB: true } },
        tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] },
        questionnaireAnswers: true,
        aiMessages: {
          select: {
            participantId: true,
            contextType: true,
            phase: true,
            segmentIndex: true,
            messageRole: true,
            attachments: true,
          },
        },
      },
    });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);

    await this.autoUnlockATask(sessionCode, session, config);

    const refetched = await this.prisma.session.findUnique({
      where: { code: sessionCode },
      include: {
        segmentStates: true,
        pairings: { include: { participantA: true, participantB: true } },
        tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] },
        questionnaireAnswers: true,
        aiMessages: {
          select: {
            participantId: true,
            contextType: true,
            phase: true,
            segmentIndex: true,
            messageRole: true,
            attachments: true,
          },
        },
      },
    });
    if (!refetched) throw new NotFoundException(`Session ${sessionCode} not found`);

    return {
      session: refetched,
      config,
    } as {
      session: RuntimeSession;
      config: RuntimeConfig;
    };
  }

  private async autoUnlockATask(sessionCode: string, session: RuntimeSession, config: ExperimentConfig) {
    const isFormal = session.runtimePhase === RuntimePhase.FORMAL_WORK;
    if (!isFormal) return;

    const currentATask = session.tasks.find((task) => task.phase === ExperimentPhase.FORMAL && !task.aSubmittedAt);
    if (!currentATask?.aDeadlineAt || currentATask.aUnlockedForBAt) return;
    if (currentATask.aDeadlineAt > new Date()) return;

    const pairing = session.pairings[0];
    const snapshotAt = currentATask.aDeadlineAt;

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${sessionCode}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`draft:${currentATask.id}`}))`;
      const latest = await tx.taskAssignment.findUniqueOrThrow({ where: { id: currentATask.id } });
      if (latest.aSubmittedAt || !latest.aDeadlineAt || +latest.aDeadlineAt !== +snapshotAt) return;
      await tx.taskAssignment.update({
        where: { id: currentATask.id },
        data: {
          aSubmittedAt: snapshotAt,
          aUnlockedForBAt: snapshotAt,
          bCanSubmitAt: this.gateAt(latest, snapshotAt),
          ...(latest.bReviewCompletedAt ? this.evidence13(latest,session,'pre_unlock') : {}),
          bPostAAiLevel: this.getTaskAiLevel(config, session.currentSegmentIndex, session),
          crossUpgradeBoundaryFlag: this.hasCrossUpgradeBoundary(currentATask),
          aRemainingSeconds: 0,
        },
      });

      if (pairing?.participantAId) {
        await tx.taskProgress.create({
          data: {
            sessionId: session.id,
            participantId: pairing.participantAId,
            stage: 'a_task_auto_submitted',
            payload: { taskId: currentATask.id, sortOrder: currentATask.sortOrder },
          },
        });
      }

    });

    this.emitSessionEvent(sessionCode, {
      type: 'a_task_auto_submitted',
      data: { taskId: currentATask.id, sortOrder: currentATask.sortOrder },
    });
    this.emitRuntimeInvalidated(sessionCode);
  }

  private async syncPracticeParticipantTimers(
    tx: Prisma.TransactionClient,
    session: RuntimeSession,
    config: ExperimentConfig,
    now: Date,
  ) {
    const pairing = session.pairings[0];
    const practiceTask = session.tasks.find((task) => task.phase === ExperimentPhase.PRACTICE);
    if (!pairing || !practiceTask) return false;

    const timerRows = await tx.taskProgress.findMany({
      where: { sessionId: session.id, stage: 'practice_timer_started' },
      orderBy: { createdAt: 'asc' },
    });
    const timerByParticipant = new Map<string, Date>();
    for (const row of timerRows) {
      const endsAt = this.practiceTimerEndsAt(row.payload);
      if (endsAt && !timerByParticipant.has(row.participantId)) {
        timerByParticipant.set(row.participantId, endsAt);
      }
    }

    let aSubmitted = Boolean(practiceTask.aSubmittedAt);
    let bCompleted = Boolean(practiceTask.bCompletedAt);

    const aEndsAt = pairing.participantAId ? timerByParticipant.get(pairing.participantAId) : null;
    if (!aSubmitted && aEndsAt && aEndsAt <= now) {
      const submitted = await tx.taskAssignment.updateMany({
        where: { id: practiceTask.id, aSubmittedAt: null },
        data: {
          aSubmittedAt: aEndsAt,
          aDeadlineAt: aEndsAt,
          aRemainingSeconds: 0,
          aAiLevelAtWindow: this.getTaskAiLevel(config, 0, session),
        },
      });
      if (submitted.count === 1 && pairing.participantAId) {
        await tx.taskProgress.create({
          data: {
            sessionId: session.id,
            participantId: pairing.participantAId,
            stage: 'practice_a_task_auto_submitted',
            payload: { taskId: practiceTask.id, sortOrder: practiceTask.sortOrder, reason: 'participant_practice_timer_timeout' },
          },
        });
        await tx.experimentEvent.create({ data: {
          sessionId: session.id, participantId: pairing.participantAId, role: ParticipantRole.A,
          taskAssignmentId: practiceTask.id, companyId: practiceTask.companyId,
          phase: ExperimentPhase.PRACTICE, segmentIndex: 0, eventType: 'practice_a_task_auto_submitted',
          serverTime: aEndsAt, payload: { reason: 'participant_practice_timer_timeout' },
        } });
      }
      aSubmitted = true;
    }

    const bEndsAt = pairing.participantBId ? timerByParticipant.get(pairing.participantBId) : null;
    if (!bCompleted && bEndsAt && bEndsAt <= now) {
      const completed = await tx.taskAssignment.updateMany({
        where: { id: practiceTask.id, bCompletedAt: null },
        data: { bCompletedAt: bEndsAt },
      });
      if (completed.count === 1 && pairing.participantBId) {
        await tx.taskProgress.create({
          data: {
            sessionId: session.id,
            participantId: pairing.participantBId,
            stage: 'practice_b_task_auto_completed',
            payload: { taskId: practiceTask.id, sortOrder: practiceTask.sortOrder, reason: 'participant_practice_timer_timeout' },
          },
        });
        await tx.experimentEvent.create({ data: {
          sessionId: session.id, participantId: pairing.participantBId, role: ParticipantRole.B,
          taskAssignmentId: practiceTask.id, companyId: practiceTask.companyId,
          phase: ExperimentPhase.PRACTICE, segmentIndex: 0, eventType: 'practice_b_task_auto_completed',
          serverTime: bEndsAt, payload: { reason: 'participant_practice_timer_timeout' },
        } });
      }
      bCompleted = true;
    }

    if (aSubmitted && bCompleted) {
      await this.advanceAfterPractice(tx, session, now);
      return true;
    }

    return false;
  }

  private async advanceAfterPractice(
    tx: Prisma.TransactionClient,
    session: RuntimeSession,
    now: Date,
  ) {
    const claimed = await tx.session.updateMany({
      where: { id: session.id, runtimePhase: RuntimePhase.PRACTICE },
      data: {
        runtimePhase: RuntimePhase.FORMAL_READY,
        currentPhase: ExperimentPhase.FORMAL,
        currentSegmentIndex: 1,
        currentSegmentType: SegmentType.WORK,
        currentSegmentStarts: null,
        currentSegmentEnds: null,
        practiceCompletedAt: now,
      },
    });
    if (claimed.count === 0) return;

    const practiceTask = await tx.taskAssignment.findFirst({
      where: { sessionId: session.id, phase: ExperimentPhase.PRACTICE },
    });
    if (practiceTask && !practiceTask.aSubmittedAt) {
      await tx.taskAssignment.update({
        where: { id: practiceTask.id },
        data: {
          aSubmittedAt: now,
          aUnlockedForBAt: now,
          bCanSubmitAt: now,
          aDeadlineAt: null,
          aRemainingSeconds: 0,
        },
      });
    }
    if (practiceTask && !practiceTask.bCompletedAt) {
      await tx.taskAssignment.update({
        where: { id: practiceTask.id },
        data: { bCompletedAt: now },
      });
    }

    const pairing = session.pairings[0];
    const progressRows: Prisma.TaskProgressCreateManyInput[] = [];
    if (practiceTask && pairing?.participantAId && !practiceTask.aSubmittedAt) {
      progressRows.push({
        sessionId: session.id,
        participantId: pairing.participantAId,
        stage: 'practice_a_task_auto_submitted',
        payload: { taskId: practiceTask.id, sortOrder: practiceTask.sortOrder, reason: 'practice_timeout' },
      });
    }
    if (practiceTask && pairing?.participantBId && !practiceTask.bCompletedAt) {
      progressRows.push({
        sessionId: session.id,
        participantId: pairing.participantBId,
        stage: 'practice_b_task_auto_completed',
        payload: { taskId: practiceTask.id, sortOrder: practiceTask.sortOrder, reason: 'practice_timeout' },
      });
    }
    if (progressRows.length > 0) {
      await tx.taskProgress.createMany({ data: progressRows });
    }

    await tx.sessionSegmentState.updateMany({
      where: { sessionId: session.id, phase: ExperimentPhase.PRACTICE, segmentIndex: 0 },
      data: { completedAt: now },
    });
    await tx.sideTaskPlan.updateMany({
      where: {
        sessionId: session.id,
        segmentIndex: 0,
        isArchivedAtSegmentEnd: false,
      },
      data: { isArchivedAtSegmentEnd: true },
    });
    await tx.experimentEvent.create({
      data: {
        sessionId: session.id,
        eventType: 'practice_completed',
        phase: ExperimentPhase.PRACTICE,
        segmentIndex: 0,
        serverTime: now,
        payload: { nextPhase: 'FORMAL_READY' } as Prisma.InputJsonValue,
      },
    });
  }

  private async advanceAfterWork(
    tx: Prisma.TransactionClient,
    session: RuntimeSession,
    config: ExperimentConfig,
    now: Date,
  ) {
    await this.closeSessionIntegrityIntervals(tx, session, now, 'formal_work_segment_ended');
    // A 和 B 可能在不同公司，分别找各自的当前公司
    const aCurrentTask = session.tasks.find(
      (t) => t.phase === ExperimentPhase.FORMAL && !t.aSubmittedAt,
    );
    const bCurrentTask = session.tasks
      .filter((t) => t.phase === ExperimentPhase.FORMAL && t.bSequenceIndex !== null && !t.bCompletedAt)
      .sort((a, b) => (b.bSequenceIndex ?? 0) - (a.bSequenceIndex ?? 0))[0];

    // 快照 A 的公司（A 的 sections）
    if (aCurrentTask) {
      await this.snapshotTaskSection(tx, session.id, aCurrentTask.id, {
        snapshotType: 'work_segment_freeze',
        scope: 'mainline',
        role: 'A',
        section: 'main',
        segmentIndex: session.currentSegmentIndex,
        takenReason: 'segment_transition_to_break',
        label: `工作段冻结快照 A 主表 ${now.toISOString()}`,
        payload: aCurrentTask.aDraft,
      });
    }

    // 快照 B 的公司（B 的 sections）
    if (bCurrentTask) {
      if (bCurrentTask.id !== aCurrentTask?.id) {
        // B 在不同公司，单独快照 B 的 sections
        await this.snapshotTaskSection(tx, session.id, bCurrentTask.id, {
          snapshotType: 'work_segment_freeze',
          scope: 'mainline',
          role: 'B',
          section: 'main',
          segmentIndex: session.currentSegmentIndex,
          takenReason: 'segment_transition_to_break',
          label: `工作段冻结快照 投资判断 ${now.toISOString()}`,
          payload: bCurrentTask.bDraft,
        });
        await this.snapshotTaskSection(tx, session.id, bCurrentTask.id, {
          snapshotType: 'work_segment_freeze',
          scope: 'mainline',
          role: 'B',
          section: 'feedback',
          segmentIndex: session.currentSegmentIndex,
          takenReason: 'segment_transition_to_break',
          label: `工作段冻结快照 反馈表 ${now.toISOString()}`,
          payload: bCurrentTask.bFeedbackDraft,
        });
      } else {
        // A 和 B 在同一家公司（PreA 模式）
        await this.snapshotTaskSection(tx, session.id, bCurrentTask.id, {
          snapshotType: 'work_segment_freeze',
          scope: 'mainline',
          role: 'B',
          section: 'main',
          segmentIndex: session.currentSegmentIndex,
          takenReason: 'segment_transition_to_break',
          label: `工作段冻结快照 投资判断 ${now.toISOString()}`,
          payload: bCurrentTask.bDraft,
        });
        await this.snapshotTaskSection(tx, session.id, bCurrentTask.id, {
          snapshotType: 'work_segment_freeze',
          scope: 'mainline',
          role: 'B',
          section: 'feedback',
          segmentIndex: session.currentSegmentIndex,
          takenReason: 'segment_transition_to_break',
          label: `工作段冻结快照 反馈表 ${now.toISOString()}`,
          payload: bCurrentTask.bFeedbackDraft,
        });
      }
    }

    await tx.sessionSegmentState.updateMany({
      where: { sessionId: session.id, segmentIndex: session.currentSegmentIndex },
      data: { completedAt: now },
    });
    await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
      data: {
        sessionId: session.id,
        eventType: 'formal_work_segment_completed',
        phase: ExperimentPhase.FORMAL,
        segmentIndex: session.currentSegmentIndex,
        serverTime: now,
        payload: { nextPhase: session.currentSegmentIndex >= 5 ? 'END' : 'FORMAL_BREAK' } as Prisma.InputJsonValue,
      },
    });

    // Archive unanswered side task plans for this segment
    const sidetaskTx = tx as Prisma.TransactionClient & {
      sideTaskPlan: typeof this.prisma.sideTaskPlan;
    };
    await sidetaskTx.sideTaskPlan.updateMany({
      where: {
        sessionId: session.id,
        segmentIndex: session.currentSegmentIndex,
        isArchivedAtSegmentEnd: false,
      },
      data: { isArchivedAtSegmentEnd: true },
    });

    if (session.currentSegmentIndex >= 5) {
      await tx.session.update({
        where: { id: session.id },
        data: {
          runtimePhase: RuntimePhase.END,
          status: SessionStatus.COMPLETED,
          currentSegmentEnds: now,
        },
      });
      return;
    }

    const breakEnds = new Date(now.getTime() + config.breakDurationMinutes * 60 * 1000);
    await tx.session.update({
      where: { id: session.id },
      data: {
        runtimePhase: RuntimePhase.FORMAL_BREAK,
        currentPhase: ExperimentPhase.FORMAL,
        currentSegmentIndex: session.currentSegmentIndex + 1,
        currentSegmentType: SegmentType.BREAK,
        currentSegmentStarts: now,
        currentSegmentEnds: breakEnds,
      },
    });
    await tx.sessionSegmentState.updateMany({
      where: { sessionId: session.id, segmentIndex: session.currentSegmentIndex + 1 },
      data: { startedAt: now, endsAt: breakEnds },
    });
    await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
      data: {
        sessionId: session.id,
        eventType: 'formal_break_started',
        phase: ExperimentPhase.FORMAL,
        segmentIndex: session.currentSegmentIndex + 1,
        serverTime: now,
        payload: { endsAt: breakEnds.toISOString() } as Prisma.InputJsonValue,
      },
    });
  }

  private async advanceAfterBreak(
    tx: Prisma.TransactionClient,
    session: RuntimeSession,
    config: ExperimentConfig,
    now: Date,
  ) {
    const pair = session.pairings[0];
    if (pair && [2, 4].includes(session.currentSegmentIndex)) {
      for (const id of [pair.participantAId, pair.participantBId]) {
        if (!id || this.hasSubmittedQuestionnaire(session, id, session.currentSegmentIndex)) continue;
        await tx.experimentEvent.create({ data: {
          sessionId: session.id, participantId: id, role: this.resolveParticipantRole(pair, id),
          eventType: 'survey_deadline_unsubmitted', phase: ExperimentPhase.FORMAL,
          segmentIndex: session.currentSegmentIndex, serverTime: now,
          payload: { deadline: session.currentSegmentEnds?.toISOString() ?? null },
        } });
      }
    }
    await tx.sessionSegmentState.updateMany({
      where: { sessionId: session.id, segmentIndex: session.currentSegmentIndex },
      data: { completedAt: now },
    });
    await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
      data: {
        sessionId: session.id,
        eventType: 'formal_break_completed',
        phase: ExperimentPhase.FORMAL,
        segmentIndex: session.currentSegmentIndex,
        serverTime: now,
      },
    });

    const nextWorkIndex = session.currentSegmentIndex + 1;
    if (nextWorkIndex > 5) {
      await tx.session.update({
        where: { id: session.id },
        data: {
          runtimePhase: RuntimePhase.END,
          status: SessionStatus.COMPLETED,
          currentSegmentEnds: now,
        },
      });
      return;
    }

    await this.startPreSegmentInstructionTx(tx, session.id, nextWorkIndex, now, false);

    // A 和 B 可能在不同公司，分别恢复各自的草稿
    const aNextTask = session.tasks.find(
      (t) => t.phase === ExperimentPhase.FORMAL && !t.aSubmittedAt,
    );
    if (aNextTask) {
      await this.restoreTaskDraftsFromLatestFreeze(tx, session.id, aNextTask.id, nextWorkIndex);
    }

    const bNextTask = session.tasks
      .filter((t) => t.phase === ExperimentPhase.FORMAL && t.bSequenceIndex !== null && !t.bCompletedAt)
      .sort((a, b) => (b.bSequenceIndex ?? 0) - (a.bSequenceIndex ?? 0))[0];
    if (bNextTask && bNextTask.id !== aNextTask?.id) {
      await this.restoreTaskDraftsFromLatestFreeze(tx, session.id, bNextTask.id, nextWorkIndex);
    }
  }

  private async startFormalWorkSegment(sessionId: string, segmentIndex: number) {
    const config = await this.ensureConfig();
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.startFormalWorkSegmentTx(tx, sessionId, segmentIndex, config, now);
    });
  }

  private async startPreSegmentInstructionTx(
    tx: Prisma.TransactionClient,
    sessionId: string,
    segmentIndex: number,
    now: Date,
    completePractice: boolean,
  ) {
    const session = await tx.session.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException(`Session ${sessionId} not found`);
    const instruction = this.resolvePreSegmentInstruction({ ...session, currentSegmentIndex: segmentIndex } as RuntimeSession);
    await tx.session.update({
      where: { id: sessionId },
      data: {
        status: SessionStatus.IN_PROGRESS,
        runtimePhase: RuntimePhase.PRE_SEGMENT_INSTRUCTION,
        currentPhase: ExperimentPhase.FORMAL,
        currentSegmentIndex: segmentIndex,
        currentSegmentType: SegmentType.WORK,
        currentSegmentStarts: null,
        currentSegmentEnds: null,
        ...(completePractice ? { practiceCompletedAt: now } : {}),
      },
    });
    if (completePractice) {
      await tx.sessionSegmentState.updateMany({
        where: { sessionId, phase: ExperimentPhase.PRACTICE, segmentIndex: 0 },
        data: { completedAt: now },
      });
    }
    await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
      data: {
        sessionId,
        eventType: 'pre_segment_instruction_started',
        phase: ExperimentPhase.FORMAL,
        segmentIndex,
        serverTime: now,
        payload: {
          workSegment: instruction.workSegment,
          instructionType: instruction.instructionType,
          instructionTextId: instruction.instructionTextId,
          instructionFamily: instruction.instructionFamily,
          instructionVersion: instruction.plan.version,
          durationSeconds: instruction.durationSeconds,
        } as Prisma.InputJsonValue,
      },
    });
  }

  private resolveParticipantRole(pairing: Pairing, participantId?: string) {
    if (participantId && pairing.participantAId === participantId) return ParticipantRole.A;
    if (participantId && pairing.participantBId === participantId) return ParticipantRole.B;
    return pairing.participantAId ? ParticipantRole.A : ParticipantRole.B;
  }

  private mapRuntimePhase(phase: RuntimePhase) {
    switch (phase) {
      case RuntimePhase.INSTRUCTION:
        return 'instruction';
      case RuntimePhase.PRACTICE_QUIZ:
        return 'practice_quiz';
      case RuntimePhase.PRACTICE_READY:
        return 'practice_ready';
      case RuntimePhase.PRACTICE:
        return 'practice';
      case RuntimePhase.FORMAL_READY:
        return 'formal_ready';
      case RuntimePhase.PRE_SEGMENT_INSTRUCTION:
        return 'pre_segment_instruction';
      case RuntimePhase.FORMAL_WORK:
        return 'formal_work';
      case RuntimePhase.FORMAL_BREAK:
        return 'formal_break';
      case RuntimePhase.END:
      default:
        return 'end';
    }
  }

  private resolvePreSegmentInstruction(session: Pick<Session, 'currentSegmentIndex' | 'experimentSnapshot'>) {
    const plan = parseInstructionPlan(session.experimentSnapshot) ?? fallbackInstructionPlan();
    const workSegment = workSegmentFromRuntimeSegment(session.currentSegmentIndex);
    const segmentKey = String(workSegment);
    const instructionType = plan.instructionTypes[segmentKey] ?? fallbackInstructionPlan().instructionTypes[segmentKey] ?? 'neutral_1';
    const text = PRE_SEGMENT_INSTRUCTION_TEXTS[instructionType] ?? PRE_SEGMENT_INSTRUCTION_TEXTS.neutral_1;
    return {
      plan,
      workSegment,
      instructionType,
      instructionTextId: (session.experimentSnapshot as any)?.meeting13 ? `V3_${instructionType}` : plan.instructionTextIds[segmentKey] ?? text.id,
      instructionFamily: plan.instructionFamilies[segmentKey] ?? text.family,
      body: (session.experimentSnapshot as any)?.meeting13 ? reading13[instructionType] : text.body,
      durationSeconds: plan.durationSeconds || 15,
    };
  }

  private progressWorkSegment(payload: unknown) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const raw = (payload as Record<string, unknown>).workSegment;
    const value = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  private progressDate(payload: unknown, key: string) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const raw = (payload as Record<string, unknown>)[key];
    if (typeof raw !== 'string') return null;
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private async getPreSegmentInstructionRuntime(session: RuntimeSession, participantId: string) {
    if (session.runtimePhase !== RuntimePhase.PRE_SEGMENT_INSTRUCTION) return null;
    const instruction = this.resolvePreSegmentInstruction(session);
    const progressRows = await this.prisma.taskProgress.findMany({
      where: {
        sessionId: session.id,
        stage: { in: ['pre_segment_instruction_opened', 'pre_segment_instruction_completed'] },
      },
      orderBy: { createdAt: 'asc' },
    });
    const opened = progressRows.find(
      (row) =>
        row.participantId === participantId &&
        row.stage === 'pre_segment_instruction_opened' &&
        this.progressWorkSegment(row.payload) === instruction.workSegment,
    );
    const openedAt = opened ? this.progressDate(opened.payload, 'pageOpenTime') ?? opened.createdAt : null;
    const continueEnabledAt = openedAt ? new Date(openedAt.getTime() + instruction.durationSeconds * 1000) : null;
    const completedIds = new Set(
      progressRows
        .filter(
          (row) =>
            row.stage === 'pre_segment_instruction_completed' &&
            this.progressWorkSegment(row.payload) === instruction.workSegment,
        )
        .map((row) => row.participantId),
    );
    const selfCompleted = completedIds.has(participantId);
    const pairing = session.pairings[0] ?? null;
    const participantIds = [pairing?.participantAId, pairing?.participantBId].filter(Boolean) as string[];
    const droppedStates = await this.prisma.participantIntegrityState.findMany({
      where: { sessionId: session.id, hasFormalDropout: true },
      select: { participantId: true, role: true },
    });
    const droppedBIds = new Set(droppedStates.filter((state) => state.role === ParticipantRole.B).map((state) => state.participantId));
    const completedCount = participantIds.filter((id) => completedIds.has(id) || droppedBIds.has(id)).length;
    const now = Date.now();
    return {
      workSegment: instruction.workSegment,
      segmentIndex: session.currentSegmentIndex,
      title: '阅读材料',
      instructionType: instruction.instructionType,
      instructionTextId: instruction.instructionTextId,
      instructionFamily: instruction.instructionFamily,
      body: instruction.body,
      durationSeconds: instruction.durationSeconds,
      openedAt: openedAt?.toISOString() ?? null,
      continueEnabledAt: continueEnabledAt?.toISOString() ?? null,
      remainingSeconds: continueEnabledAt ? Math.max(0, Math.ceil((continueEnabledAt.getTime() - now) / 1000)) : instruction.durationSeconds,
      selfCompleted,
      completedCount,
      participantCount: participantIds.length,
      waitingForPeer: selfCompleted && completedCount < participantIds.length,
    };
  }

  private async getSyncState(session: RuntimeSession, assignedRole: ParticipantRole) {
    let barrier =
      session.runtimePhase === RuntimePhase.PRACTICE_READY
        ? 'practice'
        : session.runtimePhase === RuntimePhase.FORMAL_READY
          ? 'formal'
          : null;
    if (!barrier && session.runtimePhase === RuntimePhase.PRACTICE) {
      const formalReadyCount = await this.prisma.taskProgress.count({
        where: { sessionId: session.id, stage: 'formal_ready' },
      });
      if (formalReadyCount > 0) barrier = 'formal';
    }
    if (!barrier) return null;

    const stage = barrier === 'practice' ? 'practice_ready' : 'formal_ready';
    const progressRows = await this.prisma.taskProgress.findMany({
      where: { sessionId: session.id, stage },
      select: { participantId: true },
    });
    const readyIds = new Set(progressRows.map((item) => item.participantId));
    const readyRoles: ParticipantRole[] = [];
    if (session.pairings[0]?.participantAId && readyIds.has(session.pairings[0].participantAId!)) {
      readyRoles.push(ParticipantRole.A);
    }
    if (session.pairings[0]?.participantBId && readyIds.has(session.pairings[0].participantBId!)) {
      readyRoles.push(ParticipantRole.B);
    }

    return {
      barrier,
      readyRoles,
      readyCount: readyRoles.length,
      selfReady: readyRoles.includes(assignedRole),
      waitingForPeer: readyRoles.length < 2,
    };
  }

  private async tryStartPracticeAfterGate(sessionCode: string) {
    const config = await this.ensureConfig();
    let started = false;

    await this.prisma.$transaction(async (tx) => {
      await lockPresence(tx, sessionCode);
      const session = await tx.session.findUnique({
        where: { code: sessionCode },
        include: { pairings: true },
      });
      if (!session || session.runtimePhase !== RuntimePhase.PRACTICE || session.currentSegmentStarts) return;

      const pairing = session.pairings[0];
      if (!pairing?.participantAId || !pairing.participantBId) return;

      const quizRows = await tx.questionnaireResponse.findMany({
        where: { sessionId: session.id, phase: ExperimentPhase.PRACTICE, segmentIndex: 0 },
        orderBy: { submittedAt: 'desc' },
        select: { participantId: true, answers: true },
      });
      const quizPassed = new Map<string, boolean>();
      for (const row of quizRows) {
        if (quizPassed.has(row.participantId)) continue;
        quizPassed.set(row.participantId, Boolean((row.answers as Record<string, unknown> | null)?.passed));
      }

      const tutorialRows = await tx.taskProgress.findMany({
        where: { sessionId: session.id, stage: 'practice_tutorial_completed' },
        select: { participantId: true },
      });
      const tutorialDone = new Set(tutorialRows.map((row) => row.participantId));
      const bothReady =
        quizPassed.get(pairing.participantAId) === true &&
        quizPassed.get(pairing.participantBId) === true &&
        tutorialDone.has(pairing.participantAId) &&
        tutorialDone.has(pairing.participantBId);
      if (!bothReady) return;

      await this.startPracticePhase(tx, session.id, config, new Date());
      started = true;
    });

    if (started) this.emitRuntimeInvalidated(sessionCode);
  }

  private async startPracticeTimerForParticipant(
    sessionCode: string,
    participantId: string,
    role: ParticipantRole,
  ) {
    const config = await this.ensureConfig();
    let started = false;

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`practice-clock:${sessionCode}:${participantId}`}))`;
      await lockPresence(tx, sessionCode);
      const session = await tx.session.findUnique({
        where: { code: sessionCode },
        include: {
          pairings: true,
          tasks: { where: { phase: ExperimentPhase.PRACTICE } },
        },
      });
      if (!session || session.runtimePhase !== RuntimePhase.PRACTICE) return;

      const existing = await tx.taskProgress.findFirst({
        where: { sessionId: session.id, participantId, stage: 'practice_timer_started' },
      });
      if (existing) return;

      const now = new Date();
      const durationMinutes = this.practiceDurationForRole(session, config, role);
      const endsAt = new Date(now.getTime() + durationMinutes * 60 * 1000);
      await tx.taskProgress.create({
        data: {
          sessionId: session.id,
          participantId,
          stage: 'practice_timer_started',
          payload: {
            startedAt: now.toISOString(),
            endsAt: endsAt.toISOString(),
            durationMinutes,
          } as Prisma.InputJsonValue,
        },
      });

      const practiceTask = session.tasks[0];
      if (practiceTask && role === ParticipantRole.A && !practiceTask.aStartedAt) {
        await tx.taskAssignment.update({ where: { id: practiceTask.id }, data: {
          aStartedAt: now, resumedAt: now, frozenAt: null, aDeadlineAt: endsAt,
          aRemainingSeconds: Math.round(durationMinutes * 60),
        } });
      }

      await tx.experimentEvent.create({
        data: {
          sessionId: session.id,
          participantId,
          role,
          eventType: 'practice_timer_started',
          phase: ExperimentPhase.PRACTICE,
          segmentIndex: 0,
          serverTime: now,
          payload: { endsAt: endsAt.toISOString() } as Prisma.InputJsonValue,
        },
      });
      started = true;
    });

    if (started) this.emitRuntimeInvalidated(sessionCode);
  }

  private async startPracticeTutorialPhase(
    tx: Prisma.TransactionClient,
    sessionId: string,
    config: ExperimentConfig,
    now: Date,
  ) {
    await tx.session.update({
      where: { id: sessionId },
      data: {
        status: SessionStatus.IN_PROGRESS,
        runtimePhase: RuntimePhase.PRACTICE,
        currentPhase: ExperimentPhase.PRACTICE,
        currentSegmentIndex: 0,
        currentSegmentType: SegmentType.PRACTICE,
        currentSegmentStarts: null,
        currentSegmentEnds: null,
      },
    });
    await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
      data: {
        sessionId,
        eventType: 'practice_tutorial_phase_started',
        phase: ExperimentPhase.PRACTICE,
        segmentIndex: 0,
        payload: { timerStarted: false } as Prisma.InputJsonValue,
      },
    });
    await this.ensurePracticeSideTaskPlans(tx, sessionId);
    await this.scheduleSideTaskPlans(tx, sessionId, 0, config, now);
  }

  private async startPracticePhase(
    tx: Prisma.TransactionClient,
    sessionId: string,
    config: ExperimentConfig,
    now: Date,
  ) {
    // Legacy entry also uses the personal-clock tutorial stage.
    return this.startPracticeTutorialPhase(tx, sessionId, config, now);
  }

  private practiceDurationForRole(session: { experimentSnapshot?: unknown }, config: Partial<ExperimentConfig>, role: ParticipantRole) {
    const snapshot = session.experimentSnapshot as { practiceTiming?: { A?: number; B?: number } } | null;
    const value = snapshot?.practiceTiming?.[role] ?? (role === ParticipantRole.A ? config.practiceADurationMinutes : config.practiceBDurationMinutes) ?? 5;
    return Number.isFinite(value) && value >= 0.5 ? value : 5;
  }

  private async startFormalWorkSegmentTx(
    tx: Prisma.TransactionClient,
    sessionId: string,
    segmentIndex: number,
    config: ExperimentConfig,
    now: Date,
    completePractice = true,
  ) {
    const sessionBeforeStart = await tx.session.findUniqueOrThrow({
      where: { id: sessionId },
      select: { id: true, experimentSnapshot: true },
    });
    const schedule = scheduleSnapshot(sessionBeforeStart.experimentSnapshot);
    if (schedule) config = { ...config, ...schedule };
    const workEnds = new Date(now.getTime() + config.workDurationMinutes * 60 * 1000);
    await this.closeSessionIntegrityIntervals(tx, sessionBeforeStart, now, 'formal_segment_transition');
    await tx.participantIntegrityState.updateMany({
      where: { sessionId, hasFormalDropout: false },
      data: {
        currentState: 'ACTIVE',
        stateStartedAt: now,
        lastHeartbeatAt: now,
        lastValidActivityAt: now,
      },
    });
    await tx.session.update({
      where: { id: sessionId },
      data: {
        status: SessionStatus.IN_PROGRESS,
        runtimePhase: RuntimePhase.FORMAL_WORK,
        currentPhase: ExperimentPhase.FORMAL,
        currentSegmentIndex: segmentIndex,
        currentSegmentType: SegmentType.WORK,
        currentSegmentStarts: now,
        currentSegmentEnds: workEnds,
        ...(completePractice ? { practiceCompletedAt: now } : {}),
      },
    });
    if (completePractice) {
      await tx.sessionSegmentState.updateMany({
        where: { sessionId, phase: ExperimentPhase.PRACTICE, segmentIndex: 0 },
        data: { completedAt: now },
      });
    }
    await tx.sessionSegmentState.updateMany({
      where: { sessionId, phase: ExperimentPhase.FORMAL, segmentIndex },
      data: { startedAt: now, endsAt: workEnds },
    });
    await (tx as Prisma.TransactionClient & { experimentEvent: typeof this.prisma.experimentEvent }).experimentEvent.create({
      data: {
        sessionId,
        eventType: 'formal_work_segment_started',
        phase: ExperimentPhase.FORMAL,
        segmentIndex,
        serverTime: now,
        payload: { endsAt: workEnds.toISOString() } as Prisma.InputJsonValue,
      },
    });

    const currentATask = await tx.taskAssignment.findFirst({
      where: {
        sessionId,
        phase: ExperimentPhase.FORMAL,
        aSubmittedAt: null,
      },
      orderBy: { sortOrder: 'asc' },
    });
    if (currentATask) {
      const sessionForAi = await tx.session.findUnique({ where: { id: sessionId } });
      await this.activateCurrentATask(
        tx,
        currentATask,
        workEnds,
        now,
        this.getTaskAiLevel(config, segmentIndex, sessionForAi ?? undefined),
      );
    }

    // 池分配：首次进入正式段时，确保 B 有初始分配
    const formalTasks = await tx.taskAssignment.findMany({
      where: { sessionId, phase: ExperimentPhase.FORMAL },
      orderBy: { sortOrder: 'asc' },
    });
    const bHasAny = formalTasks.some((t) => t.bSequenceIndex !== null);
    if (!bHasAny) {
      const sessionForAi = await tx.session.findUnique({ where: { id: sessionId } });
      await this.assignNextTaskForB(
        tx,
        sessionId,
        formalTasks,
        this.getTaskAiLevel(config, segmentIndex, sessionForAi ?? undefined),
      );
    }

    // Schedule side task plans for this segment
    await this.scheduleSideTaskPlans(tx, sessionId, segmentIndex, config, now);
  }

  private async scheduleSideTaskPlans(
    tx: Prisma.TransactionClient,
    sessionId: string,
    segmentIndex: number,
    config: ExperimentConfig,
    now: Date,
  ) {
    const sidetaskTx = tx as Prisma.TransactionClient & {
      sideTaskPlan: typeof this.prisma.sideTaskPlan;
      sideTaskSessionConfig: typeof this.prisma.sideTaskSessionConfig;
    };

    const sessionConfig = await sidetaskTx.sideTaskSessionConfig.findUnique({
      where: { sessionId },
    });
    if (!sessionConfig) return;

    const plans = await sidetaskTx.sideTaskPlan.findMany({
      where: { sessionId, segmentIndex, scheduledAt: null },
      orderBy: { queueOrder: 'asc' },
    });
    if (plans.length === 0) return;

    const dispatchMode = segmentIndex === 0 ? 'continuous' : sessionConfig.dispatchMode;
    const interval = config.sideTaskContinuousIntervalSec;
    const jitter = config.sideTaskContinuousJitterSec;

    // Variable A now manipulates reminder frequency only.
    // Actual item arrival stays continuous in both modes.
    for (const plan of plans) {
      const random = this.seededRandom(`${sessionId}:${plan.id}:jitter`);
      const offset = sessionConfig.distributionVersion === 'formal60_v3' ? 10 + (plan.queueOrder - 1) * 20 : segmentIndex === 0
        ? (plan.queueOrder - 1) * interval + Math.floor(random * (2 * jitter + 1)) - jitter
        : arrivalSeconds(plan.queueOrder, interval, jitter, random);
      const scheduledAt = new Date(now.getTime() + offset * 1000);
      await sidetaskTx.sideTaskPlan.update({
        where: { id: plan.id },
        data: { scheduledAt },
      });
    }

    if (dispatchMode === 'batch' && sessionConfig.distributionVersion!=='formal60_v3') {
      const batchSizesRaw = config.sideTaskBatchSizes;
      const batchSizes = batchSizesRaw.split(',').map((s) => Number(s.trim()));

      let batchNo = 1;
      let idx = 0;

      for (const size of batchSizes) {
        for (let j = 0; j < size && idx < plans.length; j++) {
          await sidetaskTx.sideTaskPlan.update({
            where: { id: plans[idx].id },
            data: { batchNo },
          });
          idx++;
        }
        batchNo++;
      }
    }
  }

  private async ensurePracticeSideTaskPlans(tx: Prisma.TransactionClient, sessionId: string) {
    const sidetaskTx = tx as Prisma.TransactionClient & {
      sideTaskItem: typeof this.prisma.sideTaskItem;
      sideTaskPlan: typeof this.prisma.sideTaskPlan;
      sideTaskSessionConfig: typeof this.prisma.sideTaskSessionConfig;
    };

    const existingCount = await sidetaskTx.sideTaskPlan.count({
      where: { sessionId, segmentIndex: 0 },
    });
    if (existingCount > 0) {
      await sidetaskTx.sideTaskPlan.updateMany({
        where: { sessionId, segmentIndex: 0 },
        data: { dispatchMode: 'continuous', narrativeGroup: 'neutral_info', batchNo: null },
      });
      return;
    }

    const sessionConfig = await sidetaskTx.sideTaskSessionConfig.findUnique({
      where: { sessionId },
      select: { dispatchMode: true, narrativeGroup: true },
    });
    if (!sessionConfig) return;

    const practiceCandidatesRaw = await sidetaskTx.sideTaskItem.findMany({
      where: {
        isActive: true,
        workSegment: { in: [0, 1] },
      },
      select: { id: true, itemCode: true, workSegment: true },
      orderBy: [{ workSegment: 'asc' }, { createdAt: 'asc' }],
    });
    const practiceCandidates = Array.from(
      new Map<string, { id: string; itemCode: string; workSegment: number }>(
        practiceCandidatesRaw.map((item: { id: string; itemCode: string; workSegment: number }) => [
          item.itemCode,
          item,
        ]),
      ).values(),
    );
    const practiceCount = Math.min(5, practiceCandidates.length);
    if (practiceCount === 0) return;

    const sampledPractice = this.sampleWithSeed(
      practiceCandidates,
      practiceCount,
      `${sessionId}:practice:segment:0`,
    );

    for (let queueOrder = 0; queueOrder < sampledPractice.length; queueOrder++) {
      const item = sampledPractice[queueOrder];
      await sidetaskTx.sideTaskPlan.create({
        data: {
          sessionId,
          segmentIndex: 0,
          itemId: item.id,
          dispatchMode: 'continuous',
          narrativeGroup: 'neutral_info',
          themeLabel: 'practice',
          queueOrder: queueOrder + 1,
        },
      });
    }
  }

  private seededRandom(seed: string): number {
    const crypto = require('crypto');
    const hash = crypto.createHash('sha256').update(seed).digest();
    return hash.readUInt32BE(0) / 0x100000000;
  }

  private sampleWithSeed<T>(items: T[], count: number, seed: string): T[] {
    return this.shuffleWithSeed(items, seed).slice(0, count);
  }

  private shuffleWithSeed<T>(items: T[], seed: string) {
    const random = this.createSeededRandom(seed);
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
    }
    return copy;
  }

  private createSeededRandom(seed: string) {
    let counter = 0;
    return () => {
      const crypto = require('crypto');
      const hash = crypto.createHash('sha256').update(`${seed}:${counter}`).digest();
      counter += 1;
      return hash.readUInt32BE(0) / 0x100000000;
    };
  }

  private async getSideTaskRuntime(
    session: RuntimeSession,
    config: ExperimentConfig,
    participantId?: string,
  ) {
    const sessionId = session.id;
    const currentSegmentIndex = session.currentSegmentIndex;
    const schedule = scheduleSnapshot(session.experimentSnapshot);
    if (schedule && currentSegmentIndex !== 0) config = { ...config, ...schedule };
    const sessionConfig = await this.prisma.sideTaskSessionConfig.findUnique({
      where: { sessionId },
    });

    if (!sessionConfig) {
      return {
        sideTaskQueue: [],
        sideTaskConfig: {
          dispatchMode: 'continuous' as const,
          scrollDurationSec: config.sideTaskScrollDurationSec,
          holdSec: config.sideTaskHoldSec,
          fadeSec: config.sideTaskFadeSec,
          pauseSec: config.sideTaskContinuousPauseSec,
          totalPlanned: 0,
          totalReleased: 0,
          totalAnswered: 0,
          totalArchived: 0,
          nextScheduledAt: null as string | null,
          notificationPulse: null,
          pendingLabel: '任务2',
          tickerMessage: '任务2有新题目，请及时处理',
        },
      };
    }

    const now = new Date();
    const effectiveDispatchMode =
      currentSegmentIndex === 0 ? 'continuous' : sessionConfig.dispatchMode;
    const effectivePauseSec =
      effectiveDispatchMode === 'continuous'
        ? config.sideTaskContinuousPauseSec
        : config.sideTaskBatchPauseSec;
    const isSideTaskSegment =
      currentSegmentIndex === 0 ||
      (currentSegmentIndex % 2 === 1 && currentSegmentIndex >= 1 && currentSegmentIndex <= 5);

    if (!isSideTaskSegment) {
      return {
        sideTaskQueue: [],
        sideTaskConfig: {
          dispatchMode: sessionConfig.dispatchMode as 'continuous' | 'batch',
          scrollDurationSec: config.sideTaskScrollDurationSec,
          holdSec: config.sideTaskHoldSec,
          fadeSec: config.sideTaskFadeSec,
          pauseSec: sessionConfig.dispatchMode === 'continuous'
            ? config.sideTaskContinuousPauseSec
            : config.sideTaskBatchPauseSec,
          totalPlanned: 0,
          totalReleased: 0,
          totalAnswered: 0,
          totalArchived: 0,
          nextScheduledAt: null,
          notificationPulse: null,
          pendingLabel: '任务2',
          tickerMessage: '任务2有新题目，请及时处理',
        },
      };
    }

    if (currentSegmentIndex === 0) {
      return {
        sideTaskQueue: [],
        sideTaskConfig: {
          dispatchMode: 'continuous' as const,
          scrollDurationSec: config.sideTaskScrollDurationSec,
          holdSec: config.sideTaskHoldSec,
          fadeSec: config.sideTaskFadeSec,
          pauseSec: config.sideTaskContinuousPauseSec,
          totalPlanned: 0,
          totalReleased: 0,
          totalAnswered: 0,
          totalArchived: 0,
          nextScheduledAt: null,
          notificationPulse: null,
          pendingLabel: '任务2',
          tickerMessage: '任务2有新题目，请及时处理',
        },
      };
    }

    const plans = await this.prisma.sideTaskPlan.findMany({
      where: { sessionId, segmentIndex: currentSegmentIndex },
      include: {
        item: { select: { text: true, question: true, optionA: true, optionB: true, directAiFlag: true, narrativeCategory: true } },
        exposureLogs: {
          where: participantId ? { participantId } : undefined,
          select: { id: true, eventType: true, eventAt: true, payload: true },
          orderBy: { eventAt: 'asc' },
        },
      },
      orderBy: { queueOrder: 'asc' },
    });

    // queue: visible plans (scheduledAt <= now, not archived) for frontend display
    const visiblePlans = plans.filter(
      (p) => p.scheduledAt && p.scheduledAt <= now && !p.isArchivedAtSegmentEnd,
    );
    // totalReleased: frontend真实首次看到 = releasedAt !== null (服务端认定)
    const releasedCount = plans.filter((p) => p.releasedAt !== null).length;
    // totalAnswered: per-participant (当前 participant 答了多少)
    const answeredCount = plans.filter((p) =>
      p.exposureLogs.some((log) => log.eventType === 'side_task_answered'),
    ).length;
    const archivedUnansweredCount = plans.filter(
      (p) =>
        p.isArchivedAtSegmentEnd &&
        !p.exposureLogs.some((log) => log.eventType === 'side_task_answered'),
    ).length;
    const nextPlan = plans.find((p) => p.scheduledAt && p.scheduledAt > now);
    const v3=sessionConfig.distributionVersion==='formal60_v3' && currentSegmentIndex!==0;
    const notificationPulse = v3 ? null : this.buildSideTaskNotificationPulse({
      plans: visiblePlans,
      dispatchMode: effectiveDispatchMode,
      segmentIndex: currentSegmentIndex,
      segmentStarts: session.currentSegmentStarts,
      batchTriggerSec: config.sideTaskBatchTriggerSec,
      now,
    });

    const queue = visiblePlans.map((p) => {
      const answeredLog = p.exposureLogs.find((log) => log.eventType === 'side_task_answered');
      return {
        planId: p.id,
        text: p.item.text,
        question: p.item.question,
        optionA: p.item.optionA,
        optionB: p.item.optionB,
        directAiFlag: p.item.directAiFlag,
        narrativeCategory: p.item.narrativeCategory,
        queueOrder: p.queueOrder,
        batchNo: p.batchNo,
        answered: Boolean(answeredLog),
        answer: answeredLog ? (answeredLog.payload as Record<string, unknown>)?.answer ?? null : null,
      };
    });

    return {
      sideTaskQueue: queue,
      sideTaskConfig: {
        ...(v3 ? {reminders:{
          serverAt:now.getTime(),endAt:session.currentSegmentEnds?.getTime(),
          confirm:(session.experimentSnapshot as any).meeting13.policy[effectiveDispatchMode].confirm,
          plans:plans.map(p=>({planId:p.id,order:p.queueOrder,at:p.scheduledAt?.getTime(),type:p.plannedReminderType})),
        }}:{}),
        dispatchMode: effectiveDispatchMode as 'continuous' | 'batch',
        scrollDurationSec: config.sideTaskScrollDurationSec,
        holdSec: config.sideTaskHoldSec,
        fadeSec: config.sideTaskFadeSec,
        pauseSec: effectivePauseSec,
        totalPlanned: plans.length,
        totalReleased: releasedCount,
        totalAnswered: answeredCount,
        totalArchived: archivedUnansweredCount,
        nextScheduledAt: nextPlan?.scheduledAt?.toISOString() ?? null,
        notificationPulse,
        pendingLabel: '任务2',
        tickerMessage: '任务2有新题目，请及时处理',
      },
    };
  }

  private buildSideTaskNotificationPulse(input: {
    plans: Array<{
      id: string;
      scheduledAt: Date | null;
      exposureLogs: Array<{ eventType: string; eventAt: Date }>;
    }>;
    dispatchMode: string;
    segmentIndex: number;
    segmentStarts: Date | null;
    batchTriggerSec: number;
    now: Date;
  }) {
    const pendingUnnotified = input.plans.filter((plan) => {
      const answered = plan.exposureLogs.some((log) => log.eventType === 'side_task_answered');
      const notified = plan.exposureLogs.some((log) => log.eventType === 'side_task_notified');
      return !answered && !notified;
    });

    if (input.dispatchMode !== 'batch' || input.segmentIndex === 0) {
      if (pendingUnnotified.length === 0) return null;
      const newest = pendingUnnotified[pendingUnnotified.length - 1];
      return {
        id: `continuous:${input.segmentIndex}:${newest.id}`,
        reason: 'continuous_arrival',
        planIds: pendingUnnotified.map((plan) => plan.id),
        newCount: pendingUnnotified.length,
        windowStart: pendingUnnotified[0]?.scheduledAt?.toISOString() ?? null,
        windowEnd: newest?.scheduledAt?.toISOString() ?? null,
      };
    }

    const segmentStarts = input.segmentStarts ?? input.now;
    const triggerSec = Math.max(1, input.batchTriggerSec || 180);
    const elapsedSec = Math.floor((input.now.getTime() - segmentStarts.getTime()) / 1000);
    const currentWindow = Math.floor(elapsedSec / triggerSec);
    if (currentWindow <= 0) return null;

    const windowEnd = new Date(segmentStarts.getTime() + currentWindow * triggerSec * 1000);
    const windowStart = new Date(windowEnd.getTime() - triggerSec * 1000);
    const pendingInWindow = input.plans.filter((plan) => {
      const answered = plan.exposureLogs.some((log) => log.eventType === 'side_task_answered');
      return !answered && plan.scheduledAt && plan.scheduledAt <= windowEnd;
    });
    if (pendingInWindow.length === 0) return null;

    return {
      id: `batch:${input.segmentIndex}:${windowEnd.toISOString()}`,
      reason: 'batch_window',
      planIds: pendingInWindow.map((plan) => plan.id),
      newCount: pendingInWindow.length,
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString(),
    };
  }

  private async activateCurrentATask(
    tx: Prisma.TransactionClient,
    task: TaskAssignment,
    segmentEndsAt: Date | null | undefined,
    now: Date,
    aiLevel: AiLevel | null,
  ) {
    const remaining = task.aRemainingSeconds ?? 300;
    const deadline = new Date(
      Math.min(now.getTime() + remaining * 1000, segmentEndsAt?.getTime() ?? now.getTime() + remaining * 1000),
    );

    await tx.taskAssignment.update({
      where: { id: task.id },
          data: !task.aStartedAt
        ? {
            aStartedAt: now,
            aAiLevelAtWindow: task.aAiLevelAtWindow ?? aiLevel,
            resumedAt: task.resumedAt ?? now,
            frozenAt: null,
            aDeadlineAt: deadline,
          }
        : {
            resumedAt: now,
            frozenAt: null,
            aDeadlineAt: deadline,
          },
    });
  }

  /**
   * 从锁定池中随机分配下一个公司给 B。
   * 池 = A 已提交 && B 未完成 && B 未分配的 FORMAL 公司。
   * 池空时 fallback 到 A 正在处理的公司（PreA 模式）。
   */
  private async assignNextTaskForB(
    tx: Prisma.TransactionClient,
    sessionId: string,
    tasks: TaskAssignment[],
    aiLevel: AiLevel | null,
  ): Promise<{ assigned: TaskAssignment | null; method: string }> {
    const maxBSeq = tasks.reduce((max, t) => Math.max(max, t.bSequenceIndex ?? 0), 0);
    const nextSeq = maxBSeq + 1;

    const formalTasks = tasks.filter((t) => t.phase === ExperimentPhase.FORMAL);

    // 1. 构建锁定池：A 已提交 && B 未完成 && B 未分配
    const pool = formalTasks.filter(
      (t) => t.aSubmittedAt !== null && t.bCompletedAt === null && t.bSequenceIndex === null,
    );

    if (pool.length > 0) {
      const seed = `${sessionId}:b_assign:${nextSeq}`;
      const pick = Math.floor(this.seededRandom(seed) * pool.length);
      const picked = pool[pick];
      const assignedAt = new Date();
      await tx.taskAssignment.update({
        where: { id: picked.id },
        data: {
          bSequenceIndex: nextSeq,
          bAssignedAt: assignedAt, bCanSubmitAt: null,
          bPostAAiLevel: picked.bPostAAiLevel ?? aiLevel,
          crossUpgradeBoundaryFlag: this.hasCrossUpgradeBoundary({ ...picked, bPostAAiLevel: picked.bPostAAiLevel ?? aiLevel }),
        },
      });
      await this.appendBAssignmentLog(tx, sessionId, {
        assignedAt: assignedAt.toISOString(),
        bCanSubmitAt: null, bTimingVersion: reviewVersion,
        bReviewWindowSeconds: reviewWindowMs / 1000,
        taskAssignmentId: picked.id,
        chosenTaskAssignmentId: picked.id,
        chosenCompanyId: picked.companyId,
        bSequenceIndex: nextSeq,
        assignmentPath: 'locked_pool',
        method: 'locked_pool',
        lockedPoolSize: pool.length,
        eligibleCompanyIds: pool.map((task) => task.companyId),
        eligibleTaskAssignmentIds: pool.map((task) => task.id),
        assignmentSeed: seed,
        preAActiveCompanyId: null,
      });
      return { assigned: picked, method: 'pool_random' };
    }

    // 2. 池空 → PreA fallback：A 正在处理 && B 未分配
    const preaCandidate = formalTasks.find(
      (t) => t.aSubmittedAt === null && t.aStartedAt !== null && t.bCompletedAt === null && t.bSequenceIndex === null,
    );

    if (preaCandidate) {
      const assignedAt = new Date();
      await tx.taskAssignment.update({
        where: { id: preaCandidate.id },
        data: {
          bSequenceIndex: nextSeq,
          bAssignedAt: assignedAt, bCanSubmitAt: null,
          bPreAAiLevel: preaCandidate.bPreAAiLevel ?? aiLevel,
          crossUpgradeBoundaryFlag: this.hasCrossUpgradeBoundary({ ...preaCandidate, bPreAAiLevel: preaCandidate.bPreAAiLevel ?? aiLevel }),
        },
      });
      await this.appendBAssignmentLog(tx, sessionId, {
        assignedAt: assignedAt.toISOString(),
        bCanSubmitAt: null, bTimingVersion: reviewVersion,
        bReviewWindowSeconds: reviewWindowMs / 1000,
        taskAssignmentId: preaCandidate.id,
        chosenTaskAssignmentId: preaCandidate.id,
        chosenCompanyId: preaCandidate.companyId,
        bSequenceIndex: nextSeq,
        assignmentPath: 'preA_fallback',
        method: 'preA_fallback',
        lockedPoolSize: 0,
        eligibleCompanyIds: [],
        eligibleTaskAssignmentIds: [],
        assignmentSeed: `${sessionId}:b_assign:${nextSeq}:preA`,
        preAActiveCompanyId: preaCandidate.companyId,
      });
      return { assigned: preaCandidate, method: 'prea_fallback' };
    }

    // 3. 都没有 → 空窗
    return { assigned: null, method: 'idle' };
  }

  private getCurrentAiLevel(
    config: ExperimentConfig,
    segmentIndex: number,
    session?: Pick<Session, 'experimentSnapshot'> | null,
  ) {
    const snapshot = this.parseExperimentSnapshot(session?.experimentSnapshot);
    if (segmentIndex === 0) {
      const practiceLevel = snapshot?.practiceAiState;
      return practiceLevel === AiLevel.ADVANCED || practiceLevel === 'ADVANCED'
        ? AiLevel.ADVANCED
        : AiLevel.BASIC;
    }
    const aiStates = snapshot?.segmentAiStates;
    const segmentNumber = segmentIndex <= 1 ? 1 : segmentIndex <= 3 ? 2 : 3;
    const snapshotLevel = aiStates?.[String(segmentNumber)];
    if (snapshotLevel === AiLevel.ADVANCED || snapshotLevel === 'ADVANCED') return AiLevel.ADVANCED;
    if (snapshotLevel === AiLevel.BASIC || snapshotLevel === 'BASIC') return AiLevel.BASIC;
    if (segmentIndex <= 1) return config.segmentOneAiLevel;
    if (segmentIndex <= 3) return config.segmentTwoAiLevel;
    return config.segmentThreeAiLevel;
  }

  private getTaskAiLevel(
    config: ExperimentConfig,
    segmentIndex: number,
    session?: Pick<Session, 'experimentSnapshot'> | null,
  ): AiLevel | null {
    if (segmentIndex === 0) return null;
    const snapshot = this.parseExperimentSnapshot(session?.experimentSnapshot);
    if (snapshot?.aiEnabled === false || snapshot?.aiCondition === 'NONE') return null;
    return this.getCurrentAiLevel(config, segmentIndex, session);
  }

  private async appendBAssignmentLog(
    tx: Prisma.TransactionClient,
    sessionId: string,
    entry: Prisma.InputJsonObject,
  ) {
    const auditTx = tx as Prisma.TransactionClient & {
      randomizationAudit: typeof this.prisma.randomizationAudit;
      experimentEvent: typeof this.prisma.experimentEvent;
    };
    const audit = await auditTx.randomizationAudit.findUnique({
      where: { sessionId },
      select: { bAssignmentLog: true },
    });
    const current = Array.isArray(audit?.bAssignmentLog) ? audit.bAssignmentLog : [];
    await auditTx.randomizationAudit.update({
      where: { sessionId },
      data: { bAssignmentLog: [...current, entry] as Prisma.InputJsonValue },
    });
    await auditTx.experimentEvent.create({
      data: {
        sessionId,
        taskAssignmentId: String(entry.taskAssignmentId ?? ''),
        companyId: String(entry.chosenCompanyId ?? ''),
        role: ParticipantRole.B,
        eventType: 'b_company_assigned',
        phase: ExperimentPhase.FORMAL,
        payload: entry,
      },
    });
  }

  private parseExperimentSnapshot(value: unknown): RuntimeExperimentSnapshot | null {
    return value && typeof value === 'object' ? value as RuntimeExperimentSnapshot : null;
  }

  private hasCrossUpgradeBoundary(task: Pick<TaskAssignment, 'aAiLevelAtWindow' | 'bPreAAiLevel' | 'bPostAAiLevel'>) {
    const levels = [task.aAiLevelAtWindow, task.bPreAAiLevel, task.bPostAAiLevel].filter(Boolean);
    return levels.includes(AiLevel.BASIC) && levels.includes(AiLevel.ADVANCED);
  }

  private buildAiUpgradeNotice(config: ExperimentConfig, session: RuntimeSession) {
    if (session.experimentMode !== 'ai_upgrade') return null;
    const blocks = this.buildInstructionBlocks(config.instructionBlocks, session.experimentMode);
    if (session.runtimePhase === RuntimePhase.FORMAL_BREAK) {
      const nextWorkSegment = session.currentSegmentIndex + 1;
      const previousAiLevel = this.getCurrentAiLevel(config, Math.max(1, session.currentSegmentIndex - 1), session);
      const nextAiLevel = this.getCurrentAiLevel(config, nextWorkSegment, session);
      if (previousAiLevel === AiLevel.BASIC && nextAiLevel === AiLevel.ADVANCED) {
        return { type: 'break', message: blocks.aiUpgradeBreakNotice };
      }
    }
    return null;
  }

  private buildInstructionBlocks(value: unknown, experimentMode: string) {
    const defaults = {
        commonTitle: '开始前，请先阅读以下提示',
        commonBody: '',
        roleA: '',
        roleB: '',
        experimentFlow: '实验开始后，你将先完成测试题和测试轮，用来熟悉页面与操作方式。测试轮不计入绩效。随后进入正式任务，共 3 个工作段。每个工作段前会先阅读提示材料；工作段结束后需要完成对应问卷，并在休息后进入下一段。',
        manual: '',
        ai_upgrade: '正式任务中，AI 辅助能力可能会在不同阶段发生变化。请以页面中显示的当前 AI 状态为准。',
      side_reminder: '正式任务中，任务2会按系统安排进入队列。请在任务1与任务2之间合理分配注意力。',
      coop_narrative: '正式任务中，任务2可能包含与团队协作相关的信息。请正常阅读并完成对应判断。',
      aiUpgradeBreakNotice: '下一阶段起，AI 辅助功能已升级，你可以截图或粘贴图片，并使用更强模型辅助分析。',
      aiUpgradeWorkspaceNotice: '',
    };
    const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const blocks = Object.fromEntries(
      Object.entries(defaults).map(([key, fallback]) => [
        key,
        typeof raw[key] === 'string'
          ? String(raw[key]).replace(
              '下一阶段起，AI 辅助功能已升级，您可以上传图片并使用更强模型辅助分析。',
              '下一阶段起，AI 辅助功能已升级，你可以截图或粘贴图片，并使用更强模型辅助分析。',
            )
          : fallback,
      ]),
    ) as typeof defaults;
    return {
      ...blocks,
      activeModeText: blocks[experimentMode as keyof typeof blocks] ?? '',
    };
  }

  private getRemainingSeconds(endsAt?: Date | null) {
    if (!endsAt) return null;
    return Math.max(0, Math.ceil((endsAt.getTime() - Date.now()) / 1000));
  }

  private gateAt(task: TaskAssignment, submitted: Date) {
    return task.bReviewCompletedAt ? new Date(Math.max(+task.bReviewCompletedAt, +submitted)) : null;
  }

  // Caller owns both the session clock and draft locks. Snapshot before accepting a later revision.
  private evidence13(task:TaskAssignment,session:Session,...keys:string[]) {
    if (!(session.experimentSnapshot as any)?.meeting13) return {};
    const evidence={...((task.meeting13Evidence ?? {}) as Prisma.JsonObject)};
    for(const key of keys) if(!evidence[key]) evidence[key]={
      capturedAt:new Date().toISOString(),revision:readDraftVersions(task.draftVersions)['B:main']?.revision??0,draft:task.bDraft,
    };
    return {meeting13Evidence:evidence as Prisma.InputJsonObject};
  }
  private async captureReview(tx: Prisma.TransactionClient, task: TaskAssignment, session:Session, states: SessionSegmentState[], participantId?: string | null) {
    if (task.bReviewCompletedAt || !participantId || task.bCompletedAt) return;
    const review = bReview(task, states);
    if (!review?.bReviewThresholdAt) return;
    const data = { bReviewCompletedAt: review.bReviewThresholdAt, bCanSubmitAt: review.bCorrectedCanSubmitAt,
      ...this.evidence13(task,session,'review',...(review.bCorrectedCanSubmitAt?['pre_unlock']:[])) };
    const changed = await tx.taskAssignment.updateMany({ where: { id: task.id, bReviewCompletedAt: null }, data });
    if (!changed.count) return;
    Object.assign(task, data);
    await tx.taskSnapshot.create({ data: {
      sessionId: task.sessionId, taskAssignmentId: task.id, participantId,
      snapshotType: 'b_five_minute_snapshot', scope: 'mainline', role: 'B', section: 'main',
      segmentIndex: review.bReviewSegmentIndex, takenReason: 'b_effective_work_300s', schemaVersion: 2,
      label: `5分钟快照 ${review.bReviewThresholdAt.toISOString()}`,
      createdAt: new Date(),
      payload: { bDraft: task.bDraft, bFeedbackDraft: task.bFeedbackDraft,
        targetAt: review.bReviewThresholdAt.toISOString(), bTimingVersion: reviewVersion },
    } });
  }

  private isBAccessReady(session: Session, task?: TaskAssignment, now = new Date()) {
    return Boolean(session.status === 'IN_PROGRESS' && session.runtimePhase === 'FORMAL_WORK' && session.currentSegmentEnds && session.currentSegmentEnds > now
      && task?.phase === 'FORMAL' && task.bSequenceIndex !== null && !task.bCompletedAt && !task.frozenAt
      && task.aSubmittedAt && task.aSubmittedAt <= now && task.aUnlockedForBAt
      && task.bReviewCompletedAt && task.bReviewCompletedAt <= now && task.bCanSubmitAt && task.bCanSubmitAt <= now);
  }

  private assertBAccessReady(session: Session, task: TaskAssignment, action: string) {
    if (!this.isBAccessReady(session, task)) {
      throw new BadRequestException(`正式工作期间，A 已提交且 B 累计工作满 5 分钟后才能${action}`);
    }
  }

  private async getPracticeTimerEndsAt(sessionId: string, participantId: string) {
    const row = await this.prisma.taskProgress.findFirst({
      where: { sessionId, participantId, stage: 'practice_timer_started' },
      orderBy: { createdAt: 'desc' },
    });
    return this.practiceTimerEndsAt(row?.payload);
  }

  private practiceTimerEndsAt(payload: unknown) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const raw = (payload as Record<string, unknown>).endsAt;
    if (typeof raw !== 'string') return null;
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private computeRemainingSeconds(endsAt?: Date | null) {
    if (!endsAt) return 0;
    return Math.max(0, Math.ceil((endsAt.getTime() - Date.now()) / 1000));
  }

  private async snapshotTaskSection(
    tx: Prisma.TransactionClient,
    sessionId: string,
    taskId: string,
    snapshot: {
      snapshotType: string;
      scope: string;
      role: string;
      section: string;
      segmentIndex: number;
      takenReason: string;
      label: string;
      payload: Prisma.InputJsonValue | null;
    },
  ) {
    await tx.taskSnapshot.create({
      data: {
        sessionId,
        taskAssignmentId: taskId,
        snapshotType: snapshot.snapshotType,
        scope: snapshot.scope,
        role: snapshot.role,
        section: snapshot.section,
        segmentIndex: snapshot.segmentIndex,
        takenReason: snapshot.takenReason,
        label: snapshot.label,
        payload: snapshot.payload ?? Prisma.JsonNull,
      } as Prisma.TaskSnapshotUncheckedCreateInput,
    });
  }

  private async restoreTaskDraftsFromLatestFreeze(
    tx: Prisma.TransactionClient,
    sessionId: string,
    taskId: string,
    segmentIndex: number,
  ) {
    const latestSnapshots = (await tx.taskSnapshot.findMany({
      where: {
        sessionId,
        taskAssignmentId: taskId,
        snapshotType: 'work_segment_freeze',
      },
      orderBy: { createdAt: 'desc' },
      take: 3,
    })) as SnapshotRecord[];
    if (latestSnapshots.length === 0) return;

    const data: Prisma.TaskAssignmentUpdateInput = {};
    for (const snapshot of latestSnapshots) {
      if (snapshot.role === 'A' && snapshot.section === 'main') data.aDraft = this.toDraftValue(snapshot.payload);
      if (snapshot.role === 'B' && snapshot.section === 'main') data.bDraft = this.toDraftValue(snapshot.payload);
      if (snapshot.role === 'B' && snapshot.section === 'feedback') {
        data.bFeedbackDraft = this.toDraftValue(snapshot.payload);
      }
    }
    await tx.taskAssignment.update({
      where: { id: taskId },
      data,
    });

    await tx.taskSnapshot.create({
      data: {
        sessionId,
        taskAssignmentId: taskId,
        snapshotType: 'restored_from_freeze',
        scope: 'mainline',
        segmentIndex,
        restoreSourceSnapshotId: latestSnapshots[0].id,
        takenReason: 'segment_resume_after_break',
        label: `恢复自冻结快照 ${latestSnapshots[0].createdAt.toISOString()}`,
        payload: {
          restoredSections: latestSnapshots.map((snapshot) => ({
            id: snapshot.id,
            role: snapshot.role,
            section: snapshot.section,
          })),
        } as Prisma.InputJsonValue,
      } as Prisma.TaskSnapshotUncheckedCreateInput,
    });
  }

  private toDraftValue(payload: Prisma.JsonValue) {
    return payload === null ? Prisma.JsonNull : (payload as Prisma.InputJsonValue);
  }

  private pickDraftPayload(task: TaskAssignment, selector: DraftSelector) {
    if (selector.role === ParticipantRole.A) return task.aDraft;
    if (selector.section === 'feedback') return task.bFeedbackDraft;
    return task.bDraft;
  }

  private serializeCompany(
    company: Record<string, unknown>,
    assignedRole?: ParticipantRole | null,
    fallbackCompany?: Record<string, unknown> | null,
    allowAMaterials = false,
  ) {
    const usingFallback = !this.hasUsableMaterials(company) && fallbackCompany && this.hasUsableMaterials(fallbackCompany);
    const sourceCompany = usingFallback ? fallbackCompany : company;
    const sourceCompanyId = String(sourceCompany.id);
    const profile = sourceCompany.researchProfile as Record<string, unknown> | undefined;
    const materials = normalizeMaterials(sourceCompany.materials)
      .filter((item) => !this.isResearchOnlyMaterial(item))
      .filter((item) => this.isVisibleToRole(item, assignedRole))
      .map((item) => assignedRole === 'B' && item.metadata?.participantRole === 'A' && !allowAMaterials
        ? { id: item.id, displayName: item.displayName, kind: item.kind, metadata: { participantRole: 'A' }, url: '' }
        : ({
        ...item,
        url: buildMaterialPublicUrl(sourceCompanyId, item.storageKey),
      }));
    return {
      id: String(company.id),
      name: String(company.name ?? ''),
      roundLabel: String(company.roundLabel ?? ''),
      sector: String(company.sector ?? ''),
      usage: String(company.usage ?? 'formal'),
      tags: Array.isArray(company.tags) ? company.tags : [],
      summary: String(company.summary ?? ''),
      materials,
      researchProfile: assignedRole === 'B' ? { alias: profile?.alias, companyCode: profile?.companyCode, industry: profile?.industry } : profile ?? null,
      autoFillSourceMaterialId: usingFallback
        ? sourceCompany.autoFillSourceMaterialId ?? null
        : company.autoFillSourceMaterialId ?? null,
    };
  }

  private hasUsableMaterials(company: Record<string, unknown>) {
    const materials = normalizeMaterials(company.materials);
    return materials.length > 0 && materials.every((item) => Boolean(item.storageKey));
  }

  private isResearchOnlyMaterial(item: {
    displayName?: string;
    sourceFilename?: string;
    metadata?: Record<string, unknown>;
  }) {
    if (item.metadata?.audience === 'research') return true;
    const joined = `${item.displayName ?? ''} ${item.sourceFilename ?? ''}`;
    return joined.includes('研究者用') || joined.includes('信息点记录');
  }

  private isVisibleToRole(
    item: {
      metadata?: Record<string, unknown>;
    },
    assignedRole?: ParticipantRole | null,
  ) {
    const participantRole = item.metadata?.participantRole;
    if (!assignedRole) return true;
    if (assignedRole === ParticipantRole.B && participantRole === ParticipantRole.A) return true;
    if (participantRole === undefined || participantRole === null || participantRole === 'shared') return true;
    return participantRole === assignedRole;
  }

  private getSessionStream(sessionCode: string) {
    let stream = this.sessionStreams.get(sessionCode);
    if (!stream) {
      stream = new Subject<SessionStreamEnvelope>();
      this.sessionStreams.set(sessionCode, stream);
    }
    return stream;
  }

  private emitSessionEvent(sessionCode: string, event: SessionStreamEnvelope) {
    const envelope = {
      ...event,
      id: this.issueSessionEventId(),
      retry: 1000,
    };
    const cached = this.sessionEventCache.get(sessionCode) ?? [];
    cached.push(envelope);
    this.sessionEventCache.set(sessionCode, cached.slice(-100));
    this.getSessionStream(sessionCode).next(envelope);
  }

  private issueSessionEventId() {
    const nextId = `${this.streamInstanceId}:${this.nextSessionEventId}`;
    this.nextSessionEventId += 1;
    return nextId;
  }

  private getReplayEvents(sessionCode: string, lastEventId?: string) {
    if (!lastEventId) return [];
    const [instanceId, sequence] = lastEventId.split(':');
    if (instanceId !== this.streamInstanceId) return [];
    const lastSeen = Number(sequence);
    if (!Number.isFinite(lastSeen)) return [];
    const cached = this.sessionEventCache.get(sessionCode) ?? [];
    return cached.filter((event) => {
      const eventId = Number(event.id?.split(':')[1]);
      return Number.isFinite(eventId) && eventId > lastSeen;
    });
  }

  private emitRuntimeInvalidated(sessionCode: string) {
    this.emitSessionEvent(sessionCode, {
      type: 'runtime_invalidated',
      data: { at: new Date().toISOString() },
    });
  }

  private buildActiveQuestionnaire(
    session: RuntimeSession,
    config: RuntimeConfig,
    role: ParticipantRole,
    participantId: string,
  ) {
    if (!config.activeQuestionnaireTemplate) return null;
    if (session.status === SessionStatus.TERMINATED &&
      (session.experimentSnapshot as {presenceVersion?: string} | null)?.presenceVersion &&
      !session.segmentStates?.some(s => s.phase === 'FORMAL' && s.startedAt)) return null;
    if (session.runtimePhase === RuntimePhase.FORMAL_BREAK) {
      const segmentIndex = session.currentSegmentIndex;
      return {
        kind: 'segment_survey' as const,
        segmentIndex,
        questionnaire: this.buildFormalQuestionnaire(session, config.activeQuestionnaireTemplate, 'segment_survey', {
          mode: session.experimentMode,
          role,
          participantId,
          segmentIndex,
          workSegment: this.workSegmentBeforeQuestionnaire(segmentIndex),
        }),
      };
    }
    if (session.runtimePhase === RuntimePhase.END) {
      if (!this.hasSubmittedQuestionnaire(session, participantId, 6)) {
        return {
          kind: 'segment_survey' as const,
          segmentIndex: 6,
          questionnaire: this.buildFormalQuestionnaire(session, config.activeQuestionnaireTemplate, 'segment_survey', {
            mode: session.experimentMode,
            role,
            participantId,
            segmentIndex: 6,
            workSegment: 3,
          }),
        };
      }
      if (!this.hasSubmittedQuestionnaire(session, participantId, 99)) {
        return {
          kind: 'post_survey' as const,
          segmentIndex: 99,
          questionnaire: this.buildFormalQuestionnaire(session, config.activeQuestionnaireTemplate, 'post_survey', {
            mode: session.experimentMode,
            role,
            participantId,
            segmentIndex: 99,
            workSegment: null,
          }),
        };
      }
    }
    return null;
  }

  private hasSubmittedQuestionnaire(session: RuntimeSession, participantId: string, segmentIndex: number) {
    return session.questionnaireAnswers.some(
      (answer) =>
        answer.participantId === participantId &&
        answer.phase === ExperimentPhase.FORMAL &&
        answer.segmentIndex === segmentIndex,
    );
  }

  private workSegmentBeforeQuestionnaire(segmentIndex: number) {
    if (segmentIndex === 2) return 1;
    if (segmentIndex === 4) return 2;
    if (segmentIndex === 6) return 3;
    return null;
  }

  private buildFormalQuestionnaire(
    session: RuntimeSession,
    template: QuestionnaireTemplate,
    kind: FormalQuestionnaireKind,
    context: { mode: string; role: ParticipantRole; participantId: string; segmentIndex: number; workSegment: number | null },
  ) {
    const root = this.normalizeFormalTemplate(template.items);
    const displayContext = this.buildQuestionnaireDisplayContext(session, context.participantId, context.workSegment);
    const sections =
      kind === 'segment_survey'
        ? [{
            title: root.segmentSurvey.title,
            description: root.segmentSurvey.description,
            items: root.segmentSurvey.items.filter((item: any) => !item.code.startsWith('SEG-AI-') || displayContext.usedTask1AiInSegment),
          }]
        : this.buildPostSurveySections(root, context.role, displayContext, `${session.id}:${context.participantId}`);
    const items = sections.flatMap((section) => section.items);
    return {
      id: template.id,
      title: kind === 'segment_survey' ? `第 ${context.workSegment ?? ''} 段工作回顾` : root.postSurvey.title,
      kind,
      templateVersion: root.version,
      experimentMode: context.mode,
      role: context.role,
      segmentIndex: context.segmentIndex,
      workSegment: context.workSegment,
      displayContext,
      displayedItemCodes: items.map((item: any) => item.code),
      sections,
      items,
    };
  }

  private buildPostSurveySections(root: any, role: ParticipantRole, display: ReturnType<ExperimentService['buildQuestionnaireDisplayContext']>, shuffleKey: string) {
    const sections = root.postSurvey.commonSections.map((section: any) => ({ ...section, items: [...section.items] }));
    const roleSection = { ...root.postSurvey.roleSpecific[role], items: [...root.postSurvey.roleSpecific[role].items] };
    const sectionWith = (code: string) => sections.find((section: any) => section.items.some((item: any) => item.code === code));
    const cooperationSection = sectionWith('POST-COMP-02');
    const aiSection = sectionWith('POST-AI-01');
    const aiChangeSection = sectionWith('POST-AICHG-01');
    const strategySection = sectionWith('POST-STR-02');
    const sideTaskSection = sectionWith('MC2-02') ?? sectionWith('MC2-01');
    const onlineSelfReportSection = sectionWith('POST-INT-01') ?? sectionWith('POST-ONLINE-01');
    const narrativeSection = sectionWith('MC3-02');
    const imageSection = sectionWith('MC1-03');
    const techSection = sectionWith('POST-TECH-01');
    const demographicSection = sectionWith('DEMO-01');
    const paymentSection = sectionWith('POST-PAY-02');

    if (role === ParticipantRole.A) {
      roleSection.items = roleSection.items.filter((item: any) => {
        if (item.code === 'POST-A-02') return display.usedHandoffMemo;
        if (item.code === 'POST-A-04') return display.receivedFeedback;
        return true;
      });
    } else {
      roleSection.items = roleSection.items.filter((item: any) => {
        if (item.code === 'POST-B-02A') return !display.aiAvailable;
        if (item.code === 'POST-B-02B') return display.aiAvailable;
        if (item.code === 'POST-B-03') return display.usedHandoffMemo;
        if (item.code === 'POST-B-04') return display.viewedAMaterials;
        if (item.code === 'POST-B-05') return display.sentFeedback;
        return true;
      });
    }

    const result = [cooperationSection, roleSection];
    if (display.aiAvailable && display.usedTask1AiOverall && aiSection) {
      aiSection.items = aiSection.items.filter((item: any) => item.code !== 'POST-AI-04' || (display.advancedAi && display.uploadedAiImage));
      result.push(aiSection);
    }
    if (aiChangeSection) aiChangeSection.items = aiChangeSection.items.filter((item: any) => item.code === 'POST-AICHG-03A' ? role === ParticipantRole.A : item.code === 'POST-AICHG-03B' ? role === ParticipantRole.B : true);
    if (strategySection) strategySection.items = strategySection.items.filter((item: any) => item.code === 'POST-STRATEGY-01A' ? !display.aiAvailable : item.code === 'POST-STRATEGY-01B' ? display.aiAvailable : true);
    const narrativeItem = narrativeSection?.items.find((item: any) => item.code === 'MC3-02');
    if (narrativeItem) narrativeItem.options = this.deterministicOptionOrder(narrativeItem.options, shuffleKey);
    if (display.aiAvailable && imageSection) result.push(imageSection);
    if (techSection) techSection.items = techSection.items.filter((item: any) => item.code === 'POST-TECH-02' ? display.aiAvailable : item.code === 'POST-TECH-04' ? role === ParticipantRole.B : true);
    result.push(aiChangeSection, strategySection, sideTaskSection, narrativeSection, techSection, demographicSection, onlineSelfReportSection, paymentSection);
    return result.filter((section: any) => section?.items?.length);
  }

  private questionnaireItemVisible(item: any, answers: Record<string, unknown>) {
    if (!item?.showIf) return true;
    return String(answers[item.showIf.code] ?? '') === String(item.showIf.equals ?? '');
  }

  private buildQuestionnaireDisplayContext(session: RuntimeSession, participantId: string, workSegment: number | null) {
    const snapshot = this.parseExperimentSnapshot(session.experimentSnapshot);
    const condition = session.experimentCondition ?? snapshot?.experimentCondition ?? null;
    const aiAvailable = snapshot?.aiEnabled !== false;
    const advancedAi = ['A2', 'A5', 'A6'].includes(String(condition));
    const task1Ai = (session.aiMessages ?? []).filter((message) =>
      message.participantId === participantId &&
      message.contextType === 'main' &&
      message.phase === ExperimentPhase.FORMAL &&
      message.messageRole === 'user',
    );
    const hasText = (value: Prisma.JsonValue | null | undefined, key: string) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      return String((value as Record<string, unknown>)[key] ?? '').trim().length > 0;
    };
    return {
      experimentCondition: condition,
      aiAvailable,
      advancedAi,
      usedTask1AiInSegment: aiAvailable && workSegment !== null && task1Ai.some((message) => message.segmentIndex === (workSegment * 2) - 1),
      usedTask1AiOverall: aiAvailable && task1Ai.length > 0,
      uploadedAiImage: task1Ai.some((message) => Array.isArray(message.attachments) && message.attachments.length > 0),
      usedHandoffMemo: session.tasks.some((task) => hasText(task.aDraft, 'handoffMemo')),
      viewedAMaterials: session.tasks.some((task) => Boolean(task.bViewedAMaterialsAt)),
      sentFeedback: session.tasks.some((task) => hasText(task.bFeedbackDraft, 'q1') && (task.bFeedbackDraft as Record<string, unknown>).q1 === '是'),
      receivedFeedback: session.tasks.some((task) => hasText(task.bFeedbackDraft, 'q1') && (task.bFeedbackDraft as Record<string, unknown>).q1 === '是'),
    };
  }

  private deterministicOptionOrder(options: string[], key: string) {
    if (!Array.isArray(options) || options.length < 2) return options;
    const fixed: string[] = options.filter((option) => option === '没有印象' || option === '没有印象或记不清。');
    const shuffled = options.filter((option) => !fixed.includes(option)).map((option, index) => ({
      option,
      score: Array.from(`${key}:${index}:${option}`).reduce((sum, char) => ((sum * 31) + char.charCodeAt(0)) >>> 0, 2166136261),
    })).sort((a, b) => a.score - b.score).map((entry) => entry.option);
    return [...shuffled, ...fixed];
  }

  private maskPhone(phone?: string | null) {
    const value = String(phone ?? '').trim();
    if (value.length < 7) return value || null;
    return `${value.slice(0, 3)}****${value.slice(-4)}`;
  }

  private normalizeFormalTemplate(value: unknown) {
    const root =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : (formalQuestionnaireTemplateJson() as Record<string, unknown>);
    if (!root.segmentSurvey || !root.postSurvey) {
      return formalQuestionnaireTemplateJson() as unknown as typeof import('../questionnaire/three-chapter-v1-1').formalQuestionnaireTemplate;
    }
    return root as unknown as typeof import('../questionnaire/three-chapter-v1-1').formalQuestionnaireTemplate;
  }

  private normalizeQuestionnaireItems(value: unknown) {
    if (!Array.isArray(value)) return [];
    return value
      .map((item, index) => {
        const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        const options = Array.isArray(row.options) ? row.options.map((option) => String(option)).filter(Boolean) : [];
        return {
          id: String(row.id ?? `q${index + 1}`),
          prompt: String(row.prompt ?? ''),
          options,
          correctOption: row.correctOption ? String(row.correctOption) : '',
        };
      })
      .filter((item) => item.prompt && item.options.length >= 2);
  }

  private resolvePracticeQuizPassCount(configuredPassCount: number, totalItems: number) {
    if (totalItems <= 0) return 0;
    if (!configuredPassCount || configuredPassCount < 1) return totalItems;
    return Math.min(configuredPassCount, totalItems);
  }

  private async getPracticeTutorialState(sessionId: string, participantId: string) {
    const progressRows = await this.prisma.taskProgress.findMany({
      where: {
        sessionId,
        participantId,
        stage: { in: ['practice_tutorial_step_completed', 'practice_tutorial_completed'] },
      },
      orderBy: { createdAt: 'asc' },
    });
    const completedSteps = progressRows
      .filter((row) => row.stage === 'practice_tutorial_step_completed')
      .map((row) => {
        const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {};
        return typeof payload.stepKey === 'string' ? payload.stepKey : null;
      })
      .filter((step): step is string => Boolean(step));

    return {
      steps: [...PRACTICE_TUTORIAL_STEPS],
      completedSteps: Array.from(new Set(completedSteps)),
      completed: progressRows.some((row) => row.stage === 'practice_tutorial_completed'),
    };
  }

  private async getIntegrityContext(sessionCode: string, participantId: string) {
    const session = await this.prisma.session.findUnique({
      where: { code: sessionCode },
      include: { pairings: true },
    });
    if (!session) throw new NotFoundException(`Session ${sessionCode} not found`);
    const pairing = session.pairings[0];
    if (!pairing) throw new BadRequestException('Session pairing record is missing');
    const role = pairing.participantAId === participantId
      ? ParticipantRole.A
      : pairing.participantBId === participantId
        ? ParticipantRole.B
        : null;
    if (!role) throw new BadRequestException('Participant does not belong to this session');
    return { session, pairing, role, config: this.onlineIntegrityConfig(session.experimentSnapshot) };
  }

  private onlineIntegrityConfig(snapshotValue: unknown): OnlineIntegrityConfigSnapshot {
    const snapshot = this.parseExperimentSnapshot(snapshotValue)?.onlineIntegrity;
    return {
      enabled: snapshot?.enabled ?? true,
      idlePromptSeconds: snapshot?.idlePromptSeconds ?? 120,
      idleConfirmationGraceSeconds: snapshot?.idleConfirmationGraceSeconds ?? 20,
      heartbeatIntervalSeconds: snapshot?.heartbeatIntervalSeconds ?? 10,
      connectionLostGraceSeconds: snapshot?.connectionLostGraceSeconds ?? 30,
      dropoutTimeoutSeconds: snapshot?.dropoutTimeoutSeconds ?? 180,
      offscreenViolationSeconds: snapshot?.offscreenViolationSeconds ?? 2,
      fullscreenRequired: snapshot?.fullscreenRequired ?? true,
      authorizedDialogMaxSeconds: snapshot?.authorizedDialogMaxSeconds ?? 60,
      pasteAfterOffscreenWindowSeconds: snapshot?.pasteAfterOffscreenWindowSeconds ?? 30,
    };
  }

  private async sweepOnlineIntegrityStates() {
    const sessions = await this.prisma.session.findMany({
      where: { runtimePhase: RuntimePhase.FORMAL_WORK },
      select: { id: true, experimentSnapshot: true },
    });
    const now = new Date();
    for (const session of sessions) {
      const config = this.onlineIntegrityConfig(session.experimentSnapshot);
      if (config.enabled) await this.evaluateConnectionStates(session.id, config, now);
    }
  }

  private safeClientTime(value: unknown, serverNow: Date) {
    if (typeof value !== 'string') return null;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    if (Math.abs(parsed.getTime() - serverNow.getTime()) > 24 * 60 * 60 * 1000) return null;
    return parsed;
  }

  private async ensureIntegrityState(
    sessionId: string,
    participantId: string,
    role: ParticipantRole,
    now: Date,
  ) {
    try {
      return await this.prisma.participantIntegrityState.upsert({
        where: { sessionId_participantId: { sessionId, participantId } },
        update: {},
        create: { sessionId, participantId, role, lastHeartbeatAt: now, lastValidActivityAt: now },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.prisma.participantIntegrityState.findUniqueOrThrow({
          where: { sessionId_participantId: { sessionId, participantId } },
        });
      }
      throw error;
    }
  }

  private async closeOpenIntegrityInterval(
    stateId: string,
    intervalType: string,
    endedAt: Date,
    endReason: string,
    intervalId?: string,
    config?: OnlineIntegrityConfigSnapshot,
  ) {
    const interval = await this.prisma.onlineIntegrityInterval.findFirst({
      where: { integrityStateId: stateId, intervalType, endedAt: null, ...(intervalId ? { id: intervalId } : {}) },
      orderBy: { startedAt: 'desc' },
    });
    if (!interval) return null;
    const durationMs = Math.max(0, endedAt.getTime() - interval.startedAt.getTime());
    const metadata = interval.metadata && typeof interval.metadata === 'object' && !Array.isArray(interval.metadata)
      ? interval.metadata as Record<string, unknown> : {};
    const authorizedDialog = Boolean(metadata.authorizedDialog)
      && durationMs <= (config?.authorizedDialogMaxSeconds ?? 60) * 1000;
    const isViolation = intervalType === 'INACTIVITY'
      || (intervalType === 'OFFSCREEN'
        && !authorizedDialog
        && durationMs > (config?.offscreenViolationSeconds ?? 2) * 1000);
    const wonClose = await this.prisma.onlineIntegrityInterval.updateMany({
      where: { id: interval.id, endedAt: null },
      data: {
        endedAt,
        durationMs,
        isViolation,
        endReason,
        openIntervalKey: null,
        ...(intervalType === 'INACTIVITY' ? { invalidEndedAt: endedAt } : {}),
      },
    });
    if (wonClose.count === 0) return null;
    const stateUpdate: Prisma.ParticipantIntegrityStateUpdateInput = {
      currentState: 'ACTIVE',
      stateStartedAt: endedAt,
      ...(intervalType === 'INACTIVITY' ? { inactivityTotalMs: { increment: durationMs } } : {}),
      ...(intervalType === 'OFFSCREEN' ? { offscreenTotalMs: { increment: durationMs } } : {}),
      ...(intervalType === 'DISCONNECT' ? { disconnectTotalMs: { increment: durationMs } } : {}),
      ...(intervalType === 'OFFSCREEN' && isViolation
        ? { hasOffscreenViolation: true, offscreenViolationCount: { increment: 1 } }
        : {}),
    };
    await this.prisma.participantIntegrityState.update({ where: { id: stateId }, data: stateUpdate });
    await this.refreshIntegrityCurrentState(stateId, endedAt);
    return this.prisma.onlineIntegrityInterval.findUnique({ where: { id: interval.id } });
  }

  private async refreshIntegrityCurrentState(stateId: string, now: Date) {
    const state = await this.prisma.participantIntegrityState.findUnique({ where: { id: stateId } });
    if (!state || state.hasFormalDropout) return;
    const open = await this.prisma.onlineIntegrityInterval.findMany({ where: { integrityStateId: stateId, endedAt: null } });
    const currentState = open.some((item) => item.intervalType === 'DISCONNECT')
      ? 'DISCONNECTED'
      : open.some((item) => item.intervalType === 'OFFSCREEN')
        ? 'OFFSCREEN'
        : open.some((item) => item.intervalType === 'INACTIVITY')
          ? 'INACTIVITY'
          : 'ACTIVE';
    if (state.currentState !== currentState) {
      await this.prisma.participantIntegrityState.update({ where: { id: stateId }, data: { currentState, stateStartedAt: now } });
    }
  }

  private async evaluateConnectionStates(sessionId: string, config: OnlineIntegrityConfigSnapshot, now: Date) {
    const states = await this.prisma.participantIntegrityState.findMany({ where: { sessionId } });
    for (const state of states) {
      if (!state.lastHeartbeatAt || state.hasFormalDropout) continue;
      const elapsedMs = now.getTime() - state.lastHeartbeatAt.getTime();
      if (elapsedMs > config.connectionLostGraceSeconds * 1000) {
        const existing = await this.prisma.onlineIntegrityInterval.findFirst({
          where: { integrityStateId: state.id, intervalType: 'DISCONNECT', endedAt: null },
        });
        if (!existing) {
          const startedAt = new Date(state.lastHeartbeatAt.getTime() + config.connectionLostGraceSeconds * 1000);
          await this.closeOpenIntegrityInterval(
            state.id,
            'OFFSCREEN',
            startedAt,
            'superseded_by_disconnect',
            undefined,
            config,
          );
          let createdDisconnect = false;
          try {
            await this.prisma.onlineIntegrityInterval.create({
              data: {
                sessionId,
                participantId: state.participantId,
                integrityStateId: state.id,
                role: state.role,
                intervalType: 'DISCONNECT',
                startedAt,
                triggerReason: 'heartbeat_grace_exceeded',
                openIntervalKey: `${state.id}:DISCONNECT`,
              },
            });
            createdDisconnect = true;
          } catch (error) {
            if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
          }
          if (createdDisconnect) {
            await this.prisma.participantIntegrityState.update({
              where: { id: state.id },
              data: { currentState: 'DISCONNECTED', stateStartedAt: startedAt, hasConnectionLoss: true, disconnectIntervalCount: { increment: 1 } },
            });
          }
        }
      }
      if (elapsedMs > config.dropoutTimeoutSeconds * 1000) {
        await this.markFormalDropout(state.id, sessionId, state.participantId, state.role, 'heartbeat_timeout', now);
      }
    }
  }

  private async markFormalDropout(
    stateId: string,
    sessionId: string,
    participantId: string,
    role: ParticipantRole,
    reason: string,
    now: Date,
  ) {
    const updated = await this.prisma.participantIntegrityState.updateMany({
      where: { id: stateId, hasFormalDropout: false },
      data: { hasFormalDropout: true, formalDropoutAt: now, formalDropoutReason: reason, currentState: 'DROPPED', stateStartedAt: now },
    });
    if (updated.count === 0) return;
    const open = await this.prisma.onlineIntegrityInterval.findMany({ where: { integrityStateId: stateId, endedAt: null } });
    for (const interval of open) {
      await this.closeOpenIntegrityInterval(stateId, interval.intervalType, now, 'formal_dropout');
    }
    await this.prisma.participantIntegrityState.update({
      where: { id: stateId },
      data: { hasFormalDropout: true, formalDropoutAt: now, formalDropoutReason: reason, currentState: 'DROPPED', stateStartedAt: now },
    });
    await this.prisma.experimentEvent.create({
      data: { sessionId, participantId, role, eventType: 'formal_dropout_confirmed', phase: ExperimentPhase.FORMAL, serverTime: now, payload: { reason } },
    });
    if (role === ParticipantRole.A) {
      await this.prisma.$transaction(async (tx) => {
        const activeSession = await tx.session.findUniqueOrThrow({
          where: { id: sessionId },
          select: { id: true, currentSegmentIndex: true, experimentSnapshot: true },
        });
        await tx.session.update({
          where: { id: sessionId },
          data: { status: SessionStatus.TERMINATED, runtimePhase: RuntimePhase.END },
        });
        await tx.sessionSegmentState.updateMany({
          where: {
            sessionId,
            phase: ExperimentPhase.FORMAL,
            segmentIndex: activeSession.currentSegmentIndex,
            type: SegmentType.WORK,
            completedAt: null,
          },
          data: { completedAt: now },
        });
        await this.closeSessionIntegrityIntervals(tx, activeSession, now, 'team_terminated_after_role_a_dropout');
        await tx.experimentEvent.create({
          data: { sessionId, participantId, role, eventType: 'team_early_termination_started', phase: ExperimentPhase.FORMAL, serverTime: now, payload: { reason: 'role_a_formal_dropout' } },
        });
        await tx.experimentEvent.create({
          data: { sessionId, participantId, role, eventType: 'team_early_termination_completed', phase: ExperimentPhase.FORMAL, serverTime: now, payload: { survivorRole: 'B', survivorCanContinue: false } },
        });
      });
    }
    const session = await this.prisma.session.findUnique({ where: { id: sessionId }, select: { code: true } });
    if (session) {
      this.emitSessionEvent(session.code, { type: 'participant_formal_dropout', data: { participantId, role, reason } });
      this.emitRuntimeInvalidated(session.code);
    }
  }

  private integrityOutcome(
    role: ParticipantRole,
    participantId: string,
    states: Array<{ participantId: string; role: ParticipantRole; hasFormalDropout: boolean }>,
  ) {
    const self = states.find((state) => state.participantId === participantId);
    const partner = states.find((state) => state.participantId !== participantId);
    if (self?.hasFormalDropout) return 'SELF_DROPPED';
    if (role === ParticipantRole.B && partner?.role === ParticipantRole.A && partner.hasFormalDropout) return 'STOP_AFTER_A_DROPOUT';
    if (role === ParticipantRole.A && partner?.role === ParticipantRole.B && partner.hasFormalDropout) return 'CONTINUE_AFTER_B_DROPOUT';
    return 'ACTIVE';
  }

  private integrityQualityFlags(states: Array<{
    hasInvalidInactivity: boolean;
    hasOffscreenViolation: boolean;
    hasConnectionLoss: boolean;
    hasFormalDropout: boolean;
  }>) {
    return {
      hasAnyParticipantInvalidInactivity: states.some((state) => state.hasInvalidInactivity),
      hasAnyParticipantOffscreenViolation: states.some((state) => state.hasOffscreenViolation),
      hasAnyParticipantConnectionLoss: states.some((state) => state.hasConnectionLoss),
      hasAnyParticipantFormalDropout: states.some((state) => state.hasFormalDropout),
      sessionDataUsable: !states.some((state) => state.hasInvalidInactivity || state.hasOffscreenViolation || state.hasFormalDropout),
    };
  }

  private async assertRoleCanContinue(sessionId: string, role: ParticipantRole) {
    const pairing = await this.prisma.pairing.findFirst({ where: { sessionId } });
    if (!pairing) return;
    const selfParticipantId = role === ParticipantRole.A ? pairing.participantAId : pairing.participantBId;
    const partnerParticipantId = role === ParticipantRole.A ? pairing.participantBId : pairing.participantAId;
    const states = await this.prisma.participantIntegrityState.findMany({ where: { sessionId } });
    const self = states.find((state) => state.participantId === selfParticipantId);
    const partner = states.find((state) => state.participantId === partnerParticipantId);
    if (self?.hasFormalDropout) throw new BadRequestException('你已正式退出，不能继续修改或提交任务');
    if (role === ParticipantRole.B && partner?.role === ParticipantRole.A && partner.hasFormalDropout) {
      throw new BadRequestException('队友 A 已正式退出，本次实验不能继续');
    }
  }

  private async closeSessionIntegrityIntervals(
    tx: Prisma.TransactionClient,
    session: Pick<Session, 'id' | 'experimentSnapshot'>,
    endedAt: Date,
    endReason: string,
  ) {
    const config = this.onlineIntegrityConfig(session.experimentSnapshot);
    const intervals = await tx.onlineIntegrityInterval.findMany({ where: { sessionId: session.id, endedAt: null } });
    for (const interval of intervals) {
      const durationMs = Math.max(0, endedAt.getTime() - interval.startedAt.getTime());
      const metadata = interval.metadata && typeof interval.metadata === 'object' && !Array.isArray(interval.metadata)
        ? interval.metadata as Record<string, unknown> : {};
      const authorizedDialog = Boolean(metadata.authorizedDialog)
        && durationMs <= config.authorizedDialogMaxSeconds * 1000;
      const isViolation = interval.intervalType === 'INACTIVITY'
        || (interval.intervalType === 'OFFSCREEN' && !authorizedDialog && durationMs > config.offscreenViolationSeconds * 1000);
      const wonClose = await tx.onlineIntegrityInterval.updateMany({
        where: { id: interval.id, endedAt: null },
        data: { endedAt, durationMs, endReason, isViolation, openIntervalKey: null, ...(interval.intervalType === 'INACTIVITY' ? { invalidEndedAt: endedAt } : {}) },
      });
      if (wonClose.count === 0) continue;
      await tx.participantIntegrityState.update({
        where: { id: interval.integrityStateId },
        data: {
          currentState: 'ACTIVE',
          stateStartedAt: endedAt,
          ...(interval.intervalType === 'INACTIVITY' ? { inactivityTotalMs: { increment: durationMs } } : {}),
          ...(interval.intervalType === 'OFFSCREEN' ? { offscreenTotalMs: { increment: durationMs } } : {}),
          ...(interval.intervalType === 'DISCONNECT' ? { disconnectTotalMs: { increment: durationMs } } : {}),
          ...(interval.intervalType === 'OFFSCREEN' && isViolation ? { hasOffscreenViolation: true, offscreenViolationCount: { increment: 1 } } : {}),
        },
      });
    }
  }

  private async ensureConfig(): Promise<RuntimeConfig> {
    let config = await this.prisma.experimentConfig.findUnique({
      where: { id: 'default' },
      include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
    });

    if (!config) {
      const template = await this.prisma.questionnaireTemplate.upsert({
        where: { id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID },
        update: {
          title: '实验后问卷',
          items: formalQuestionnaireTemplateJson(),
          isActive: true,
        },
        create: {
          id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID,
          title: '实验后问卷',
          items: formalQuestionnaireTemplateJson(),
          isActive: true,
        },
      });
      const practiceTemplate = await this.prisma.questionnaireTemplate.upsert({
        where: { id: 'default-practice-quiz' },
        update: { isActive: true },
        create: {
          id: 'default-practice-quiz',
          title: '测试轮开始前测试题',
          items: [
            {
              id: 'pq1',
              prompt: '角色A完成单家公司 5 分钟时，系统会如何处理？',
              options: ['自动提交并解锁给角色B', '继续无限作答直到手动提交'],
              correctOption: '自动提交并解锁给角色B',
            },
            {
              id: 'pq2',
              prompt: '角色B在角色A信息解锁前，是否可以先看自己的材料并写草稿？',
              options: ['可以', '不可以'],
              correctOption: '可以',
            },
          ] as Prisma.InputJsonValue,
          isActive: true,
        },
      });

      config = await this.prisma.experimentConfig.create({
        data: {
          id: 'default',
          activeExperimentMode: 'manual',
          experimentModeSettings: {
            ai_upgrade: { fixedSideDispatchMode: 'continuous', fixedNarrativeGroup: 'neutral_info' },
            side_reminder: { fixedAiLevel: 'BASIC', fixedNarrativeGroup: 'neutral_info' },
            coop_narrative: { fixedAiLevel: 'BASIC', fixedSideDispatchMode: 'continuous' },
          } as Prisma.InputJsonValue,
          instructionBlocks: {
              commonTitle: '开始前，请先阅读以下提示',
              commonBody: '',
              roleA: '',
              roleB: '',
              experimentFlow: '实验开始后，你将先完成测试题和测试轮，用来熟悉页面与操作方式。测试轮不计入绩效。随后进入正式任务，共 3 个工作段。每个工作段前会先阅读提示材料；工作段结束后需要完成对应问卷，并在休息后进入下一段。',
              manual: '',
            ai_upgrade: '正式任务中，AI 辅助能力可能会在不同阶段发生变化。请以页面中显示的当前 AI 状态为准。',
            side_reminder: '正式任务中，任务2会按系统安排进入队列。请在任务1与任务2之间合理分配注意力。',
            coop_narrative: '正式任务中，任务2可能包含与团队协作相关的信息。请正常阅读并完成对应判断。',
            aiUpgradeBreakNotice: '下一阶段起，AI 辅助功能已升级，你可以截图或粘贴图片，并使用更强模型辅助分析。',
            aiUpgradeWorkspaceNotice: '',
          } as Prisma.InputJsonValue,
          practiceDurationMinutes: 5.5,
          workDurationMinutes: 20,
          breakDurationMinutes: 5,
          segmentOneAiLevel: AiLevel.BASIC,
          segmentTwoAiLevel: AiLevel.ADVANCED,
          segmentThreeAiLevel: AiLevel.ADVANCED,
          activeQuestionnaireTemplateId: template.id,
          practiceQuizTemplateId: practiceTemplate.id,
          practiceQuizPassCount: 0,
        },
        include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
      });
    } else if (config.activeQuestionnaireTemplateId !== FORMAL_QUESTIONNAIRE_TEMPLATE_ID) {
      const template = await this.prisma.questionnaireTemplate.upsert({
        where: { id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID },
        update: { title: '实验后问卷', items: formalQuestionnaireTemplateJson(), isActive: true },
        create: {
          id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID,
          title: '实验后问卷',
          items: formalQuestionnaireTemplateJson(),
          isActive: true,
        },
      });
      config = await this.prisma.experimentConfig.update({
        where: { id: config.id },
        data: { activeQuestionnaireTemplateId: template.id },
        include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
      });
    } else if (!config.practiceQuizTemplateId) {
      const practiceTemplate = await this.prisma.questionnaireTemplate.upsert({
        where: { id: 'default-practice-quiz' },
        update: { isActive: true },
        create: {
          id: 'default-practice-quiz',
          title: '测试轮开始前测试题',
          items: [
            {
              id: 'pq1',
              prompt: '角色A完成单家公司 5 分钟时，系统会如何处理？',
              options: ['自动提交并解锁给角色B', '继续无限作答直到手动提交'],
              correctOption: '自动提交并解锁给角色B',
            },
          ] as Prisma.InputJsonValue,
          isActive: true,
        },
      });
      config = await this.prisma.experimentConfig.update({
        where: { id: config.id },
        data: { practiceQuizTemplateId: practiceTemplate.id },
        include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
      });
    }

    return config;
  }
}
