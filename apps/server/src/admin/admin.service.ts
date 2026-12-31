import { AiLevel, ExperimentPhase, Prisma, QuestionnaireTemplate } from '@prisma/client';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { freezeSchedule } from '../experiment/side-schedule';
import { admissionLock, admissionOptions, rotateQueue } from '../auth/admission';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { aiProfile, askFlash, flashModel, inference, legacySettings, requirePrompts, validateFlash } from '../ai/flash';
import { withProviderDeadline } from '../ai/provider-request';
import {
  CASE_LIBRARY_ROOT,
  FORMAL_CASE_LIBRARY_ROOT,
  LibraryCaseDefinition,
  PRACTICE_CASE_LIBRARY_ROOT,
  StoredMaterialItem,
  buildMaterialPublicUrl,
  createStoredMaterialItem,
  ensureBaselineP01Files,
  normalizeMaterials,
  parseResearchProfileFromText,
  readUtf8File,
  removeStoredMaterial,
  reorderMaterials,
  scanCaseLibrary,
} from './materials';
import { storagePath } from '../storage-paths';
import { ExperimentConditionAssignmentService } from '../experiment/experiment-condition-assignment.service';
import {
  FORMAL_QUESTIONNAIRE_TEMPLATE_ID,
  formalQuestionnaireTemplateJson,
} from '../questionnaire/three-chapter-v1-1';

type CompanyWithMaterials = {
  id: string;
  name: string;
  roundLabel: string;
  sector: string;
  usage?: string;
  tags: Prisma.JsonValue;
  summary: string;
  materials: Prisma.JsonValue;
  researchProfile: Prisma.JsonValue | null;
  autoFillSourceMaterialId: string | null;
  sortOrder: number;
};

type SingleChoiceQuestionInput = {
  id?: string;
  prompt: string;
  options: string[];
  correctOption?: string;
};

type FormalQuestionnaireInput = Prisma.InputJsonValue | Record<string, unknown> | null | undefined;

type ExperimentMode = 'manual' | 'formal';

const EXPERIMENT_MODES = new Set<ExperimentMode>(['manual', 'formal']);

const DEFAULT_EXPERIMENT_MODE_SETTINGS = {
  ai_upgrade: {
    fixedSideDispatchMode: 'continuous',
    fixedNarrativeGroup: 'neutral_info',
  },
  side_reminder: {
    fixedAiLevel: 'BASIC',
    fixedNarrativeGroup: 'neutral_info',
  },
  coop_narrative: {
    fixedAiLevel: 'BASIC',
    fixedSideDispatchMode: 'continuous',
  },
};

