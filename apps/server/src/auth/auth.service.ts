import { MEETING13, PAPER_ORDER } from '../experiment/experiment-conditions';
import { digest13, loadBank, parsePolicy, paper13 } from '../experiment/meeting13';
import { chars } from '../experiment/block-paper';
import { createHash, randomBytes } from 'crypto';
import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  AiLevel,
  ExperimentConfig,
  ExperimentPhase,
  ParticipantRole,
  Prisma,
  RuntimePhase,
  SegmentType,
  SessionStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { aiProfile } from '../ai/flash';
import { challenge, FinanceSubmission, moveWaitingFinance, storeFinance } from './finance';
import { admissionLock, admissionOptions, confirmation, currentQueue, endWait, newToken, queueState, tokenHash } from './admission';
import type { Admission } from '@prisma/client';
import { reviewVersion } from '../experiment/b-review';
import { freezeSchedule } from '../experiment/side-schedule';
import { ExperimentAuditService } from '../recording/experiment-audit.service';
import { ExperimentConditionAssignmentService } from '../experiment/experiment-condition-assignment.service';
import {
  ExperimentCondition,
  experimentConditionDefinition,
} from '../experiment/experiment-conditions';

type ExperimentMode = 'manual' | 'formal' | 'ai_upgrade' | 'side_reminder' | 'coop_narrative';
type DispatchMode = 'continuous' | 'batch';
type NarrativeGroup = 'neutral_info' | 'coop_narrative';

const NEUTRAL_INSTRUCTION_TYPES = ['neutral_1', 'neutral_2', 'neutral_3'] as const;
const COOP_INSTRUCTION_TYPES = ['complementarity', 'verification_trace', 'shared_responsibility'] as const;
type InstructionType =
  | (typeof NEUTRAL_INSTRUCTION_TYPES)[number]
  | (typeof COOP_INSTRUCTION_TYPES)[number];
type InstructionPlanSnapshot = {
  version: 'pre_segment_instruction_v2' | 'pre_segment_instruction_v3';
  durationSeconds: number;
  orderType: 'fixed_neutral_order' | 'neutral_order' | 'theme_order';
  orderValue: string;
  instructionTypes: Record<'1' | '2' | '3', InstructionType>;
  instructionTextIds: Record<'1' | '2' | '3', string>;
  instructionFamilies: Record<'1' | '2' | '3', 'neutral' | 'coop'>;
};
const FIXED_NEUTRAL_ORDER = ['neutral_1', 'neutral_2', 'neutral_3'] as InstructionType[];
const INSTRUCTION_TEXT_IDS: Record<InstructionType, string> = {
  neutral_1: 'INSTR_NEUTRAL_1_V2',
  neutral_2: 'INSTR_NEUTRAL_2_V2',
  neutral_3: 'INSTR_NEUTRAL_3_V2',
  complementarity: 'INSTR_COMPLEMENTARITY_V2',
  verification_trace: 'INSTR_VERIFICATION_TRACE_V2',
  shared_responsibility: 'INSTR_SHARED_RESPONSIBILITY_V2',
};
const THEME_TO_INSTRUCTION: Record<string, InstructionType> = {
  '互补分工': 'complementarity',
  '验证留痕': 'verification_trace',
  '共同责任': 'shared_responsibility',
};
const COOP_SUBTYPES: Record<string, string[]> = {
  '互补分工': ['C1_divided_information', 'C2_handoff_value', 'C3_integration', 'C4_complementary_roles', 'C5_redundancy_boundary'],
  '验证留痕': ['V1_source_link', 'V2_version_history', 'V3_change_log', 'V4_targeted_verification', 'V5_avoid_full_recheck'],
  '共同责任': ['S1_joint_approval', 'S2_sequential_responsibility', 'S3_role_accountability', 'S4_selective_crosscheck', 'S5_escalation_feedback'],
};

