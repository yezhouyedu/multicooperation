import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { mkdirSync } from 'fs';
import { AdminService } from './admin.service';
import { ExportService } from '../recording/export.service';
import { storagePath } from '../storage-paths';
import { AdminAuthGuard } from './admin-auth.guard';

const TEMP_UPLOAD_DIR = storagePath('tmp');
mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });

@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly exportService: ExportService,
  ) {}

  @Get('participants')
  getParticipants() {
    return this.adminService.getParticipants();
  }

  @Post('participants')
  upsertParticipants(@Body() body: { entries: { phone: string }[] }) {
    return this.adminService.upsertParticipants(body.entries ?? []);
  }

  @Delete('participants/:id')
  deleteParticipant(@Param('id') id: string) {
    return this.adminService.deleteParticipant(id);
  }

  @Post('participants/delete-batch')
  deleteParticipants(@Body() body: { ids: string[] }) {
    return this.adminService.deleteParticipants(body.ids ?? []);
  }

  @Post('participants/set-active')
  setParticipantsActive(@Body() body: { isActive?: boolean }) {
    return this.adminService.setParticipantsActive(Boolean(body.isActive));
  }

  @Get('experiment-config')
  getExperimentConfig() {
    return this.adminService.getExperimentConfig();
  }

  @Post('experiment-config')
  saveExperimentConfig(@Body() body: {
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
    questionnaireItems: { id?: string; prompt: string; options: string[] }[];
    practiceQuizTitle?: string;
    practiceQuizItems: { id?: string; prompt: string; options: string[]; correctOption?: string }[];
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
  }) {
    return this.adminService.saveExperimentConfig(body);
  }

  @Get('companies')
  getCompanies() {
    return this.adminService.getCompanies();
  }

  @Get('companies/:companyId')
  getCompany(@Param('companyId') companyId: string) {
    return this.adminService.getCompany(companyId);
  }

  @Post('companies')
  upsertCompany(@Body() body: {
    id?: string;
    name: string;
    roundLabel: string;
    sector: string;
    tags: string[];
    summary: string;
    sortOrder?: number;
  }) {
    return this.adminService.upsertCompany(body);
  }

  @Post('companies/import-baseline/p01')
  importBaselineP01() {
    return this.adminService.importBaselineP01();
  }

  @Get('companies/library/overview')
  getCaseLibraryOverview() {
    return this.adminService.getCaseLibraryOverview();
  }

  @Post('companies/import-library')
  importCaseLibrary() {
    return this.adminService.importCaseLibrary();
  }

  @Get('online-integrity-config')
  getOnlineIntegrityConfig() {
    return this.adminService.getOnlineIntegrityConfig();
  }

  @Post('online-integrity-config')
  saveOnlineIntegrityConfig(@Body() body: {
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
    return this.adminService.saveOnlineIntegrityConfig(body);
  }

  @Get('experiment-runs')
  getExperimentRuns() {
    return this.adminService.getExperimentRuns();
  }

  @Post('manual-reminders')
  manualReminders(@Body() body:{policy:unknown}){return this.adminService.saveDebugPolicy(body.policy);}

  @Post('experiment-runs')
  createExperimentRun(@Body() body: { name?: string; policy?: unknown }) {
    return this.adminService.createExperimentRun(body.name,body.policy);
  }

  @Post('experiment-runs/:id/activate')
  activateExperimentRun(@Param('id') id: string) {
    return this.adminService.activateExperimentRun(id);
  }

  @Post('experiment-runs/:id/close')
  closeExperimentRun(@Param('id') id: string) {
    return this.adminService.closeExperimentRun(id);
  }

  @Delete('experiment-runs/:id')
  deleteExperimentRun(@Param('id') id: string) {
    return this.adminService.deleteExperimentRun(id);
  }

  @Post('experiment-runs/use-manual')
  useManualExperimentMode() {
    return this.adminService.useManualExperimentMode();
  }

  @Post('companies/library/replace-upload')
  @UseInterceptors(
    FilesInterceptor('files', 1000, {
      storage: diskStorage({
        destination: TEMP_UPLOAD_DIR,
      }),
    }),
  )
  replaceLibraryFromUpload(
    @UploadedFiles() files: Array<{ originalname: string; path: string }>,
    @Body() body: { mode?: 'selected' | 'all'; companyIds?: string; relativePaths?: string },
  ) {
    return this.adminService.replaceLibraryFromUpload({
      files,
      mode: body.mode === 'all' ? 'all' : 'selected',
      companyIds: body.companyIds,
      relativePaths: body.relativePaths,
    });
  }

  @Post('companies/:companyId/materials')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: TEMP_UPLOAD_DIR,
      }),
    }),
  )
  uploadMaterial(@Param('companyId') companyId: string, @UploadedFile() file: { originalname: string; path: string }) {
    return this.adminService.uploadMaterial(companyId, file);
  }

  @Post('companies/:companyId/materials/:materialId/replace')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: TEMP_UPLOAD_DIR,
      }),
    }),
  )
  replaceMaterial(
    @Param('companyId') companyId: string,
    @Param('materialId') materialId: string,
    @UploadedFile() file: { originalname: string; path: string },
  ) {
    return this.adminService.replaceMaterial(companyId, materialId, file);
  }

  @Delete('companies/:companyId/materials/:materialId')
  deleteMaterial(@Param('companyId') companyId: string, @Param('materialId') materialId: string) {
    return this.adminService.deleteMaterial(companyId, materialId);
  }

  @Patch('companies/:companyId/materials/reorder')
  reorderMaterials(@Param('companyId') companyId: string, @Body() body: { materialIds: string[] }) {
    return this.adminService.reorderCompanyMaterials(companyId, body.materialIds ?? []);
  }

  @Patch('companies/:companyId/materials/:materialId/auto-fill-source')
  setAutoFillSource(@Param('companyId') companyId: string, @Param('materialId') materialId: string) {
    return this.adminService.setAutoFillSource(companyId, materialId);
  }

  @Post('session/:code/init-tasks')
  initSessionTasks(@Param('code') code: string) {
    return this.adminService.initSessionTasks(code.toUpperCase());
  }

  @Post('clear-sessions')
  clearSessions() {
    return this.adminService.clearSessions();
  }

  @Post('sessions/delete-batch')
  deleteSessions(@Body() body: { codes?: string[]; ids?: string[] }) {
    return this.adminService.deleteSessions({
      codes: body.codes ?? [],
      ids: body.ids ?? [],
    });
  }

  @Get('sessions')
  getSessions() {
    return this.adminService.getSessions();
  }

  @Get('export')
  exportData(@Query('sessionCodes') sessionCodes?: string) {
    return this.exportService.createExportJob({
      sessionCodes: sessionCodes ? sessionCodes.split(',').map((item) => item.trim()).filter(Boolean) : [],
      includeIncompleteSessions: true,
    });
  }

  @Post('export-jobs')
  createExportJob(@Body() body: { sessionCodes?: string[]; includeIncompleteSessions?: boolean }) {
    return this.exportService.createExportJob({
      sessionCodes: body.sessionCodes ?? [],
      includeIncompleteSessions: body.includeIncompleteSessions ?? true,
    });
  }

  @Get('export-jobs/:jobId')
  getExportJob(@Param('jobId') jobId: string) {
    return this.exportService.getExportJob(jobId);
  }

  @Get('export-jobs/:jobId/download')
  async downloadExportJob(@Param('jobId') jobId: string, @Res() res: Response) {
    const file = await this.exportService.getDownloadPath(jobId);
    res.download(file.path, file.filename);
  }

  @Get('ai-settings')
  getAiSettings() {
    return this.adminService.getAiSettings();
  }

  @Post('ai-settings/probe')
  probeAi(@Body() body: { level: 'BASIC' | 'ADVANCED' }) {
    return this.adminService.probeAi(body.level);
  }

  @Post('ai-settings')
  saveAiSettings(@Body() body: {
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
    return this.adminService.saveAiSettings(body);
  }
}