const DEFAULT_INSTRUCTION_BLOCKS = {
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

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conditionAssignments: ExperimentConditionAssignmentService,
  ) {}

  private practiceMinutes(value: number) {
    if (!Number.isFinite(value) || value < 0.5) throw new BadRequestException('测试轮时长必须是至少0.5分钟的有限数字');
    return value;
  }

  async saveDebugPolicy(policy:unknown){return this.conditionAssignments.saveDebugPolicy(policy);}

  async createExperimentRun(name?: string, policy?:unknown) {
    return { ok: true, run: await this.conditionAssignments.createRun(name,policy) };
  }

  async activateExperimentRun(runId: string) {
    return { ok: true, run: await this.conditionAssignments.activateRun(runId) };
  }

  async closeExperimentRun(runId: string) {
    return { ok: true, run: await this.conditionAssignments.closeRun(runId) };
  }

  async deleteExperimentRun(runId: string) {
    return { ok: true, run: await this.conditionAssignments.deleteRun(runId) };
  }

  async getExperimentRuns() {
    const config=await this.prisma.experimentConfig.findUnique({where:{id:'default'}});
    return { ok: true, manualPolicy:((config?.experimentModeSettings??{}) as Prisma.JsonObject).reminderPolicy, runs: await this.conditionAssignments.listRuns() };
  }

  async useManualExperimentMode() {
    return this.conditionAssignments.useManualMode();
  }

  async upsertParticipants(entries: { phone: string }[]) {
    let inserted = 0;
    let updated = 0;
    for (const entry of entries) {
      const phone = entry.phone?.trim();
      if (!phone) continue;
      const existing = await this.prisma.participant.findUnique({ where: { phone } });
      if (existing) {
        await this.prisma.participant.update({
          where: { phone },
          data: { phone, role: null, isActive: true },
        });
        updated++;
      } else {
        await this.prisma.participant.create({ data: { phone, isActive: true } });
        inserted++;
      }
    }
    return { ok: true, inserted, updated, total: entries.length };
  }

  async getParticipants() {
    const list = await this.prisma.participant.findMany({
      where: { phone: { not: null } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, phone: true, isActive: true, createdAt: true },
    });
    return { ok: true, participants: list };
  }

  async setParticipantsActive(isActive: boolean) {
    return this.prisma.$transaction(async tx=>{
      await admissionLock(tx);
      const ended=await rotateQueue(tx,isActive?'round_opened':'round_closed');
      const result=await tx.participant.updateMany({where:{phone:{not:null}},data:{isActive}});
      return {ok:true,isActive,updated:result.count,ended};
    },admissionOptions);
  }

  async deleteParticipant(id: string) {
    const participant = await this.prisma.participant.findUnique({ where: { id } });
    if (!participant) {
      throw new NotFoundException('Participant not found');
    }
    await this.prisma.participant.delete({ where: { id } });
    return { ok: true, deleted: 1 };
  }

  async deleteParticipants(ids: string[]) {
    if (!ids || ids.length === 0) {
      return { ok: true, deleted: 0 };
    }
    const result = await this.prisma.participant.deleteMany({
      where: { id: { in: ids } },
    });
    return { ok: true, deleted: result.count };
  }

  async getExperimentConfig() {
    const config = await this.ensureExperimentConfig();
    return {
      ok: true,
      config: {
        id: config.id,
        activeExperimentMode: config.activeExperimentMode,
        activeExperimentRunId: config.activeExperimentRunId,
        experimentModeSettings: this.normalizeExperimentModeSettings(config.experimentModeSettings),
        instructionBlocks: this.normalizeInstructionBlocks(config.instructionBlocks),
        practiceDurationMinutes: config.practiceDurationMinutes,
        practiceADurationMinutes: config.practiceADurationMinutes,
        practiceBDurationMinutes: config.practiceBDurationMinutes,
        workDurationMinutes: config.workDurationMinutes,
        breakDurationMinutes: config.breakDurationMinutes,
        segmentAiLevels: [
          config.segmentOneAiLevel,
          config.segmentTwoAiLevel,
          config.segmentThreeAiLevel,
        ],
        questionnaireTemplate: config.activeQuestionnaireTemplate
          ? {
              id: config.activeQuestionnaireTemplate.id,
              title: config.activeQuestionnaireTemplate.title,
              items: config.activeQuestionnaireTemplate.items,
            }
          : null,
        practiceQuizTemplate: config.practiceQuizTemplate
          ? {
              id: config.practiceQuizTemplate.id,
              title: config.practiceQuizTemplate.title,
              items: config.practiceQuizTemplate.items,
            }
          : null,
        practiceQuizPassCount: config.practiceQuizPassCount,
        feedbackNotificationDurationSec: config.feedbackNotificationDurationSec,
        sideTask: {
          continuousIntervalSec: config.sideTaskContinuousIntervalSec,
          continuousJitterSec: config.sideTaskContinuousJitterSec,
          scrollDurationSec: config.sideTaskScrollDurationSec,
          holdSec: config.sideTaskHoldSec,
          fadeSec: config.sideTaskFadeSec,
          continuousPauseSec: config.sideTaskContinuousPauseSec,
          batchSizes: config.sideTaskBatchSizes,
          batchTriggerSec: config.sideTaskBatchTriggerSec,
          batchPauseSec: config.sideTaskBatchPauseSec,
        },
      },
    };
  }

  async getOnlineIntegrityConfig() {
    const config = await this.ensureExperimentConfig();
    return { ok: true, config: this.serializeOnlineIntegrityConfig(config) };
  }

  async saveOnlineIntegrityConfig(input: {
    enabled?: boolean;
    idlePromptSeconds?: number;
    idleConfirmationGraceSeconds?: number;
    heartbeatIntervalSeconds?: number;
    connectionLostGraceSeconds?: number;
    dropoutTimeoutSeconds?: number;
    offscreenViolationSeconds?: number;
    fullscreenRequired?: boolean;
    authorizedDialogMaxSeconds?: number;
    pasteAfterOffscreenWindowSeconds?: number;
  }) {
    const heartbeatIntervalSeconds = this.integerInRange(input.heartbeatIntervalSeconds, 2, 60, 10);
    const connectionLostGraceSeconds = this.integerInRange(input.connectionLostGraceSeconds, 5, 300, 30);
    const dropoutTimeoutSeconds = this.integerInRange(input.dropoutTimeoutSeconds, 30, 3600, 180);
    if (heartbeatIntervalSeconds >= connectionLostGraceSeconds) {
      throw new BadRequestException('心跳间隔必须小于掉线宽限时间');
    }
    if (connectionLostGraceSeconds >= dropoutTimeoutSeconds) {
      throw new BadRequestException('掉线宽限时间必须小于正式退出判定时间');
    }
    const config = await this.prisma.experimentConfig.update({
      where: { id: 'default' },
      data: {
        onlineIntegrityEnabled: input.enabled !== false,
        idlePromptSeconds: this.integerInRange(input.idlePromptSeconds, 10, 3600, 120),
        idleConfirmationGraceSeconds: this.integerInRange(input.idleConfirmationGraceSeconds, 5, 300, 20),
        heartbeatIntervalSeconds,
        connectionLostGraceSeconds,
        dropoutTimeoutSeconds,
        offscreenViolationSeconds: this.integerInRange(input.offscreenViolationSeconds, 0, 60, 2),
        fullscreenRequired: input.fullscreenRequired !== false,
        authorizedDialogMaxSeconds: this.integerInRange(input.authorizedDialogMaxSeconds, 5, 600, 60),
        pasteAfterOffscreenWindowSeconds: this.integerInRange(input.pasteAfterOffscreenWindowSeconds, 0, 600, 30),
      },
    });
    return { ok: true, config: this.serializeOnlineIntegrityConfig(config) };
  }

  private serializeOnlineIntegrityConfig(config: {
    onlineIntegrityEnabled: boolean;
    idlePromptSeconds: number;
    idleConfirmationGraceSeconds: number;
    heartbeatIntervalSeconds: number;
    connectionLostGraceSeconds: number;
    dropoutTimeoutSeconds: number;
    offscreenViolationSeconds: number;
    fullscreenRequired: boolean;
    authorizedDialogMaxSeconds: number;
    pasteAfterOffscreenWindowSeconds: number;
  }) {
    return {
      enabled: config.onlineIntegrityEnabled,
      idlePromptSeconds: config.idlePromptSeconds,
      idleConfirmationGraceSeconds: config.idleConfirmationGraceSeconds,
      heartbeatIntervalSeconds: config.heartbeatIntervalSeconds,
      connectionLostGraceSeconds: config.connectionLostGraceSeconds,
      dropoutTimeoutSeconds: config.dropoutTimeoutSeconds,
      offscreenViolationSeconds: config.offscreenViolationSeconds,
      fullscreenRequired: config.fullscreenRequired,
      authorizedDialogMaxSeconds: config.authorizedDialogMaxSeconds,
      pasteAfterOffscreenWindowSeconds: config.pasteAfterOffscreenWindowSeconds,
    };
  }

  private integerInRange(value: unknown, minimum: number, maximum: number, fallback: number) {
    const numeric = Number(value);
    if (!Number.isInteger(numeric)) return fallback;
    return Math.min(maximum, Math.max(minimum, numeric));
  }

  async saveExperimentConfig(input: Parameters<AdminService['writeExperimentConfig']>[0]) {
    return this.prisma.$transaction(async tx => {
      await admissionLock(tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin:experiment-config'))`;
      return this.writeExperimentConfig(input, tx);
    });
  }

  private async writeExperimentConfig(input: {
    activeExperimentMode?: string;
    experimentModeSettings?: unknown;
    instructionBlocks?: unknown;
    practiceDurationMinutes?: number;
    practiceADurationMinutes?: number;
    practiceBDurationMinutes?: number;
    workDurationMinutes: number;
    breakDurationMinutes: number;
    segmentAiLevels: string[];
    questionnaireTitle?: string;
    questionnaireItems: FormalQuestionnaireInput;
    practiceQuizTitle?: string;
    practiceQuizItems: SingleChoiceQuestionInput[];
    practiceQuizPassCount?: number;
    feedbackNotificationDurationSec?: number;
    sideTask?: {
      continuousIntervalSec?: number;
      continuousJitterSec?: number;
      scrollDurationSec?: number;
      holdSec?: number;
      fadeSec?: number;
      continuousPauseSec?: number;
      batchSizes?: string;
      batchTriggerSec?: number;
      batchPauseSec?: number;
    };
  }, tx: Prisma.TransactionClient) {
    const current = await tx.experimentConfig.findUnique({ where: { id: 'default' } });
    const st = input.sideTask;
    if (st !== undefined) {
      if (!current || !st || Object.keys(input).length !== 1)
        throw new BadRequestException('任务2调度必须独立保存');
      const data = {
        sideTaskContinuousIntervalSec: st.continuousIntervalSec,
        sideTaskContinuousJitterSec: st.continuousJitterSec,
        sideTaskScrollDurationSec: st.scrollDurationSec,
        sideTaskHoldSec: st.holdSec,
        sideTaskFadeSec: st.fadeSec,
        sideTaskContinuousPauseSec: st.continuousPauseSec,
        sideTaskBatchTriggerSec: st.batchTriggerSec,
        sideTaskBatchPauseSec: st.batchPauseSec,
        sideTaskBatchSizes: this.validateBatchSizes(st.batchSizes ?? current.sideTaskBatchSizes),
      };
      if (Object.keys(st).some(k => k.startsWith('sideTask')) ||
          Object.entries(data).some(([key, v]) => key !== 'sideTaskBatchSizes' && !Number.isInteger(v)))
        throw new BadRequestException('调度参数缺失或页面版本过旧，请刷新后重试');
      freezeSchedule({ ...current, ...data });
      await tx.experimentConfig.update({ where: { id: 'default' }, data });
      return { ok: true };
    }
    if (!Array.isArray(input.practiceQuizItems) || !Array.isArray(input.segmentAiLevels)
      || !Number.isInteger(input.workDurationMinutes) || !Number.isInteger(input.breakDurationMinutes))
      throw new BadRequestException('实验配置不完整，请刷新后重试');
    freezeSchedule({ ...current, workDurationMinutes: input.workDurationMinutes });
    const template = await tx.questionnaireTemplate.upsert({
      where: { id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID },
      update: {
        title: input.questionnaireTitle?.trim() || '实验后问卷',
        items: this.normalizeFormalQuestionnaireTemplate(input.questionnaireItems),
        isActive: true,
      },
      create: {
        id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID,
        title: input.questionnaireTitle?.trim() || '实验后问卷',
        items: this.normalizeFormalQuestionnaireTemplate(input.questionnaireItems),
        isActive: true,
      },
    });

    const practiceQuizItems = (input.practiceQuizItems ?? [])
      .map((item, index) => {
        const options = (item.options ?? []).map((option) => option.trim()).filter(Boolean);
        const correctOption = item.correctOption?.trim() ?? '';
        return {
          id: item.id?.trim() || `pq${index + 1}`,
          prompt: item.prompt?.trim() || '',
          options,
          correctOption: options.includes(correctOption) ? correctOption : options[0] ?? '',
        };
      })
      .filter((item) => item.prompt && item.options.length >= 2 && item.correctOption);

    const practiceTemplate = await tx.questionnaireTemplate.upsert({
      where: { id: 'default-practice-quiz' },
      update: {
        title: input.practiceQuizTitle?.trim() || '\u6d4b\u8bd5\u8f6e\u5f00\u59cb\u524d\u6d4b\u8bd5\u9898',
        items: practiceQuizItems as Prisma.InputJsonValue,
        isActive: true,
      },
      create: {
        id: 'default-practice-quiz',
        title: input.practiceQuizTitle?.trim() || '\u6d4b\u8bd5\u8f6e\u5f00\u59cb\u524d\u6d4b\u8bd5\u9898',
        items: practiceQuizItems as Prisma.InputJsonValue,
        isActive: true,
      },
    });

    const [segmentOneAiLevel, segmentTwoAiLevel, segmentThreeAiLevel] =
      this.normalizeAiLevels(input.segmentAiLevels);
    const activeExperimentMode = this.normalizeExperimentMode(input.activeExperimentMode);
    if (current && current.activeExperimentMode!==activeExperimentMode) await rotateQueue(tx,'mode_changed');
    const previous=(current?.experimentModeSettings??{}) as Prisma.JsonObject;
    const experimentModeSettings = {...this.normalizeExperimentModeSettings(input.experimentModeSettings),
      ...(previous.reminderPolicy?{reminderPolicy:previous.reminderPolicy}:{})};
    const instructionBlocks = this.normalizeInstructionBlocks(input.instructionBlocks);

    const config = await tx.experimentConfig.upsert({
      where: { id: 'default' },
      update: {
        activeExperimentMode,
        experimentModeSettings: experimentModeSettings as Prisma.InputJsonValue,
        instructionBlocks: instructionBlocks as Prisma.InputJsonValue,
        practiceDurationMinutes: Math.max(0.5, Number(input.practiceDurationMinutes) || 5.5),
        practiceADurationMinutes: input.practiceADurationMinutes === undefined ? undefined : this.practiceMinutes(input.practiceADurationMinutes),
        practiceBDurationMinutes: input.practiceBDurationMinutes === undefined ? undefined : this.practiceMinutes(input.practiceBDurationMinutes),
        workDurationMinutes: Math.max(1, Number(input.workDurationMinutes) || 20),
        breakDurationMinutes: Math.max(1, Number(input.breakDurationMinutes) || 5),
        segmentOneAiLevel,
        segmentTwoAiLevel,
        segmentThreeAiLevel,
        activeQuestionnaireTemplateId: template.id,
        practiceQuizTemplateId: practiceTemplate.id,
        practiceQuizPassCount: Math.max(0, Number(input.practiceQuizPassCount) || 0),
        feedbackNotificationDurationSec: Math.max(1, Number(input.feedbackNotificationDurationSec) || 10),
      },
      create: {
        id: 'default',
        activeExperimentMode,
        experimentModeSettings: experimentModeSettings as Prisma.InputJsonValue,
        instructionBlocks: instructionBlocks as Prisma.InputJsonValue,
        practiceDurationMinutes: Math.max(0.5, Number(input.practiceDurationMinutes) || 5.5),
        practiceADurationMinutes: this.practiceMinutes(input.practiceADurationMinutes ?? 5),
        practiceBDurationMinutes: this.practiceMinutes(input.practiceBDurationMinutes ?? 5),
        workDurationMinutes: Math.max(1, Number(input.workDurationMinutes) || 20),
        breakDurationMinutes: Math.max(1, Number(input.breakDurationMinutes) || 5),
        segmentOneAiLevel,
        segmentTwoAiLevel,
        segmentThreeAiLevel,
        activeQuestionnaireTemplateId: template.id,
        practiceQuizTemplateId: practiceTemplate.id,
        practiceQuizPassCount: Math.max(0, Number(input.practiceQuizPassCount) || 0),
        feedbackNotificationDurationSec: Math.max(1, Number(input.feedbackNotificationDurationSec) || 10),
      },
      include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
    });

    return { ok: true, config };
  }

  async getCompanies() {
    const list = await this.prisma.company.findMany({ orderBy: { sortOrder: 'asc' } });
    const usable = list.filter((company) => company.usage !== 'legacy' && this.isUsableCompany(company));
    return {
      ok: true,
      companies: usable.map((company) => this.serializeCompany(company)),
    };
  }

  async getCompany(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    const fallbackCompany =
      !this.isUsableCompany(company)
        ? await this.prisma.company.findUnique({ where: { id: 'company-p01-baseline' } })
        : null;
    return { ok: true, company: this.serializeCompany(company, fallbackCompany) };
  }

  async upsertCompany(data: {
    id?: string;
    name: string;
    roundLabel: string;
    sector: string;
    tags: string[];
    summary: string;
    sortOrder?: number;
  }) {
    if (data.id) {
      const existing = await this.prisma.company.findUnique({ where: { id: data.id } });
      if (!existing) throw new NotFoundException('Company not found');
      const company = await this.prisma.company.update({
        where: { id: data.id },
        data: {
          name: data.name,
          roundLabel: data.roundLabel,
          sector: data.sector,
          tags: data.tags,
          summary: data.summary,
          sortOrder: data.sortOrder ?? 0,
        },
      });
      return { ok: true, company: this.serializeCompany(company) };
    }

    const company = await this.prisma.company.create({
      data: {
        name: data.name,
        roundLabel: data.roundLabel,
        sector: data.sector,
        tags: data.tags,
        summary: data.summary,
        materials: [] as never,
        sortOrder: data.sortOrder ?? 0,
      },
    });
    return { ok: true, company: this.serializeCompany(company) };
  }

  async uploadMaterial(companyId: string, file: { originalname: string; path: string }) {
    const company = (await this.prisma.company.findUnique({ where: { id: companyId } })) as CompanyWithMaterials | null;
    if (!company) throw new NotFoundException('Company not found');

    const materials = normalizeMaterials(company.materials);
    const next = createStoredMaterialItem({
      companyId,
      originalFilename: file.originalname,
      sourcePath: file.path,
      sortOrder: materials.length,
    });
    const nextMaterials = [...materials, next];
    const autoFillSourceMaterialId =
      company.autoFillSourceMaterialId ??
      (next.kind === 'txt' && next.displayName.includes('信息点记录') ? next.id : null);
    const researchProfile = autoFillSourceMaterialId === next.id
      ? this.tryParseResearchProfile(companyId, next)
      : company.researchProfile;

    const updated = await this.prisma.company.update({
      where: { id: companyId },
      data: {
        materials: nextMaterials as never,
        autoFillSourceMaterialId: autoFillSourceMaterialId ?? undefined,
        researchProfile: researchProfile as never,
      } as Prisma.CompanyUncheckedUpdateInput,
    });
    return { ok: true, company: this.serializeCompany(updated), material: next };
  }

  async replaceMaterial(companyId: string, materialId: string, file: { originalname: string; path: string }) {
    const company = (await this.prisma.company.findUnique({ where: { id: companyId } })) as CompanyWithMaterials | null;
    if (!company) throw new NotFoundException('Company not found');
    const materials = normalizeMaterials(company.materials);
    const target = materials.find((item) => item.id === materialId);
    if (!target) throw new NotFoundException('Material not found');

    removeStoredMaterial(companyId, target.storageKey);
    const replacement = {
      ...createStoredMaterialItem({
      companyId,
      originalFilename: file.originalname,
      sourcePath: file.path,
      sortOrder: target.sortOrder,
      }),
      id: target.id,
    };
    const nextMaterials = materials
      .map((item) => (item.id === materialId ? replacement : item))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const researchProfile = company.autoFillSourceMaterialId === materialId
      ? this.tryParseResearchProfile(companyId, replacement)
      : company.researchProfile;

    const updated = await this.prisma.company.update({
      where: { id: companyId },
      data: {
        materials: nextMaterials as never,
        researchProfile: researchProfile as never,
      } as Prisma.CompanyUncheckedUpdateInput,
    });
    return { ok: true, company: this.serializeCompany(updated), material: replacement };
  }

  async deleteMaterial(companyId: string, materialId: string) {
    const company = (await this.prisma.company.findUnique({ where: { id: companyId } })) as CompanyWithMaterials | null;
    if (!company) throw new NotFoundException('Company not found');
    const materials = normalizeMaterials(company.materials);
    const target = materials.find((item) => item.id === materialId);
    if (!target) throw new NotFoundException('Material not found');

    removeStoredMaterial(companyId, target.storageKey);
    const nextMaterials = materials
      .filter((item) => item.id !== materialId)
      .map((item, index) => ({ ...item, sortOrder: index }));
    const isAutoFillSource = company.autoFillSourceMaterialId === materialId;
    const updated = await this.prisma.company.update({
      where: { id: companyId },
      data: {
        materials: nextMaterials as never,
        autoFillSourceMaterialId: isAutoFillSource ? null : company.autoFillSourceMaterialId,
        researchProfile: isAutoFillSource ? Prisma.DbNull : company.researchProfile,
      } as Prisma.CompanyUncheckedUpdateInput,
    });
    return { ok: true, company: this.serializeCompany(updated) };
  }

  async reorderCompanyMaterials(companyId: string, materialIds: string[]) {
    const company = (await this.prisma.company.findUnique({ where: { id: companyId } })) as CompanyWithMaterials | null;
    if (!company) throw new NotFoundException('Company not found');
    const materials = normalizeMaterials(company.materials);
    const nextMaterials = reorderMaterials(materials, materialIds);
    if (nextMaterials.length !== materials.length) {
      throw new BadRequestException('Material order list is incomplete');
    }

    const updated = await this.prisma.company.update({
      where: { id: companyId },
      data: { materials: nextMaterials as never },
    });
    return { ok: true, company: this.serializeCompany(updated) };
  }

  async setAutoFillSource(companyId: string, materialId: string) {
    const company = (await this.prisma.company.findUnique({ where: { id: companyId } })) as CompanyWithMaterials | null;
    if (!company) throw new NotFoundException('Company not found');
    const materials = normalizeMaterials(company.materials);
    const target = materials.find((item) => item.id === materialId);
    if (!target) throw new NotFoundException('Material not found');
    if (target.kind !== 'txt') {
      throw new BadRequestException('Only txt materials can be used as auto fill source in current version');
    }

    const researchProfile = this.tryParseResearchProfile(companyId, target);
    const updated = await this.prisma.company.update({
      where: { id: companyId },
      data: {
        autoFillSourceMaterialId: materialId,
        researchProfile: researchProfile as never,
      } as Prisma.CompanyUncheckedUpdateInput,
    });
    return { ok: true, company: this.serializeCompany(updated) };
  }

  async importBaselineP01() {
    const files = ensureBaselineP01Files();
    if (files.length === 0) {
      throw new NotFoundException('P01 baseline folder not found');
    }

    const existing = (await this.prisma.company.findUnique({
      where: { id: 'company-p01-baseline' },
    })) as CompanyWithMaterials | null;
    const company = existing
      ? await this.prisma.company.update({
          where: { id: existing.id },
          data: {
            name: 'P01',
            roundLabel: 'P01',
            sector: '待从研究者文件同步',
            summary: 'P01 基线材料集',
            tags: ['P01', '基线材料'] as never,
            materials: [] as never,
          },
        })
      : await this.prisma.company.create({
          data: {
            id: 'company-p01-baseline',
            name: 'P01',
            roundLabel: 'P01',
            sector: '待从研究者文件同步',
            summary: 'P01 基线材料集',
            tags: ['P01', '基线材料'] as never,
            materials: [] as never,
            sortOrder: 1,
          },
        });

    for (const current of normalizeMaterials(company.materials)) {
      removeStoredMaterial(company.id, current.storageKey);
    }

    const materials: StoredMaterialItem[] = files.map((file, index) =>
      createStoredMaterialItem({
        companyId: company.id,
        originalFilename: basename(file.fullPath),
        sourcePath: file.fullPath,
        sortOrder: index,
      }),
    );
    const sourceMaterial =
      materials.find((item) => item.displayName.includes('信息点记录') && item.kind === 'txt') ?? null;
    const researchProfile = sourceMaterial ? this.tryParseResearchProfile(company.id, sourceMaterial) : null;

    const updated = await this.prisma.company.update({
      where: { id: company.id },
      data: {
        name: researchProfile?.companyCode || 'P01',
        roundLabel: researchProfile?.companyCode || 'P01',
        sector: researchProfile?.industry || '待完善',
        summary: researchProfile?.businessSummary || 'P01 基线材料集',
        materials: materials as never,
        autoFillSourceMaterialId: sourceMaterial?.id ?? null,
        researchProfile: researchProfile as never,
      },
    });
    return { ok: true, company: this.serializeCompany(updated) };
  }

  async getCaseLibraryOverview() {
    const cases = scanCaseLibrary();
    return {
      ok: true,
      rootDir: CASE_LIBRARY_ROOT,
      formalRootDir: FORMAL_CASE_LIBRARY_ROOT,
      practiceRootDir: PRACTICE_CASE_LIBRARY_ROOT,
      cases: cases.map((item) => ({
        folderName: item.folderName,
        caseCode: item.caseCode,
        companyName: item.companyName,
        sector: item.sector,
        usage: item.usage,
        participantMaterialCount: item.participantMaterials.length,
        diligenceMaterialCount: item.participantMaterials.filter((material) => material.participantRole === 'A').length,
        managerMaterialCount: item.participantMaterials.filter((material) => material.participantRole === 'B').length,
        sharedMaterialCount: item.participantMaterials.filter((material) => material.participantRole === 'shared').length,
        researchMaterialCount: item.researchMaterials.length,
        autoFillSourceRelativePath: item.autoFillSourceRelativePath,
      })),
    };
  }

  async importCaseLibrary() {
    const cases = scanCaseLibrary();
    if (cases.length === 0) {
      throw new NotFoundException('No case folders found in case library root');
    }

    const imported = await this.importCaseDefinitions(cases, { archiveStale: true, backupReason: 'library-import' });

    return {
      ok: true,
      importedCompanyIds: imported,
      totalImported: imported.length,
      rootDir: CASE_LIBRARY_ROOT,
      formalRootDir: FORMAL_CASE_LIBRARY_ROOT,
      practiceRootDir: PRACTICE_CASE_LIBRARY_ROOT,
    };
  }

  async replaceLibraryFromUpload(input: {
    files: Array<{ originalname: string; path: string }>;
    mode: 'selected' | 'all';
    companyIds?: string;
    relativePaths?: string;
  }) {
    if (!input.files?.length) {
      throw new BadRequestException('请先选择要上传的公司材料文件夹');
    }

    const companyIds = this.parseJsonArray(input.companyIds, 'companyIds');
    const relativePaths = this.parseJsonArray(input.relativePaths, 'relativePaths');
    if (relativePaths.length !== input.files.length) {
      throw new BadRequestException('上传文件路径信息不完整，请重新选择文件夹上传');
    }

    const tempRoot = storagePath('tmp', `case-library-upload-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    mkdirSync(tempRoot, { recursive: true });
    try {
      for (let index = 0; index < input.files.length; index += 1) {
        const relativePath = this.safeUploadRelativePath(relativePaths[index] || input.files[index].originalname);
        const target = resolve(tempRoot, relativePath);
        if (!target.startsWith(tempRoot)) {
          throw new BadRequestException('上传路径包含非法目录');
        }
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(input.files[index].path, target);
      }

      const importRoot = input.mode === 'all' ? this.findUploadedLibraryRoot(tempRoot) : tempRoot;
      const definitions = scanCaseLibrary(importRoot);
      this.assertUploadedCaseDefinitions(definitions);

      if (input.mode === 'all') {
        const imported = await this.importCaseDefinitions(definitions, { archiveStale: true, backupReason: 'upload-all' });
        return {
          ok: true,
          mode: 'all',
          importedCompanyIds: imported,
          totalImported: imported.length,
          cases: this.describeCaseDefinitions(definitions),
        };
      }

      if (companyIds.length === 0) {
        throw new BadRequestException('请选择要替换的公司');
      }
      const topFolders = this.topUploadedFolders(relativePaths);
      if (topFolders.length !== companyIds.length) {
        throw new BadRequestException(`已选择 ${companyIds.length} 家公司，但上传了 ${topFolders.length} 个公司文件夹，请一一对应后重试`);
      }
      if (definitions.length !== companyIds.length) {
        throw new BadRequestException(`识别到 ${definitions.length} 个有效公司材料文件夹，与已选择公司数量不一致`);
      }

      const companies = await this.prisma.company.findMany({ where: { id: { in: companyIds } } });
      if (companies.length !== companyIds.length) {
        throw new BadRequestException('部分目标公司不存在，请刷新材料管理页后重试');
      }
      const companyById = new Map(companies.map((company) => [company.id, company as CompanyWithMaterials]));
      const definitionsByFolder = new Map(definitions.map((definition) => [definition.folderName, definition]));
      let remainingDefinitions = topFolders.map((folder) => definitionsByFolder.get(folder)).filter(Boolean) as LibraryCaseDefinition[];
      if (remainingDefinitions.length !== companyIds.length) {
        throw new BadRequestException('上传文件夹无法与扫描结果对应，请确认每个公司文件夹下有 case.json、participant 和 research');
      }

      const imported: string[] = [];
      for (let index = 0; index < companyIds.length; index += 1) {
        const company = companyById.get(companyIds[index]);
        if (!company) throw new BadRequestException('目标公司不存在');
        const matchedIndex = remainingDefinitions.findIndex((definition) =>
          [definition.folderName, definition.caseCode, definition.roundLabel, definition.companyName]
            .map((item) => item.trim().toLowerCase())
            .includes((company.roundLabel || company.name).trim().toLowerCase()),
        );
        const [definition] = remainingDefinitions.splice(matchedIndex >= 0 ? matchedIndex : 0, 1);
        await this.replaceExistingCompanyWithDefinition(company, definition, `upload-selected-${Date.now()}`);
        imported.push(company.id);
      }

      return {
        ok: true,
        mode: 'selected',
        importedCompanyIds: imported,
        totalImported: imported.length,
        cases: this.describeCaseDefinitions(definitions),
      };
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
      for (const file of input.files) {
        rmSync(file.path, { force: true });
      }
    }
  }

  private async importCaseDefinitions(
    cases: LibraryCaseDefinition[],
    options: { archiveStale: boolean; backupReason: string },
  ) {
    if (cases.length === 0) {
      throw new NotFoundException('No case folders found in case library root');
    }

    const imported: string[] = [];
    for (const definition of cases) {
      const companyId = this.buildLibraryCompanyId(definition.caseCode, definition.usage);
      const existing = (await this.prisma.company.findUnique({
        where: { id: companyId },
      })) as CompanyWithMaterials | null;

      if (existing) {
        this.backupCompanyMaterials(existing, options.backupReason);
      }

      const baseCompany = existing
        ? await this.prisma.company.update({
            where: { id: companyId },
            data: {
              name: definition.companyName,
              roundLabel: definition.roundLabel,
              sector: definition.sector,
              summary: definition.summary,
              usage: definition.usage,
              tags: definition.tags as never,
              materials: [] as never,
              sortOrder: definition.sortOrder,
            },
          })
        : await this.prisma.company.create({
            data: {
              id: companyId,
              name: definition.companyName,
              roundLabel: definition.roundLabel,
              sector: definition.sector,
              summary: definition.summary,
              usage: definition.usage,
              tags: definition.tags as never,
              materials: [] as never,
              sortOrder: definition.sortOrder,
            },
          });

      if (existing) {
        for (const current of normalizeMaterials(existing.materials)) {
          removeStoredMaterial(existing.id, current.storageKey);
        }
      }

      const allMaterials = [...definition.participantMaterials, ...definition.researchMaterials];
      const participantPaths = new Set(definition.participantMaterials.map((item) => item.relativePath));
      const participantRoleByPath = new Map(
        definition.participantMaterials.map((item) => [item.relativePath, item.participantRole] as const),
      );
      const materials: StoredMaterialItem[] = allMaterials.map((file, index) => {
        const isParticipantMaterial = participantPaths.has(file.relativePath);
        return createStoredMaterialItem({
          companyId,
          originalFilename: file.displayName,
          displayName: file.displayName,
          sourcePath: file.fullPath,
          sortOrder: index,
          metadata: {
            audience: isParticipantMaterial ? 'participant' : 'research',
            participantRole: isParticipantMaterial ? participantRoleByPath.get(file.relativePath) ?? 'shared' : null,
            importRelativePath: file.relativePath,
            importFolderName: definition.folderName,
            importedFromLibrary: true,
          },
        });
      });

      const sourceMaterial =
        materials.find((item) => item.metadata.importRelativePath === definition.autoFillSourceRelativePath) ?? null;
      const researchProfile = sourceMaterial ? this.tryParseResearchProfile(baseCompany.id, sourceMaterial) : null;

      await this.prisma.company.update({
        where: { id: baseCompany.id },
        data: {
          materials: materials as never,
          autoFillSourceMaterialId: sourceMaterial?.id ?? null,
          researchProfile: researchProfile as never,
        },
      });
      imported.push(baseCompany.id);
    }

    if (options.archiveStale) {
      await this.archiveStaleLibraryCompanies(imported);
    }

    return imported;
  }

  private async archiveStaleLibraryCompanies(activeCompanyIds: string[]) {
    await this.prisma.company.updateMany({
      where: {
        id: { startsWith: 'company-library-', notIn: activeCompanyIds },
        usage: { in: ['formal', 'practice'] },
      },
      data: { usage: 'legacy' },
    });
  }

  private parseJsonArray(value: string | undefined, fieldName: string) {
    if (!value) return [];
    try {
      const parsed = JSON.parse(value);
      if (!Array.isArray(parsed)) throw new Error('not array');
      return parsed.map((item) => String(item));
    } catch {
      throw new BadRequestException(`${fieldName} 格式错误`);
    }
  }

  private safeUploadRelativePath(value: string) {
    const normalized = value
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .split('/')
      .filter((segment) => segment && segment !== '.' && segment !== '..')
      .join('/');
    if (!normalized) throw new BadRequestException('上传文件路径为空');
    return normalized;
  }

  private topUploadedFolders(paths: string[]) {
    return Array.from(new Set(paths.map((path) => this.safeUploadRelativePath(path).split('/')[0]).filter(Boolean))).sort();
  }

  private findUploadedLibraryRoot(tempRoot: string) {
    const candidates = [
      tempRoot,
      ...readdirSync(tempRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(tempRoot, entry.name)),
    ];
    for (const candidate of candidates) {
      const names = new Set(
        readdirSync(candidate, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name),
      );
      if (names.has('正式') || names.has('测试轮')) return candidate;
    }
    return tempRoot;
  }

  private assertUploadedCaseDefinitions(definitions: LibraryCaseDefinition[]) {
    if (definitions.length === 0) {
      throw new BadRequestException('未识别到有效公司材料文件夹，请检查目录结构');
    }
    const invalid = definitions
      .map((definition) => {
        const shared = definition.participantMaterials.filter((material) => material.participantRole === 'shared').length;
        const diligence = definition.participantMaterials.filter((material) => material.participantRole === 'A').length;
        const manager = definition.participantMaterials.filter((material) => material.participantRole === 'B').length;
        const problems: string[] = [];
        if (definition.participantMaterials.length === 0) problems.push('缺少 participant 材料');
        if (diligence === 0) problems.push('缺少 participant/diligence A 材料');
        if (manager === 0) problems.push('缺少 participant/manager B 材料');
        if (shared === 0) problems.push('缺少 participant/shared 共享材料');
        if (definition.researchMaterials.length === 0) problems.push('缺少 research 材料');
        return problems.length ? `${definition.folderName}: ${problems.join('，')}` : null;
      })
      .filter(Boolean);
    if (invalid.length > 0) {
      throw new BadRequestException(`材料结构不符合要求：${invalid.join('；')}`);
    }
  }

  private describeCaseDefinitions(definitions: LibraryCaseDefinition[]) {
    return definitions.map((definition) => ({
      folderName: definition.folderName,
      caseCode: definition.caseCode,
      companyName: definition.companyName,
      usage: definition.usage,
      participantMaterialCount: definition.participantMaterials.length,
      diligenceMaterialCount: definition.participantMaterials.filter((material) => material.participantRole === 'A').length,
      managerMaterialCount: definition.participantMaterials.filter((material) => material.participantRole === 'B').length,
      sharedMaterialCount: definition.participantMaterials.filter((material) => material.participantRole === 'shared').length,
      researchMaterialCount: definition.researchMaterials.length,
    }));
  }

  private backupCompanyMaterials(company: CompanyWithMaterials, reason: string) {
    const materials = normalizeMaterials(company.materials);
    if (materials.length === 0) return;
    const backupRoot = storagePath('material_backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-${reason}`, company.id);
    for (const material of materials) {
      const source = storagePath('materials', company.id, material.storageKey);
      if (!existsSync(source)) continue;
      const target = join(backupRoot, material.storageKey);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
    }
  }

  private async replaceExistingCompanyWithDefinition(
    company: CompanyWithMaterials,
    definition: LibraryCaseDefinition,
    backupReason: string,
  ) {
    this.backupCompanyMaterials(company, backupReason);
    for (const current of normalizeMaterials(company.materials)) {
      removeStoredMaterial(company.id, current.storageKey);
    }

    const allMaterials = [...definition.participantMaterials, ...definition.researchMaterials];
    const participantPaths = new Set(definition.participantMaterials.map((item) => item.relativePath));
    const participantRoleByPath = new Map(
      definition.participantMaterials.map((item) => [item.relativePath, item.participantRole] as const),
    );
    const materials: StoredMaterialItem[] = allMaterials.map((file, index) => {
      const isParticipantMaterial = participantPaths.has(file.relativePath);
      return createStoredMaterialItem({
        companyId: company.id,
        originalFilename: file.displayName,
        displayName: file.displayName,
        sourcePath: file.fullPath,
        sortOrder: index,
        metadata: {
          audience: isParticipantMaterial ? 'participant' : 'research',
          participantRole: isParticipantMaterial ? participantRoleByPath.get(file.relativePath) ?? 'shared' : null,
          importRelativePath: file.relativePath,
          importFolderName: definition.folderName,
          importedFromLibrary: true,
          uploadedReplacement: true,
        },
      });
    });

    const sourceMaterial =
      materials.find((item) => item.metadata.importRelativePath === definition.autoFillSourceRelativePath) ?? null;
    const researchProfile = sourceMaterial ? this.tryParseResearchProfile(company.id, sourceMaterial) : null;

    await this.prisma.company.update({
      where: { id: company.id },
      data: {
        name: definition.companyName,
        roundLabel: definition.roundLabel,
        sector: definition.sector,
        summary: definition.summary,
        usage: company.usage ?? definition.usage,
        tags: definition.tags as never,
        materials: materials as never,
        autoFillSourceMaterialId: sourceMaterial?.id ?? null,
        researchProfile: researchProfile as never,
        sortOrder: company.sortOrder,
      },
    });
  }

  async initSessionTasks(sessionCode: string) {
    const session = await this.prisma.session.findUnique({ where: { code: sessionCode } });
    if (!session) return { ok: false, error: 'session not found' };
    await this.prisma.taskAssignment.deleteMany({ where: { sessionId: session.id } });

    const companies = (await this.prisma.company.findMany({ orderBy: { sortOrder: 'asc' } })).filter((company) => this.isUsableCompany(company));
    const formalCompanies = companies.filter((company) => (company.usage ?? 'formal') === 'formal');
    const practiceCompanies = companies.filter((company) => (company.usage ?? 'formal') === 'practice');
    if (formalCompanies.length === 0) {
      throw new BadRequestException('No usable companies with uploaded materials are available');
    }
    const practiceCompany = practiceCompanies[0] ?? formalCompanies[0];
    if (practiceCompany) {
      await this.prisma.taskAssignment.create({
        data: {
          sessionId: session.id,
          companyId: practiceCompany.id,
          phase: ExperimentPhase.PRACTICE,
          sortOrder: 0,
          sequenceIndex: 0,
        },
      });
    }

    const shuffled = [...formalCompanies].sort(() => Math.random() - 0.5);
    for (let i = 0; i < shuffled.length; i++) {
      await this.prisma.taskAssignment.create({
        data: {
          sessionId: session.id,
          companyId: shuffled[i].id,
          phase: ExperimentPhase.FORMAL,
          sortOrder: i + 1,
          sequenceIndex: i + 1,
        },
      });
    }
    return { ok: true, tasksCreated: shuffled.length + (practiceCompany ? 1 : 0) };
  }

  async clearSessions() {
    await this.prisma.taskProgress.deleteMany({});
    await this.prisma.taskSnapshot.deleteMany({});
    await this.prisma.questionnaireResponse.deleteMany({});
    await this.prisma.questionnaireDraft.deleteMany({});
    await this.prisma.sideTaskExposureLog.deleteMany({});
    await this.prisma.sideTaskPlan.deleteMany({});
    await this.prisma.sideTaskSessionConfig.deleteMany({});
    await this.prisma.aiMessageLog.deleteMany({});
    await this.prisma.experimentEvent.deleteMany({});
    await this.prisma.randomizationAudit.deleteMany({});
    await this.prisma.sessionSegmentState.deleteMany({});
    await this.prisma.taskAssignment.deleteMany({});
    await this.prisma.pairing.deleteMany({});
    await this.prisma.experimentConditionSlot.updateMany({
      where: { assignedSessionId: { not: null } },
      data: { status: 'AVAILABLE', assignedSessionId: null, assignedSessionCode: null, assignedAt: null },
    });
    await this.prisma.session.deleteMany({});
    await this.prisma.participant.updateMany({ data: { role: null } });
    return {
      ok: true,
      message: '已清空全部实验运行数据，并重置参与者临时角色字段',
    };
  }

  async deleteSessions(input: { codes?: string[]; ids?: string[] }) {
    const codes = (input.codes ?? []).map((code) => code.trim().toUpperCase()).filter(Boolean);
    const ids = (input.ids ?? []).map((id) => id.trim()).filter(Boolean);
    if (codes.length === 0 && ids.length === 0) {
      return { ok: true, deleted: 0 };
    }

    const sessions = await this.prisma.session.findMany({
      where: {
        OR: [
          codes.length ? { code: { in: codes } } : undefined,
          ids.length ? { id: { in: ids } } : undefined,
        ].filter(Boolean) as Prisma.SessionWhereInput[],
      },
      include: { pairings: true },
    });
    const sessionIds = sessions.map((session) => session.id);
    const participantIds = Array.from(new Set(
      sessions.flatMap((session) =>
        session.pairings.flatMap((pairing) => [pairing.participantAId, pairing.participantBId]).filter(Boolean),
      ),
    )) as string[];

    if (sessionIds.length === 0) {
      return { ok: true, deleted: 0 };
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.taskProgress.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.taskSnapshot.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.questionnaireResponse.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.questionnaireDraft.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.sideTaskExposureLog.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.sideTaskPlan.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.sideTaskSessionConfig.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.aiMessageLog.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.experimentEvent.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.randomizationAudit.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.sessionSegmentState.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.taskAssignment.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.pairing.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.experimentConditionSlot.updateMany({
        where: { assignedSessionId: { in: sessionIds } },
        data: { status: 'AVAILABLE', assignedSessionId: null, assignedSessionCode: null, assignedAt: null },
      });
      await tx.session.deleteMany({ where: { id: { in: sessionIds } } });
      if (participantIds.length > 0) {
        await tx.participant.updateMany({ where: { id: { in: participantIds } }, data: { role: null } });
      }
    });

    return { ok: true, deleted: sessionIds.length, releasedParticipantIds: participantIds };
  }

  async getSessions() {
    const sessions = await this.prisma.session.findMany({
      where:{status:{notIn:['QUEUE_ENDED','WAITING']}},
      orderBy: { createdAt: 'desc' },
      include: {
        experimentRun: {
          select: { id: true, code: true, name: true, status: true },
        },
        pairings: {
          include: {
            participantA: { select: { id: true, phone: true, role: true } },
            participantB: { select: { id: true, phone: true, role: true } },
          },
        },
        segmentStates: {
          orderBy: { segmentIndex: 'asc' },
        },
        tasks: {
          orderBy: { sortOrder: 'asc' },
          include: { company: { select: { id: true, name: true } } },
        },
        sideTaskConfig: true,
        questionnaireAnswers: { where: { phase: 'FORMAL' }, select: { participantId: true, segmentIndex: true } },
        questionnaireDrafts: { where: { phase: 'FORMAL' }, select: { participantId: true, segmentIndex: true } },
        experimentEvents: { where: { eventType: { in: ['survey_opened', 'survey_submit_attempt', 'survey_submit_failed'] } },
          select: { participantId: true, segmentIndex: true } },
      },
    });

    // Attach plan stats per session
    const sessionsWithSideTask = await Promise.all(
      sessions.map(async (session) => {
        const plans = await this.prisma.sideTaskPlan.findMany({
          where: { sessionId: session.id },
          select: {
            segmentIndex: true,
            isArchivedAtSegmentEnd: true,
            releasedAt: true,
            exposureLogs: {
              where: { eventType: 'side_task_answered' },
              select: { id: true },
              take: 1,
            },
          },
        });

        const segmentMap = new Map<number, { total: number; released: number; answered: number; archived: number }>();
        for (const plan of plans) {
          const existing = segmentMap.get(plan.segmentIndex) ?? { total: 0, released: 0, answered: 0, archived: 0 };
          existing.total++;
          if (plan.releasedAt) existing.released++;
          if (plan.exposureLogs.length > 0) existing.answered++;
          if (plan.isArchivedAtSegmentEnd && plan.exposureLogs.length === 0) existing.archived++;
          segmentMap.set(plan.segmentIndex, existing);
        }

        const planStats = Array.from(segmentMap.entries())
          .sort(([a], [b]) => a - b)
          .map(([segmentIndex, stats]) => ({ segmentIndex, ...stats }));

        const { questionnaireAnswers, questionnaireDrafts, experimentEvents, ...rest } = session;
        const surveyOverview = session.pairings.flatMap(pair =>
          [pair.participantAId, pair.participantBId].map((id, i) => ({
            role: i ? 'B' : 'A',
            states: [2, 4, 6, 99].map(index => {
              const matches = (r: { participantId: string | null; segmentIndex: number | null }) =>
                r.participantId === id && r.segmentIndex === index;
              return questionnaireAnswers.some(matches) ? '已提交' : questionnaireDrafts.some(matches)
                ? '仅草稿' : experimentEvents.some(matches) ? '有操作未提交' : '无记录';
            }),
          })));
        return { ...rest, planStats, surveyOverview };
      }),
    );

    return { ok: true, sessions: sessionsWithSideTask };
  }

  async exportData() {
    const sessions = await this.prisma.session.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        pairings: {
          include: {
            participantA: { select: { id: true, phone: true, role: true } },
            participantB: { select: { id: true, phone: true, role: true } },
          },
        },
        segmentStates: { orderBy: { segmentIndex: 'asc' } },
        tasks: {
          orderBy: { sortOrder: 'asc' },
          include: { company: true, snapshots: { orderBy: { createdAt: 'asc' } } },
        },
        progresses: {
          orderBy: { createdAt: 'asc' },
          include: { participant: { select: { id: true, phone: true, role: true } } },
        },
        snapshots: {
          orderBy: { createdAt: 'asc' },
        },
        sideTaskConfig: true,
        randomizationAudit: true,
        aiMessages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const companies = await this.prisma.company.findMany({ orderBy: { sortOrder: 'asc' } });
    return {
      ok: true,
      exportedAt: new Date().toISOString(),
      companies: companies.map((company) => this.serializeCompany(company)),
      sessions,
    };
  }

  private tryParseResearchProfile(companyId: string, material: StoredMaterialItem) {
    if (material.kind !== 'txt') return null;
    const filePath = storagePath('materials', companyId, material.storageKey);
    const raw = readUtf8File(filePath);
    return parseResearchProfileFromText(raw);
  }

  private buildLibraryCompanyId(caseCode: string, usage: string = 'formal') {
    const normalized = caseCode.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const usageKey = usage === 'practice' ? 'practice' : 'formal';
    return `company-library-${usageKey}-${normalized || 'case'}`;
  }

  private serializeCompany(company: {
    id: string;
    name: string;
    roundLabel: string;
    sector: string;
    usage?: string;
    tags: unknown;
    summary: string;
    materials: unknown;
    researchProfile?: unknown;
    autoFillSourceMaterialId?: string | null;
    sortOrder: number;
  }, fallbackCompany?: {
    id: string;
    materials: unknown;
    researchProfile?: unknown;
    autoFillSourceMaterialId?: string | null;
  } | null) {
    const usingFallback = !this.isUsableCompany(company) && fallbackCompany && this.isUsableCompany(fallbackCompany);
    const sourceCompany = usingFallback ? fallbackCompany : company;
    const materials = normalizeMaterials(sourceCompany.materials).map((item) => ({
      ...item,
      url: buildMaterialPublicUrl(sourceCompany.id, item.storageKey),
    }));
    return {
      id: company.id,
      name: company.name,
      roundLabel: company.roundLabel,
      sector: company.sector,
      usage: company.usage ?? 'formal',
      tags: Array.isArray(company.tags) ? company.tags : [],
      summary: company.summary,
      materials,
      researchProfile: usingFallback ? sourceCompany.researchProfile ?? null : company.researchProfile ?? null,
      autoFillSourceMaterialId: usingFallback
        ? sourceCompany.autoFillSourceMaterialId ?? null
        : company.autoFillSourceMaterialId ?? null,
      sortOrder: company.sortOrder,
    };
  }

  private normalizeAiLevels(levels: string[]) {
    const normalize = (value?: string) =>
      value?.toUpperCase() === 'ADVANCED' ? AiLevel.ADVANCED : AiLevel.BASIC;

    return [
      normalize(levels?.[0]),
      normalize(levels?.[1]),
      normalize(levels?.[2]),
    ] as const;
  }

  private validateBatchSizes(raw: string): string {
    const parts = raw.split(',').map((s) => Number(s.trim()));
    if (parts.some((n) => isNaN(n) || n < 1 || !Number.isInteger(n))) {
      throw new BadRequestException('batchSizes 必须是逗号分隔的正整数');
    }
    const sum = parts.reduce((a, b) => a + b, 0);
    if (sum !== 40) {
      throw new BadRequestException(`batchSizes 总和必须等于 40，当前为 ${sum}`);
    }
    return parts.join(',');
  }

  private async ensureExperimentConfig() {
    let config = await this.prisma.experimentConfig.findUnique({
      where: { id: 'default' },
      include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
    });

    if (!config) {
      const template = await this.ensureDefaultTemplate();
      const practiceTemplate = await this.ensureDefaultPracticeQuizTemplate();
      config = await this.prisma.experimentConfig.create({
        data: {
          id: 'default',
          activeExperimentMode: 'manual',
          experimentModeSettings: DEFAULT_EXPERIMENT_MODE_SETTINGS as Prisma.InputJsonValue,
          instructionBlocks: DEFAULT_INSTRUCTION_BLOCKS as Prisma.InputJsonValue,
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
    } else if (!config.practiceQuizTemplateId) {
      const practiceTemplate = await this.ensureDefaultPracticeQuizTemplate();
      config = await this.prisma.experimentConfig.update({
        where: { id: config.id },
        data: {
          practiceDurationMinutes: config.practiceDurationMinutes || 5.5,
          practiceQuizTemplateId: practiceTemplate.id,
          practiceQuizPassCount: config.practiceQuizPassCount || 0,
        },
        include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
      });
    }
    if (config.activeQuestionnaireTemplateId !== FORMAL_QUESTIONNAIRE_TEMPLATE_ID) {
      const template = await this.ensureDefaultTemplate();
      config = await this.prisma.experimentConfig.update({
        where: { id: config.id },
        data: {
          activeQuestionnaireTemplateId: template.id,
        },
        include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
      });
    } else if (
      config.activeQuestionnaireTemplate?.title.includes('?') ||
      !this.hasFormalQuestionnaireShape(config.activeQuestionnaireTemplate?.items)
    ) {
      await this.ensureDefaultTemplate();
      const refreshed = await this.prisma.experimentConfig.findUnique({
        where: { id: 'default' },
        include: { activeQuestionnaireTemplate: true, practiceQuizTemplate: true },
      });
      if (refreshed) config = refreshed;
    }

    return config;
  }

  private hasFormalQuestionnaireShape(value: unknown) {
    return Boolean(
      value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        (value as Record<string, unknown>).segmentSurvey &&
        (value as Record<string, unknown>).postSurvey,
    );
  }

  private normalizeExperimentMode(value?: string): ExperimentMode {
    const next = String(value ?? 'manual') as ExperimentMode;
    return EXPERIMENT_MODES.has(next) ? next : 'manual';
  }

  private normalizeAiLevel(value?: unknown) {
    return String(value ?? 'BASIC').toUpperCase() === 'ADVANCED' ? 'ADVANCED' : 'BASIC';
  }

  private normalizeDispatchMode(value?: unknown) {
    return String(value ?? 'continuous') === 'batch' ? 'batch' : 'continuous';
  }

  private normalizeNarrativeGroup(value?: unknown) {
    return String(value ?? 'neutral_info') === 'coop_narrative' ? 'coop_narrative' : 'neutral_info';
  }

  private normalizeExperimentModeSettings(value: unknown) {
    const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const aiUpgrade = raw.ai_upgrade && typeof raw.ai_upgrade === 'object'
      ? raw.ai_upgrade as Record<string, unknown>
      : {};
    const sideReminder = raw.side_reminder && typeof raw.side_reminder === 'object'
      ? raw.side_reminder as Record<string, unknown>
      : {};
    const coopNarrative = raw.coop_narrative && typeof raw.coop_narrative === 'object'
      ? raw.coop_narrative as Record<string, unknown>
      : {};

    return {
      ai_upgrade: {
        fixedSideDispatchMode: this.normalizeDispatchMode(
          aiUpgrade.fixedSideDispatchMode ?? DEFAULT_EXPERIMENT_MODE_SETTINGS.ai_upgrade.fixedSideDispatchMode,
        ),
        fixedNarrativeGroup: this.normalizeNarrativeGroup(
          aiUpgrade.fixedNarrativeGroup ?? DEFAULT_EXPERIMENT_MODE_SETTINGS.ai_upgrade.fixedNarrativeGroup,
        ),
      },
      side_reminder: {
        fixedAiLevel: this.normalizeAiLevel(
          sideReminder.fixedAiLevel ?? DEFAULT_EXPERIMENT_MODE_SETTINGS.side_reminder.fixedAiLevel,
        ),
        fixedNarrativeGroup: this.normalizeNarrativeGroup(
          sideReminder.fixedNarrativeGroup ?? DEFAULT_EXPERIMENT_MODE_SETTINGS.side_reminder.fixedNarrativeGroup,
        ),
      },
      coop_narrative: {
        fixedAiLevel: this.normalizeAiLevel(
          coopNarrative.fixedAiLevel ?? DEFAULT_EXPERIMENT_MODE_SETTINGS.coop_narrative.fixedAiLevel,
        ),
        fixedSideDispatchMode: this.normalizeDispatchMode(
          coopNarrative.fixedSideDispatchMode ?? DEFAULT_EXPERIMENT_MODE_SETTINGS.coop_narrative.fixedSideDispatchMode,
        ),
      },
    };
  }

  private normalizeInstructionBlocks(value: unknown) {
    const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return Object.fromEntries(
      Object.entries(DEFAULT_INSTRUCTION_BLOCKS).map(([key, fallback]) => [
        key,
        typeof raw[key] === 'string'
          ? String(raw[key]).replace(
              '下一阶段起，AI 辅助功能已升级，您可以上传图片并使用更强模型辅助分析。',
              '下一阶段起，AI 辅助功能已升级，你可以截图或粘贴图片，并使用更强模型辅助分析。',
            )
          : fallback,
      ]),
    );
  }

  private async ensureBaselineCompanyIfMissing() {
    const companies = await this.prisma.company.findMany();
    const hasUsableCompany = companies.some((company) => this.isUsableCompany(company));
    if (hasUsableCompany) return;
    await this.importBaselineP01();
  }

  private isUsableCompany(company: {
    materials: unknown;
    autoFillSourceMaterialId?: string | null;
  }) {
    const materials = normalizeMaterials(company.materials);
    if (materials.length === 0) return false;
    const allStored = materials.every((item) => Boolean(item.storageKey));
    if (!allStored) return false;
    if (!company.autoFillSourceMaterialId) return true;
    return materials.some((item) => item.id === company.autoFillSourceMaterialId);
  }

  async getAiSettings() {
    let settings = await this.prisma.aiSettings.findUnique({ where: { id: 'default' } });
    if (!settings) {
      settings = await this.prisma.aiSettings.create({ data: { id: 'default' } });
    }
    return {
      ok: true,
      settings: {
        aiConfigVersion: settings.basicModel === flashModel && settings.advancedModel === flashModel &&
          settings.systemPromptMain.trim() && settings.systemPromptSide.trim() ? aiProfile(settings).id : null,
        basicThinking: false,
        advancedThinking: true,
        advancedReasoningEffort: 'high',
        basicBaseUrl: settings.basicBaseUrl,
        basicModel: settings.basicModel,
        basicApiKey: settings.basicApiKey ? '••••' + settings.basicApiKey.slice(-4) : '',
        basicContextLimit: settings.basicContextLimit,
        advancedBaseUrl: settings.advancedBaseUrl,
        advancedModel: settings.advancedModel,
        advancedApiKey: settings.advancedApiKey ? '••••' + settings.advancedApiKey.slice(-4) : '',
        advancedContextLimit: settings.advancedContextLimit,
        basicDisplayName: settings.basicDisplayName || 'aiseek',
        advancedDisplayName: settings.advancedDisplayName || 'aiseek pro',
        systemPromptMain: settings.systemPromptMain || '',
        systemPromptSide: settings.systemPromptSide || '',
      },
    };
  }

  async saveAiSettings(input: {
    basicBaseUrl?: string;
    basicModel?: string;
    basicApiKey?: string;
    basicContextLimit?: number;
    advancedBaseUrl?: string;
    advancedModel?: string;
    advancedApiKey?: string;
    advancedContextLimit?: number;
    basicDisplayName?: string;
    advancedDisplayName?: string;
    systemPromptMain?: string;
    systemPromptSide?: string;
  }) {
    const data: Record<string, unknown> = {};
    if (input.basicBaseUrl !== undefined) data.basicBaseUrl = input.basicBaseUrl;
    if (input.basicModel !== undefined) data.basicModel = input.basicModel;
    if (input.basicContextLimit !== undefined) data.basicContextLimit = Math.max(1, Number(input.basicContextLimit) || 20);
    if (input.advancedBaseUrl !== undefined) data.advancedBaseUrl = input.advancedBaseUrl;
    if (input.advancedModel !== undefined) data.advancedModel = input.advancedModel;
    if (input.advancedContextLimit !== undefined) data.advancedContextLimit = Math.max(1, Number(input.advancedContextLimit) || 20);
    if (input.basicDisplayName !== undefined) data.basicDisplayName = input.basicDisplayName.trim() || 'aiseek';
    if (input.advancedDisplayName !== undefined) data.advancedDisplayName = input.advancedDisplayName.trim() || 'aiseek pro';

    // API Key: only update if provided and not the masked placeholder
    for (const field of ['basicApiKey', 'advancedApiKey'] as const) {
      const key = input[field]?.trim();
      if (!key || key.startsWith('••••')) continue;
      if (key.length < 8 || /\s/.test(key)) throw new BadRequestException('密钥格式错误');
      data[field] = key;
    }

    // System prompts: save as-is
    for (const value of [input.systemPromptMain, input.systemPromptSide]) {
      if (value !== undefined && typeof value !== 'string') throw new BadRequestException('系统提示词必须是文本');
    }
    if (input.systemPromptMain !== undefined) data.systemPromptMain = input.systemPromptMain;
    if (input.systemPromptSide !== undefined) data.systemPromptSide = input.systemPromptSide;

    await this.prisma.$transaction(async tx => {
      const existing = await tx.aiSettings.findUnique({ where: { id: 'default' } });
      const settings = existing
        ? await tx.aiSettings.update({ where: { id: 'default' }, data })
        : await tx.aiSettings.create({ data: { id: 'default', ...data } });
      validateFlash(settings);
      requirePrompts(settings);
      if (existing && (existing.basicModel !== settings.basicModel || existing.advancedModel !== settings.advancedModel ||
          existing.basicBaseUrl !== settings.basicBaseUrl || existing.advancedBaseUrl !== settings.advancedBaseUrl)) {
        if (!data.basicApiKey || !data.advancedApiKey) throw new BadRequestException('切换供应商需重新填写两档密钥');
        if (existing.basicModel !== flashModel || existing.advancedModel !== flashModel) {
          await tx.aiSettings.upsert({ where: { id: legacySettings }, create: { ...existing, id: legacySettings }, update: {} });
        }
      }
      if (!settings.basicApiKey || !settings.advancedApiKey) throw new BadRequestException('请配置两档密钥');
    });
    return this.getAiSettings();
  }

  private probing = new Set<AiLevel>();

  async probeAi(level: AiLevel) {
    if (level !== 'BASIC' && level !== 'ADVANCED') throw new BadRequestException('无效档位');
    if (this.probing.has(level)) throw new BadRequestException('该档位正在测试');
    this.probing.add(level);
    try {
      const settings = await this.prisma.aiSettings.findUniqueOrThrow({ where: { id: 'default' } });
      const metadata = inference(level, aiProfile(settings).id);
      const startedAt = Date.now();
      await withProviderDeadline(undefined, 60000, signal => askFlash({
        key: level === 'BASIC' ? settings.basicApiKey : settings.advancedApiKey,
        level, metadata, signal, startedAt, stream: true, probe: true, onText: () => undefined,
        messages: [{ role: 'user', content: '只回复数字：12 加 19 等于多少？' }],
      }));
      return { ...metadata, totalMs: Date.now() - startedAt };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('连接失败或超时，请检查已保存的配置');
    } finally { this.probing.delete(level); }
  }

  private async ensureDefaultTemplate(): Promise<QuestionnaireTemplate> {
    return this.prisma.questionnaireTemplate.upsert({
      where: { id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID },
      update: {
        title: '实验后问卷',
        items: formalQuestionnaireTemplateJson(),
        isActive: true,
      },
      create: {
        id: FORMAL_QUESTIONNAIRE_TEMPLATE_ID,
        title: '实验后问卷',
        isActive: true,
        items: formalQuestionnaireTemplateJson(),
      },
    });
  }

  private normalizeFormalQuestionnaireTemplate(value: FormalQuestionnaireInput): Prisma.InputJsonValue {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const row = value as Record<string, unknown>;
      if (row.schemaVersion && row.segmentSurvey && row.postSurvey) {
        return row as Prisma.InputJsonValue;
      }
    }
    return formalQuestionnaireTemplateJson();
  }

  private async ensureDefaultPracticeQuizTemplate(): Promise<QuestionnaireTemplate> {
    return this.prisma.questionnaireTemplate.upsert({
      where: { id: 'default-practice-quiz' },
      update: {
        isActive: true,
      },
      create: {
        id: 'default-practice-quiz',
        title: '\u6d4b\u8bd5\u8f6e\u5f00\u59cb\u524d\u6d4b\u8bd5\u9898',
        isActive: true,
        items: [
          {
            id: 'pq1',
            prompt: '\u5c3d\u8c03\u5458\u5728\u5355\u5bb6\u516c\u53f8\u7684 5 \u5206\u949f\u65f6\u95f4\u5230\u540e\uff0c\u7cfb\u7edf\u4f1a\u5982\u4f55\u5904\u7406\uff1f',
            options: [
              '\u81ea\u52a8\u63d0\u4ea4\uff0c\u5e76\u5c06\u4fe1\u606f\u89e3\u9501\u7ed9\u6295\u8d44\u7ecf\u7406',
              '\u7ee7\u7eed\u4f5c\u7b54\uff0c\u76f4\u5230\u624b\u52a8\u63d0\u4ea4',
            ],
            correctOption: '\u81ea\u52a8\u63d0\u4ea4\uff0c\u5e76\u5c06\u4fe1\u606f\u89e3\u9501\u7ed9\u6295\u8d44\u7ecf\u7406',
          },
          {
            id: 'pq2',
            prompt: '\u6295\u8d44\u7ecf\u7406\u5728\u5c3d\u8c03\u4fe1\u606f\u89e3\u9501\u4e4b\u524d\uff0c\u662f\u5426\u53ef\u4ee5\u5148\u67e5\u770b\u81ea\u5df1\u7684\u6750\u6599\u5e76\u5199\u8349\u7a3f\uff1f',
            options: ['\u53ef\u4ee5', '\u4e0d\u53ef\u4ee5'],
            correctOption: '\u53ef\u4ee5',
          },
        ] as Prisma.InputJsonValue,
      },
    });
  }
}