type ExperimentSnapshot = {
  meeting13?: {debugSeed?:string;blockIndex:number;bankHash:string;policy:ReturnType<typeof parsePolicy>};
  sideSchedule: ReturnType<typeof freezeSchedule>;
  handoffVersion: string;
  surveyRecordingVersion: string;
  aiConfigVersion?: string;
  experimentMode: ExperimentMode;
  experimentCondition: ExperimentCondition | null;
  experimentRunId: string | null;
  aiEnabled: boolean;
  aiCondition: 'NONE' | 'BASIC' | 'ADVANCED';
  upgradeCohort: 'early_upgrade' | 'late_upgrade' | null;
  practiceAiState: AiLevel | null;
  practiceTiming: { A: number; B: number };
  segmentAiStates: { 1: AiLevel | null; 2: AiLevel | null; 3: AiLevel | null };
  sideDispatchMode: DispatchMode;
  narrativeGroup: NarrativeGroup;
  themeOrder: string[];
  instructionPlan: InstructionPlanSnapshot;
  fixedVariables: Record<string, string>;
  onlineIntegrity: {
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
  seeds: {
    upgradeCohortSeed?: string;
    sideDispatchSeed?: string;
    narrativeSeed?: string;
    themeOrderSeed?: string;
    instructionOrderSeed?: string;
    newsOrderSeed: string;
  };
};

const THEME_LABELS = ['互补分工', '验证留痕', '共同责任'];

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: ExperimentAuditService,
    private readonly conditionAssignments: ExperimentConditionAssignmentService,
  ) {}

  // PostgreSQL still serializes admission across processes. Queue locally first
  // so waiters do not hold pool connections needed by active participants.
  private admissionTail: Promise<void> = Promise.resolve();

  async login(phone: string, identity?: FinanceSubmission, updated=true) {
    const previous = this.admissionTail;
    let release!: () => void;
    this.admissionTail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      return await this.admit(phone, identity,updated);
    } finally {
      release();
    }
  }

  private async admit(phone: string, identity: FinanceSubmission|undefined,updated:boolean) {
    if (!phone) throw new ForbiddenException('请输入手机号');
    const participant = await this.prisma.participant.findUnique({ where: { phone } });
    if (!participant) {
      throw new ForbiddenException('手机号未在被试名单中，请核对后重试');
    }
    if (!participant.isActive) {
      throw new ForbiddenException('实验暂未开始，请等待研究员通知后再进入');
    }

    const terminatedSession = await this.prisma.session.findFirst({
      where: {
        status: SessionStatus.TERMINATED,
        pairings: {
          some: {
            OR: [{ participantAId: participant.id }, { participantBId: participant.id }],
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (terminatedSession) {
      throw new ForbiddenException('本手机号对应的实验已终止，不能再次进入实验。如有疑问，请联系实验人员');
    }

    const token = newToken();
    const result = await this.prisma.$transaction(async (tx) => {
      // Pairing is a short global admission queue. READ COMMITTED takes a fresh
      // snapshot after the lock; SERIALIZABLE waiters would retain a stale snapshot.
      await admissionLock(tx);
      const active = await tx.participant.findUnique({ where: { phone }, select: { id: true, isActive: true } });
      if (!active?.isActive || active.id !== participant.id) throw new ForbiddenException('参与资格已变更');
      const { scope, active: queue, now } = await currentQueue(tx);
      const existingSession = await tx.session.findFirst({
        where: {
          status: {
            in: [
              SessionStatus.WAITING,
              SessionStatus.MATCHED,
              SessionStatus.IN_PROGRESS,
              SessionStatus.COMPLETED,
              SessionStatus.TERMINATED,
            ],
          },
          pairings: {
            some: {
              OR: [{ participantAId: participant.id }, { participantBId: participant.id }],
            },
          },
        },
        include: { pairings: true },
        orderBy: { createdAt: 'desc' },
      });

      if (existingSession) {
        if(!updated&&(existingSession.experimentSnapshot as any)?.meeting13) throw new ConflictException('实验页面已更新，请刷新本页后重新登录。');
        if (existingSession.status === SessionStatus.TERMINATED) throw new ForbiddenException('本次实验已终止');
        const where = { sessionId: existingSession.id, participantId: participant.id };
        const prior = await tx.admission.findUnique({ where: { sessionId_participantId: where } });
        if (existingSession.status === 'WAITING' && !queue.some((q) => q.id === prior?.id))
          throw new ConflictException('旧等待已结束，请联系实验负责人');
        if (prior) {
          // A heartbeat racing with takeover wins if it renewed the lease first.
          const renewed = await tx.admission.updateMany({
            where: { id: prior.id, version: prior.version, lastSeenAt: { lte: new Date(+now - 30000) } },
            data: { version: { increment: 1 }, tokenHash: tokenHash(token), lastSeenAt: now },
          });
          if (!renewed.count) {
            await tx.admission.update({ where: { id: prior.id }, data: { blocked: { increment: 1 } } });
            return { blocked: true };
          }
        }
        const access =
          prior ??
          (await tx.admission.create({
            data: {
              ...where,
              reason: 'legacy_matched',
              lastSeenAt: now,
              tokenHash: tokenHash(token),
            },
          }));
        const pairing = existingSession.pairings[0] ?? null;
        const role = pairing
          ? this.resolveAssignedRole(
              existingSession.status,
              pairing.participantAId,
              pairing.participantBId,
              participant.id,
            )
          : null;
        if (role) {
          await tx.participant.update({ where: { id: participant.id }, data: { role } });
        }
        await tx.experimentEvent.create({
          data: {
            sessionId: existingSession.id,
            participantId: participant.id,
            role,
            eventType: 'participant_login',
            payload: {
              loginType: 'reconnect_existing_session',
              sessionStatus: existingSession.status,
            } as Prisma.InputJsonValue,
          },
        });
        return {
          sessionCode: existingSession.code,
          role,
          admissionId: access.id,
          version: prior ? prior.version + 1 : 1,
        };
      }

      if(!updated) {
        const modernRun=scope.runId?await tx.experimentRun.findUnique({where:{id:scope.runId},select:{designVersion:true}}):null;
        const settings=scope.mode==='manual'?await tx.experimentConfig.findUnique({where:{id:'default'}}):null;
        if(modernRun?.designVersion===MEETING13||(settings?.experimentModeSettings as any)?.reminderPolicy)
          throw new ConflictException('实验页面已更新，请刷新本页后重新登录。');
      }
      const finance = await tx.financeConfig.findUnique({ where: { id: 'default' } });
      if (finance?.enabled && !identity) {
        return { identity: challenge(participant.id, { ...finance, fields: finance.fields as string[] }) };
      }
      const last = await tx.admission.findFirst({
        where: { participantId: participant.id, enteredAt: { not: null } },
        orderBy: { enteredAt: 'desc' },
      });
      const entry = {
        ...scope,
        participantId: participant.id,
        enteredAt: now,
        lastSeenAt: now,
        confirmAt: confirmation(now),
        attempts: (last?.attempts ?? 0) + 1,
        expirations: last?.expirations ?? 0,
        tokenHash: tokenHash(token),
      };
      const waiting = queue.find((row) => queueState(row, Date.now()) === 'online');

      if (!waiting) {
        const session = await tx.session.create({
          data: {
            code: this.generateCode(),
            status: SessionStatus.WAITING,
            runtimePhase: RuntimePhase.INSTRUCTION,
          },
        });
        await storeFinance(tx, participant.id, session.id, phone, identity);
        await tx.pairing.create({ data: { sessionId: session.id, participantAId: participant.id } });
        await tx.participant.update({ where: { id: participant.id }, data: { role: null } });
        await tx.experimentEvent.create({
          data: {
            sessionId: session.id,
            participantId: participant.id,
            eventType: 'participant_login',
            payload: { loginType: 'created_waiting_session' } as Prisma.InputJsonValue,
          },
        });
        const access = await tx.admission.create({ data: { ...entry, sessionId: session.id } });
        return { sessionCode: session.code, role: null, admissionId: access.id, version: 1 };
      }

      await storeFinance(tx, participant.id, waiting.sessionId, phone, identity);
      const access = await tx.admission.create({ data: { ...entry, sessionId: waiting.sessionId } });
      return this.pair(tx, waiting, access);
    }, admissionOptions);

    if ('blocked' in result)
      throw new ConflictException('该账号已在其他页面或设备使用。如原页面已关闭，请等待30秒后重试。');
    if ('identity' in result) return { ok: true, needsIdentity: true, identity: result.identity };
    return { ok: true, participantId: participant.id, ...result, token };
  }

  async wait(id: string, token: string, action: string) {
    return this.prisma.$transaction(async (tx) => {
      await admissionLock(tx);
      const { active, now } = await currentQueue(tx);
      const row = await tx.admission.findUnique({
        where: { id },
        include: { session: { select: { code: true } } },
      });
      if (!row || !token || row.tokenHash !== tokenHash(token)) throw new UnauthorizedException('登录已失效');
      if (row.reason) return { state: row.reason, sessionCode: row.session.code };
      if (action === 'cancel') {
        await endWait(tx, row, 'cancelled', now);
        return { state: 'cancelled' };
      }
      const self = await tx.admission.update({
        where: { id },
        data: {
          lastSeenAt: now,
          ...(action === 'confirm' && +now >= +(row.confirmAt ?? 0) ? { confirmAt: confirmation(now) } : {}),
        },
      });
      const state = queueState(self, +now);
      const peer = active.find((q) => q.id !== id && queueState(q, Date.now()) === 'online');
      if (state === 'online' && peer) {
        const matched = await this.pair(tx, peer, self);
        return { state: 'matched', sessionCode: matched.sessionCode };
      }
      return { state, now: +now, enteredAt: +self.enteredAt!, confirmAt: +self.confirmAt! };
    }, admissionOptions);
  }

  private async pair(tx: Prisma.TransactionClient, waiting: Admission, incoming: Admission) {
    const participant = { id: incoming.participantId };
    const waitingSession = await tx.session.findUniqueOrThrow({
      where: { id: waiting.sessionId },
      include: { pairings: true },
    });
    const pairing = waitingSession.pairings[0];
    if (
      !pairing ||
      pairing.participantAId === null ||
      pairing.participantBId !== null ||
      waitingSession.status !== 'WAITING' ||
      pairing.participantAId !== waiting.participantId ||
      participant.id === waiting.participantId
    ) {
      throw new Prisma.PrismaClientKnownRequestError('Session already taken', {
        code: 'P2034',
        clientVersion: '',
      });
    }

    const at = new Date();
    if ([waiting, incoming].some((row) => queueState(row, +at) !== 'online'))
      throw new ConflictException('队列状态已变化，请重试');
    if (incoming.sessionId !== waiting.sessionId) {
      await moveWaitingFinance(tx, participant.id, incoming.sessionId, waiting.sessionId);
      await tx.session.update({
        where: { id: incoming.sessionId, status: 'WAITING' },
        data: { status: 'QUEUE_ENDED' },
      });
    }
    await tx.admission.updateMany({
      where: { id: { in: [waiting.id, incoming.id] } },
      data: {
        sessionId: waiting.sessionId,
        endedAt: at,
        reason: 'matched',
      },
    });
    const roleAssignmentSeed = this.generateSeed();
    const existingParticipantId = pairing.participantAId;
    const existingIsA = this.seedToBoolean(roleAssignmentSeed);
    const participantAId = existingIsA ? existingParticipantId : participant.id;
    const participantBId = existingIsA ? participant.id : existingParticipantId;
    const roleAssignedAt = new Date();

    await tx.pairing.update({
      where: { id: pairing.id },
      data: { participantAId, participantBId },
    });
    await tx.participant.update({ where: { id: participantAId }, data: { role: ParticipantRole.A } });
    await tx.participant.update({ where: { id: participantBId }, data: { role: ParticipantRole.B } });
    await tx.session.update({
      where: { id: waitingSession.id },
      data: {
        status: SessionStatus.MATCHED,
        runtimePhase: RuntimePhase.INSTRUCTION,
        presence: { create: { data: { A: {}, B: {}, history: [] } } },
      },
    });

    await this.initializeSessionData(tx, waitingSession.id, {
      roleAssignmentMethod: 'seeded_coin_flip_after_pairing',
      roleAssignmentSeed,
      roleAssignedAt,
    });

    await tx.experimentEvent.create({
      data: {
        sessionId: waitingSession.id,
        participantId: participant.id,
        role: participantAId === participant.id ? ParticipantRole.A : ParticipantRole.B,
        eventType: 'participant_login',
        payload: { loginType: 'joined_waiting_session' } as Prisma.InputJsonValue,
      },
    });

    // Do not acquire another pool connection while this transaction owns
    // the admission lock; all waiters can already occupy the remaining pool.
    await tx.experimentEvent.createMany({
      data: [
        {
          sessionId: waitingSession.id,
          participantId: participantAId,
          role: ParticipantRole.A,
          eventType: 'role_assigned',
          payload: { role: ParticipantRole.A, roleAssignmentSeed },
        },
        {
          sessionId: waitingSession.id,
          participantId: participantBId,
          role: ParticipantRole.B,
          eventType: 'role_assigned',
          payload: { role: ParticipantRole.B, roleAssignmentSeed },
        },
      ],
    });

    return {
      admissionId: incoming.id,
      version: incoming.version,
      sessionCode: waitingSession.code,
      role: participantAId === participant.id ? ParticipantRole.A : ParticipantRole.B,
    };
  }

  private async initializeSessionData(
    tx: Prisma.TransactionClient,
    sessionId: string,
    roleAudit: {
      roleAssignmentMethod: string;
      roleAssignmentSeed: string;
      roleAssignedAt: Date;
    },
  ) {
    const config = await tx.experimentConfig.findUnique({ where: { id: 'default' } });
    const session = await tx.session.findUniqueOrThrow({ where: { id: sessionId } });
    const conditionAssignment = config?.activeExperimentMode === 'formal' && config.activeExperimentRunId
      ? await this.conditionAssignments.claimNextSlot(tx, config.activeExperimentRunId, sessionId, session.code)
      : null;
    const run13 = conditionAssignment ? await tx.experimentRun.findUniqueOrThrow({where:{id:conditionAssignment.experimentRunId}}) : null;
    const debug=config?.activeExperimentMode==='manual'?((config.experimentModeSettings??{}) as Prisma.JsonObject).reminderPolicy:null;
    const modern = run13?.designVersion === MEETING13 || !!debug;
    const prepared=run13?.designVersion===MEETING13&&conditionAssignment
      ? {blockIndex:conditionAssignment.blockIndex,bankHash:run13.paperBankHash!,policy:parsePolicy(run13.policySnapshot)}
      : debug?{blockIndex:1,bankHash:(await loadBank(tx)).bankHash,policy:parsePolicy(debug),debugSeed:this.generateSeed()}:null;
    const base = this.buildExperimentSnapshot(config, conditionAssignment,run13?.designVersion);
    if (modern) {
      base.instructionPlan.version='pre_segment_instruction_v3';
      for(const i of ['1','2','3'] as const) base.instructionPlan.instructionTextIds[i]='V3_'+base.instructionPlan.instructionTypes[i];
    }
    const experimentSnapshot = {
      ...base,
      presenceVersion: 'presence_v1',
      instructionVersion: 'meeting12_20261210',
      taskFormVersion: 'meeting12_20261204_rev1216',
      bTimingVersion: reviewVersion,
      sideCorrectPoints: 0.5,
      scoringRulesVersion: 'manual_20261216',
      ...(prepared ? {
        meeting13:prepared,
        conditionDesignVersion:MEETING13,paperCondition:conditionAssignment?PAPER_ORDER.indexOf(conditionAssignment.experimentCondition)+1:null,
        sideSchedule:{...base.sideSchedule,version:'formal60_v3',workDurationMinutes:20,sideTaskContinuousIntervalSec:20,sideTaskContinuousJitterSec:0},
        sideCorrectPoints:1,scoringRulesVersion:'manual_20261231',sidePairingVersion:'pair13_v1',
        attentionRegime:base.sideDispatchMode==='batch'?'attention_protection':'high_frequency',
        collabSetting:base.narrativeGroup==='coop_narrative'?'info_collab':'neutral',
        taskFormVariant:base.narrativeGroup==='coop_narrative'?{A:'48B',B:'48D'}:{A:'48A',B:'48C'},
        taskFormVersion:'meeting13_48_v1',instructionVersion:'meeting13_42ef',aiWelcomeVersion:'meeting13_ai_welcome_v1',
      }:{}),
    };
    if (experimentSnapshot.aiEnabled) {
      const ai = await tx.aiSettings.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
      const profile = aiProfile(ai);
      await tx.aiProfile.upsert({ where: { id: profile.id }, create: profile, update: {} });
      experimentSnapshot.aiConfigVersion = profile.id;
    }
    const companies = await tx.company.findMany({ orderBy: { sortOrder: 'asc' } });
    const practiceCompanies = companies.filter((company) => company.usage === 'practice');
    const formalCompanies = companies.filter((company) => company.usage === 'formal');
    const companySequenceSeed = this.generateSeed();
    const shuffled = this.shuffleWithSeed(formalCompanies, companySequenceSeed);
    const companySequenceSnapshot = shuffled.map((company, index) => ({
      sequenceIndex: index + 1,
      companyId: company.id,
      companyName: company.name,
    }));

    await tx.taskAssignment.deleteMany({ where: { sessionId } });

    const practiceCompany = practiceCompanies[0] ?? null;
    if (practiceCompany) {
      await tx.taskAssignment.create({
        data: {
          sessionId,
          companyId: practiceCompany.id,
          phase: ExperimentPhase.PRACTICE,
          sortOrder: 0,
          sequenceIndex: 0,
        },
      });
    }

    if (shuffled.length) await tx.taskAssignment.createMany({
      data: shuffled.map((company, index) => ({
          sessionId,
          companyId: company.id,
          phase: ExperimentPhase.FORMAL,
          sortOrder: index + 1,
          sequenceIndex: index + 1,
      })),
    });

    await tx.sessionSegmentState.deleteMany({ where: { sessionId } });
    await tx.sessionSegmentState.createMany({
      data: [
        { sessionId, phase: ExperimentPhase.PRACTICE, segmentIndex: 0, type: SegmentType.PRACTICE },
        { sessionId, phase: ExperimentPhase.FORMAL, segmentIndex: 1, type: SegmentType.WORK },
        { sessionId, phase: ExperimentPhase.FORMAL, segmentIndex: 2, type: SegmentType.BREAK },
        { sessionId, phase: ExperimentPhase.FORMAL, segmentIndex: 3, type: SegmentType.WORK },
        { sessionId, phase: ExperimentPhase.FORMAL, segmentIndex: 4, type: SegmentType.BREAK },
        { sessionId, phase: ExperimentPhase.FORMAL, segmentIndex: 5, type: SegmentType.WORK },
      ],
    });

    const auditClient = tx as Prisma.TransactionClient & {
      randomizationAudit: typeof this.prisma.randomizationAudit;
    };

    await tx.session.update({
      where: { id: sessionId },
      data: {
        experimentMode: experimentSnapshot.experimentMode,
        upgradeCohort: null,
        experimentRunId: conditionAssignment?.experimentRunId ?? null,
        experimentCondition: conditionAssignment?.experimentCondition ?? null,
        conditionAssignedAt: conditionAssignment?.assignedAt ?? null,
        experimentSnapshot: experimentSnapshot as Prisma.InputJsonValue,
      },
    });

    await auditClient.randomizationAudit.upsert({
      where: { sessionId },
      update: {
        roleAssignmentMethod: roleAudit.roleAssignmentMethod,
        roleAssignmentSeed: roleAudit.roleAssignmentSeed,
        roleAssignedAt: roleAudit.roleAssignedAt,
        companySequenceMethod: 'seeded_fisher_yates_v1',
        companySequenceSeed,
        companySequenceGeneratedAt: roleAudit.roleAssignedAt,
        companySequence: companySequenceSnapshot as Prisma.InputJsonValue,
        bAssignmentMethod: 'pool_based_random_v1',
        bAssignmentLog: [],
        experimentMode: experimentSnapshot.experimentMode,
        experimentRandomization: experimentSnapshot as Prisma.InputJsonValue,
        conditionAssignmentMethod: conditionAssignment?.method ?? null,
        conditionAssignmentSeed: conditionAssignment?.blockSeed ?? null,
        conditionBlockIndex: conditionAssignment?.blockIndex ?? null,
        conditionBlockPosition: conditionAssignment?.positionInBlock ?? null,
        conditionGlobalPosition: conditionAssignment?.globalPosition ?? null,
        conditionAssignedAt: conditionAssignment?.assignedAt ?? null,
      },
      create: {
        sessionId,
        roleAssignmentMethod: roleAudit.roleAssignmentMethod,
        roleAssignmentSeed: roleAudit.roleAssignmentSeed,
        roleAssignedAt: roleAudit.roleAssignedAt,
        companySequenceMethod: 'seeded_fisher_yates_v1',
        companySequenceSeed,
        companySequenceGeneratedAt: roleAudit.roleAssignedAt,
        companySequence: companySequenceSnapshot as Prisma.InputJsonValue,
        bAssignmentMethod: 'pool_based_random_v1',
        bAssignmentLog: [],
        experimentMode: experimentSnapshot.experimentMode,
        experimentRandomization: experimentSnapshot as Prisma.InputJsonValue,
        conditionAssignmentMethod: conditionAssignment?.method ?? null,
        conditionAssignmentSeed: conditionAssignment?.blockSeed ?? null,
        conditionBlockIndex: conditionAssignment?.blockIndex ?? null,
        conditionBlockPosition: conditionAssignment?.positionInBlock ?? null,
        conditionGlobalPosition: conditionAssignment?.globalPosition ?? null,
        conditionAssignedAt: conditionAssignment?.assignedAt ?? null,
      },
    });

    await this.generateSideTaskPlans(tx, sessionId, experimentSnapshot);
  }

  private async generateSideTaskPlans(
    tx: Prisma.TransactionClient,
    sessionId: string,
    experimentSnapshot: ExperimentSnapshot,
  ) {
    const sidetaskTx = tx as Prisma.TransactionClient & {
      sideTaskItem: typeof this.prisma.sideTaskItem;
      sideTaskPlan: typeof this.prisma.sideTaskPlan;
      sideTaskSessionConfig: typeof this.prisma.sideTaskSessionConfig;
    };

    const dispatchMode = experimentSnapshot.sideDispatchMode;
    const narrativeGroup = experimentSnapshot.narrativeGroup;
    const themeOrder = experimentSnapshot.themeOrder ?? [];
    const segmentThemes: (string | null)[] =
      narrativeGroup === 'coop_narrative' ? [themeOrder[0] ?? null, themeOrder[1] ?? null, themeOrder[2] ?? null] : [null, null, null];

    const prepared=experimentSnapshot.meeting13;
    const planned=prepared?60:40;
    // 2. Create SideTaskSessionConfig
    await sidetaskTx.sideTaskSessionConfig.create({
      data: {
        sessionId,
        dispatchMode,
        narrativeGroup,
        themeOrder: themeOrder as Prisma.InputJsonValue,
        segment1Theme: segmentThemes[0],
        segment2Theme: segmentThemes[1],
        segment3Theme: segmentThemes[2],
        segment1PlannedCount: planned,
        segment2PlannedCount: planned,
        segment3PlannedCount: planned,
        newsSequenceSeed: experimentSnapshot.seeds.newsOrderSeed,
        distributionVersion: prepared ? 'formal60_v3' : 'v1' ,
      },
    });

    // 3. For each formal work segment (workSegment 1/2/3 → segmentIndex 1/3/5)
    // Practice round intentionally has no side-task queue.

    if (prepared) {
      const bank=await loadBank(tx);
      if(bank.bankHash!==prepared.bankHash) throw new ForbiddenException('题库变更');
      const lookup=new Map(bank.items.map(q=>[q.itemCode,q]));
      const papers=prepared.debugSeed?[1,2,3].map(i=>paper13(bank,'',prepared.debugSeed!,1,i)):await tx.blockPaper.findMany({where:{runId:experimentSnapshot.experimentRunId!,blockIndex:prepared.blockIndex},orderBy:{segmentIndex:'asc'}});
      if(papers.length!==3) throw new ForbiddenException('缺卷');
      const rule=prepared.policy[dispatchMode];
      const data=papers.flatMap((paper,i)=>{
        if(paper.segmentIndex!==i+1 || paper.bankHash!==bank.bankHash || digest13(paper.slots)!==paper.digest || !Array.isArray(paper.slots) || paper.slots.length!==60) throw new ForbiddenException('卷校验失败');
        return paper.slots.map((slot,j)=>{
          const pair=slot as {neutral:string;collab:string;shared:boolean};
          const coop=narrativeGroup==='coop_narrative';
          const item=lookup.get(coop?pair.collab:pair.neutral);
          if(!item || item.workSegment!==i+1) throw new ForbiddenException('题目失效');
          const order=j+1;
          return {sessionId,segmentIndex:i*2+1,itemId:item.id,queueOrder:order,dispatchMode,narrativeGroup,
            slotRole:pair.shared?'shared_neutral':coop?'complementarity':'extra_neutral',itemCharCount:chars(item),itemSnapshot:item,
            plannedReminderType:rule.modal.includes(order)?'modal':rule.ticker.includes(order)?'ticker':'silent'};
        });
      });
      await tx.sideTaskPlan.createMany({data});return;
    }
    const usedItemCodes = new Set<string>();

    for (let workSegment = 1; workSegment <= 3; workSegment++) {
      const segmentIndex = workSegment * 2 - 1; // 1→1, 2→3, 3→5
      const segmentTheme = segmentThemes[workSegment - 1];

      // Fetch available items
      const neutralItems = await sidetaskTx.sideTaskItem.findMany({
        where: {
          isActive: true,
          poolType: '普通中性池',
          workSegment,
          itemCode: { notIn: Array.from(usedItemCodes) },
        },
        select: { id: true, itemCode: true },
      });

      let coopItems: { id: string; itemCode: string; narrativeSubtype: string | null }[] = [];
      if (narrativeGroup === 'coop_narrative' && segmentTheme) {
        coopItems = await sidetaskTx.sideTaskItem.findMany({
          where: {
            isActive: true,
            poolType: '合作叙事池',
            workSegment,
            narrativeCategory: segmentTheme,
            itemCode: { notIn: Array.from(usedItemCodes) },
          },
          select: { id: true, itemCode: true, narrativeSubtype: true },
        });
      }

      // Determine how many to sample from each pool
      const neutralCount = narrativeGroup === 'coop_narrative' ? 20 : 40;
      const coopCount = narrativeGroup === 'coop_narrative' ? 20 : 0;

      if (neutralItems.length < neutralCount) {
        throw new Error(
          `段${workSegment}普通中性池不足：需要${neutralCount}题，仅有${neutralItems.length}题可用`,
        );
      }
      // Sample using seeded random
      const sampleSeed = `${sessionId}:segment:${workSegment}`;
      const sampledNeutral: { id: string; itemCode: string }[] = this.sampleWithSeed(neutralItems, neutralCount, sampleSeed);
      const sampledCoop: { id: string; itemCode: string }[] = coopCount > 0
        ? this.sampleBalancedCoopItems(coopItems, segmentTheme, workSegment, `${sampleSeed}:coop`)
        : [];

      // Track used items
      for (const item of [...sampledNeutral, ...sampledCoop]) {
        usedItemCodes.add(item.itemCode);
      }

      // Merge and shuffle
      const allSampled: { id: string; itemCode: string }[] = [...sampledCoop, ...sampledNeutral];
      const shuffled = this.shuffleWithSeed(allSampled, `${sampleSeed}:shuffle`);

      // Create plan records
      if (shuffled.length) await sidetaskTx.sideTaskPlan.createMany({
        data: shuffled.map((item, queueOrder) => ({
            sessionId,
            segmentIndex,
            itemId: item.id,
            dispatchMode,
            narrativeGroup,
            themeLabel: segmentTheme,
            queueOrder: queueOrder + 1,
        })),
      });
    }
  }

  private sampleWithSeed<T>(items: T[], count: number, seed: string): T[] {
    const shuffled = this.shuffleWithSeed(items, seed);
    return shuffled.slice(0, count);
  }

  private sampleBalancedCoopItems(
    items: { id: string; itemCode: string; narrativeSubtype: string | null }[],
    theme: string | null,
    workSegment: number,
    seed: string,
  ): { id: string; itemCode: string }[] {
    const expectedSubtypes = theme ? COOP_SUBTYPES[theme] : undefined;
    if (!expectedSubtypes) {
      throw new Error(`段${workSegment}合作叙事主题无法识别：${theme ?? 'N/A'}`);
    }
    return expectedSubtypes.flatMap((subtype) => {
      const candidates = items.filter((item) => item.narrativeSubtype === subtype);
      if (candidates.length < 4) {
        throw new Error(`段${workSegment}合作叙事池(${theme}/${subtype})不足：需要4题，仅有${candidates.length}题可用`);
      }
      return this.sampleWithSeed(candidates, 4, `${seed}:${subtype}`).map(({ id, itemCode }) => ({ id, itemCode }));
    });
  }

  private buildExperimentSnapshot(
    config: ExperimentConfig | null,
    conditionAssignment: Awaited<ReturnType<ExperimentConditionAssignmentService['claimNextSlot']>> | null,
    version?:string,
  ): ExperimentSnapshot {
    const mode = this.normalizeExperimentMode(config?.activeExperimentMode);
    const settings = this.normalizeExperimentModeSettings(config?.experimentModeSettings);
    const manualAiStates = {
      1: config?.segmentOneAiLevel ?? AiLevel.BASIC,
      2: config?.segmentTwoAiLevel ?? AiLevel.ADVANCED,
      3: config?.segmentThreeAiLevel ?? AiLevel.ADVANCED,
    } as { 1: AiLevel | null; 2: AiLevel | null; 3: AiLevel | null };
    const seeds: ExperimentSnapshot['seeds'] = { newsOrderSeed: this.generateSeed() };

    let upgradeCohort: ExperimentSnapshot['upgradeCohort'] = null;
    let segmentAiStates = manualAiStates;
    let sideDispatchMode: DispatchMode = 'continuous';
    let narrativeGroup: NarrativeGroup = 'neutral_info';
    let themeOrder: string[] = [];
    const fixedVariables: Record<string, string> = {};

    if (mode === 'formal') {
      if (!conditionAssignment) throw new ForbiddenException('正式实验局尚未激活');
      const definition = experimentConditionDefinition(conditionAssignment.experimentCondition,version);
      const aiLevel = definition.aiCondition === 'ADVANCED'
        ? AiLevel.ADVANCED
        : definition.aiCondition === 'BASIC'
          ? AiLevel.BASIC
          : null;
      segmentAiStates = { 1: aiLevel, 2: aiLevel, 3: aiLevel };
      sideDispatchMode = definition.sideDispatchMode;
      narrativeGroup = definition.narrativeGroup;
      fixedVariables.experimentCondition = definition.condition;
      fixedVariables.aiCondition = definition.aiCondition;
      fixedVariables.sideDispatchMode = definition.sideDispatchMode;
      fixedVariables.narrativeGroup = definition.narrativeGroup;
    }

    if (mode === 'manual') {
      seeds.sideDispatchSeed = this.generateSeed();
      seeds.narrativeSeed = this.generateSeed();
      sideDispatchMode = this.seedToBoolean(seeds.sideDispatchSeed) ? 'continuous' : 'batch';
      narrativeGroup = this.seedToBoolean(seeds.narrativeSeed) ? 'coop_narrative' : 'neutral_info';
    }

    if (mode === 'ai_upgrade') {
      seeds.upgradeCohortSeed = this.generateSeed();
      upgradeCohort = this.seedToBoolean(seeds.upgradeCohortSeed) ? 'early_upgrade' : 'late_upgrade';
      segmentAiStates = upgradeCohort === 'early_upgrade'
        ? { 1: AiLevel.BASIC, 2: AiLevel.ADVANCED, 3: AiLevel.ADVANCED }
        : { 1: AiLevel.BASIC, 2: AiLevel.BASIC, 3: AiLevel.ADVANCED };
      sideDispatchMode = settings.ai_upgrade.fixedSideDispatchMode;
      narrativeGroup = settings.ai_upgrade.fixedNarrativeGroup;
      fixedVariables.sideDispatchMode = sideDispatchMode;
      fixedVariables.narrativeGroup = narrativeGroup;
    }

    if (mode === 'side_reminder') {
      seeds.sideDispatchSeed = this.generateSeed();
      sideDispatchMode = this.seedToBoolean(seeds.sideDispatchSeed) ? 'continuous' : 'batch';
      const fixedAiLevel = settings.side_reminder.fixedAiLevel;
      segmentAiStates = { 1: fixedAiLevel, 2: fixedAiLevel, 3: fixedAiLevel };
      narrativeGroup = settings.side_reminder.fixedNarrativeGroup;
      fixedVariables.aiLevel = fixedAiLevel;
      fixedVariables.narrativeGroup = narrativeGroup;
    }

    if (mode === 'coop_narrative') {
      seeds.narrativeSeed = this.generateSeed();
      narrativeGroup = this.seedToBoolean(seeds.narrativeSeed) ? 'coop_narrative' : 'neutral_info';
      const fixedAiLevel = settings.coop_narrative.fixedAiLevel;
      segmentAiStates = { 1: fixedAiLevel, 2: fixedAiLevel, 3: fixedAiLevel };
      sideDispatchMode = settings.coop_narrative.fixedSideDispatchMode;
      fixedVariables.aiLevel = fixedAiLevel;
      fixedVariables.sideDispatchMode = sideDispatchMode;
    }

    if (narrativeGroup === 'coop_narrative') {
      seeds.themeOrderSeed = this.generateSeed();
      themeOrder = this.shuffleWithSeed(THEME_LABELS, seeds.themeOrderSeed);
    }
    const instructionPlan = this.buildInstructionPlan(mode, narrativeGroup, themeOrder, seeds);

    return {
      experimentMode: mode,
      experimentCondition: conditionAssignment?.experimentCondition ?? null,
      experimentRunId: conditionAssignment?.experimentRunId ?? null,
      aiEnabled: conditionAssignment
        ? experimentConditionDefinition(conditionAssignment.experimentCondition).aiEnabled
        : true,
      aiCondition: conditionAssignment
        ? experimentConditionDefinition(conditionAssignment.experimentCondition).aiCondition
        : segmentAiStates[1] === AiLevel.ADVANCED ? 'ADVANCED' : 'BASIC',
      upgradeCohort,
      practiceAiState: segmentAiStates[1],
      practiceTiming: { A: config?.practiceADurationMinutes ?? 5, B: config?.practiceBDurationMinutes ?? 5 },
      sideSchedule: freezeSchedule(config),
      handoffVersion: 'six_rows_v2',
      surveyRecordingVersion: 'survey_events_v1',
      segmentAiStates,
      sideDispatchMode,
      narrativeGroup,
      themeOrder,
      instructionPlan,
      fixedVariables,
      onlineIntegrity: {
        enabled: config?.onlineIntegrityEnabled ?? true,
        idlePromptSeconds: config?.idlePromptSeconds ?? 120,
        idleConfirmationGraceSeconds: config?.idleConfirmationGraceSeconds ?? 20,
        heartbeatIntervalSeconds: config?.heartbeatIntervalSeconds ?? 10,
        connectionLostGraceSeconds: config?.connectionLostGraceSeconds ?? 30,
        dropoutTimeoutSeconds: config?.dropoutTimeoutSeconds ?? 180,
        offscreenViolationSeconds: config?.offscreenViolationSeconds ?? 2,
        fullscreenRequired: config?.fullscreenRequired ?? true,
        authorizedDialogMaxSeconds: config?.authorizedDialogMaxSeconds ?? 60,
        pasteAfterOffscreenWindowSeconds: config?.pasteAfterOffscreenWindowSeconds ?? 30,
      },
      seeds,
    };
  }

  private buildInstructionPlan(
    mode: ExperimentMode,
    narrativeGroup: NarrativeGroup,
    themeOrder: string[],
    seeds: ExperimentSnapshot['seeds'],
  ): InstructionPlanSnapshot {
    let orderType: InstructionPlanSnapshot['orderType'] = 'fixed_neutral_order';
    let order = FIXED_NEUTRAL_ORDER;

    if (narrativeGroup === 'coop_narrative') {
      orderType = 'theme_order';
      order = themeOrder.map((theme) => THEME_TO_INSTRUCTION[theme] ?? 'complementarity');
    } else if (narrativeGroup === 'neutral_info' && (mode === 'formal' || mode === 'coop_narrative')) {
      orderType = 'neutral_order';
      seeds.instructionOrderSeed = this.generateSeed();
      order = this.shuffleWithSeed([...NEUTRAL_INSTRUCTION_TYPES], seeds.instructionOrderSeed);
    }

    const orderValue = order.map((type) => this.instructionOrderCode(type)).join('_');
    const instructionTypes = {
      1: order[0] ?? 'neutral_1',
      2: order[1] ?? 'neutral_2',
      3: order[2] ?? 'neutral_3',
    } as Record<'1' | '2' | '3', InstructionType>;
    return {
      version: 'pre_segment_instruction_v2',
      durationSeconds: 15,
      orderType,
      orderValue,
      instructionTypes,
      instructionTextIds: {
        1: INSTRUCTION_TEXT_IDS[instructionTypes['1']],
        2: INSTRUCTION_TEXT_IDS[instructionTypes['2']],
        3: INSTRUCTION_TEXT_IDS[instructionTypes['3']],
      },
      instructionFamilies: {
        1: this.instructionFamily(instructionTypes['1']),
        2: this.instructionFamily(instructionTypes['2']),
        3: this.instructionFamily(instructionTypes['3']),
      },
    };
  }

  private instructionOrderCode(type: InstructionType) {
    const codes: Record<InstructionType, string> = {
      neutral_1: 'N1',
      neutral_2: 'N2',
      neutral_3: 'N3',
      complementarity: 'C',
      verification_trace: 'V',
      shared_responsibility: 'S',
    };
    return codes[type];
  }

  private instructionFamily(type: InstructionType) {
    return type.startsWith('neutral') ? 'neutral' : 'coop';
  }

  private normalizeExperimentMode(value?: string): ExperimentMode {
    if (value === 'formal') return value;
    if (value === 'ai_upgrade' || value === 'side_reminder' || value === 'coop_narrative') return value;
    return 'manual';
  }

  private normalizeExperimentModeSettings(value: unknown) {
    const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const aiUpgrade = raw.ai_upgrade && typeof raw.ai_upgrade === 'object' ? raw.ai_upgrade as Record<string, unknown> : {};
    const sideReminder = raw.side_reminder && typeof raw.side_reminder === 'object' ? raw.side_reminder as Record<string, unknown> : {};
    const coopNarrative = raw.coop_narrative && typeof raw.coop_narrative === 'object' ? raw.coop_narrative as Record<string, unknown> : {};
    return {
      ai_upgrade: {
        fixedSideDispatchMode: this.normalizeDispatchMode(aiUpgrade.fixedSideDispatchMode),
        fixedNarrativeGroup: this.normalizeNarrativeGroup(aiUpgrade.fixedNarrativeGroup),
      },
      side_reminder: {
        fixedAiLevel: this.normalizeAiLevel(sideReminder.fixedAiLevel),
        fixedNarrativeGroup: this.normalizeNarrativeGroup(sideReminder.fixedNarrativeGroup),
      },
      coop_narrative: {
        fixedAiLevel: this.normalizeAiLevel(coopNarrative.fixedAiLevel),
        fixedSideDispatchMode: this.normalizeDispatchMode(coopNarrative.fixedSideDispatchMode),
      },
    };
  }

  private normalizeAiLevel(value: unknown): AiLevel {
    return String(value ?? 'BASIC').toUpperCase() === 'ADVANCED' ? AiLevel.ADVANCED : AiLevel.BASIC;
  }

  private normalizeDispatchMode(value: unknown): DispatchMode {
    return String(value ?? 'continuous') === 'batch' ? 'batch' : 'continuous';
  }

  private normalizeNarrativeGroup(value: unknown): NarrativeGroup {
    return String(value ?? 'neutral_info') === 'coop_narrative' ? 'coop_narrative' : 'neutral_info';
  }

  private generateCode() {
    return Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  private generateSeed() {
    return randomBytes(16).toString('hex');
  }

  private seedToBoolean(seed: string) {
    const hash = createHash('sha256').update(seed).digest();
    return (hash[0] & 1) === 0;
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
      const hash = createHash('sha256').update(`${seed}:${counter}`).digest();
      counter += 1;
      return hash.readUInt32BE(0) / 0x100000000;
    };
  }

  private resolveAssignedRole(
    sessionStatus: SessionStatus,
    participantAId: string | null,
    participantBId: string | null,
    participantId: string,
  ) {
    if (sessionStatus === SessionStatus.WAITING && participantBId === null) {
      return null;
    }
    if (participantAId === participantId) return ParticipantRole.A;
    if (participantBId === participantId) return ParticipantRole.B;
    return null;
  }
}
