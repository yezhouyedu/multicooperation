import { Body, Controller, Get, Headers, MessageEvent, Param, Post, Query, Sse, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from '../admin/admin-auth.guard';
import { PreFormalGuard } from './presence.controller';
import { ParticipantRole, Prisma } from '@prisma/client';
import { Observable } from 'rxjs';
import { ExperimentService } from './experiment.service';
import { IdempotencyService } from '../idempotency/idempotency.service';

type EnterExperimentBody = {
  nickname?: string;
  role?: ParticipantRole;
};

type RecordProgressBody = {
  role: ParticipantRole;
  stage: string;
  payload?: Prisma.InputJsonValue;
};

type RecordTimestampEventBody = {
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

@Controller('experiment')
@UseGuards(PreFormalGuard)
export class ExperimentController {
  constructor(
    private readonly experimentService: ExperimentService,
    private readonly idempotency: IdempotencyService,
  ) {}

  private idem<T>(key: string | undefined, route: string, scope: string | undefined, handler: () => Promise<T> | T) {
    return this.idempotency.run(key, { route, scope }, handler);
  }

  @Post('session')
  createSession(@Body() body: EnterExperimentBody) {
    return this.experimentService.createSession(body);
  }

  @Post('session/:code/join')
  joinSession(@Param('code') code: string, @Body() body: EnterExperimentBody) {
    return this.experimentService.joinSession(code.toUpperCase(), body);
  }

  @Post('session/:code/start-practice')
  startPractice(@Param('code') code: string) {
    return this.experimentService.startPractice(code.toUpperCase());
  }

  @Get('session/:code/practice-quiz')
  getPracticeQuiz(@Param('code') code: string) {
    return this.experimentService.getPracticeQuiz(code.toUpperCase());
  }

  @Post('session/:code/practice-quiz')
  submitPracticeQuiz(
    @Param('code') code: string,
    @Body() body: { participantId: string; answers: Prisma.InputJsonValue },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'practice-quiz', `${sessionCode}:${body.participantId}`, () =>
      this.experimentService.submitPracticeQuiz(sessionCode, body.participantId, body.answers),
    );
  }

  @Post('session/:code/ready-practice')
  readyPractice(
    @Param('code') code: string,
    @Body() body: { participantId: string },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'ready-practice', `${sessionCode}:${body.participantId}`, () =>
      this.experimentService.readyPractice(sessionCode, body.participantId),
    );
  }

  @Post('session/:code/complete-practice')
  completePractice(@Param('code') code: string) {
    return this.experimentService.completePractice(code.toUpperCase());
  }

  @Post('session/:code/ready-formal')
  readyFormal(
    @Param('code') code: string,
    @Body() body: { participantId: string },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'ready-formal', `${sessionCode}:${body.participantId}`, () =>
      this.experimentService.readyFormal(sessionCode, body.participantId),
    );
  }

  @Post('session/:code/receipts')
  receipts(@Param('code') code:string,@Body() body:{participantId:string;segmentIndex:number;claim?:string;events:unknown[]}) {
    return this.experimentService.receipts(code.toUpperCase(),body);
  }

  @Post('session/:code/pre-segment-instruction/pulse')
  pulse(@Param('code') code:string,@Body() body:{participantId:string;segment:number;epoch:string;seq:number;elapsed:number;visible:boolean}) {
    return this.experimentService.readingPulse(code.toUpperCase(),body.participantId,body);
  }

  @Post('session/:code/pre-segment-instruction/open')
  openPreSegmentInstruction(
    @Param('code') code: string,
    @Body() body: { participantId: string },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'pre-segment-open', `${sessionCode}:${body.participantId}`, () =>
      this.experimentService.openPreSegmentInstruction(sessionCode, body.participantId),
    );
  }

  @Post('session/:code/pre-segment-instruction/complete')
  completePreSegmentInstruction(
    @Param('code') code: string,
    @Body() body: { participantId: string },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'pre-segment-complete', `${sessionCode}:${body.participantId}`, () =>
      this.experimentService.completePreSegmentInstruction(sessionCode, body.participantId),
    );
  }

  @Get('session/:code')
  getSessionState(@Param('code') code: string) {
    return this.experimentService.getSessionState(code.toUpperCase());
  }

  @Get('session/:code/runtime')
  getRuntime(@Param('code') code: string, @Query('participantId') participantId?: string) {
    return this.experimentService.getRuntime(code.toUpperCase(), participantId);
  }

  @Sse('session/:code/events')
  streamSessionEvents(
    @Param('code') code: string,
    @Query('participantId') participantId?: string,
    @Query('lastEventId') lastEventIdQuery?: string,
    @Headers('last-event-id') lastEventId?: string,
  ): Observable<MessageEvent> {
    return this.experimentService.createSessionEventStream(code.toUpperCase(), participantId, lastEventId ?? lastEventIdQuery);
  }

  @Post('session/:code/progress')
  recordProgress(
    @Param('code') code: string,
    @Body() body: RecordProgressBody,
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'record-progress', `${sessionCode}:${body.role}:${body.stage}`, () => this.experimentService.recordProgress({
      sessionCode,
      role: body.role,
      stage: body.stage,
      payload: body.payload,
    }));
  }

  @Post('session/:code/timestamps/event')
  recordTimestampEvent(@Param('code') code: string, @Body() body: RecordTimestampEventBody) {
    return this.experimentService.recordTimestampEvent(code.toUpperCase(), body);
  }

  @Post('session/:code/integrity/heartbeat')
  integrityHeartbeat(
    @Param('code') code: string,
    @Body() body: { participantId: string; lastValidActivityAt?: string; clientTime?: string },
  ) {
    return this.experimentService.integrityHeartbeat(code.toUpperCase(), body);
  }

  @Post('session/:code/integrity/event')
  recordIntegrityEvent(
    @Param('code') code: string,
    @Body() body: {
      participantId: string;
      eventType: string;
      clientTime?: string;
      intervalId?: string;
      payload?: Prisma.InputJsonValue;
    },
  ) {
    return this.experimentService.recordIntegrityEvent(code.toUpperCase(), body);
  }

  @Post('session/:code/integrity/quit')
  formalQuit(
    @Param('code') code: string,
    @Body() body: { participantId: string; reason?: string },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'formal-quit', `${sessionCode}:${body.participantId}`, () =>
      this.experimentService.formalQuit(sessionCode, body.participantId, body.reason),
    );
  }

  @Post('session/:code/integrity/commitment')
  submitIntegrityCommitment(
    @Param('code') code: string,
    @Body() body: { participantId: string; accepted: boolean; answers: Prisma.InputJsonValue },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'integrity-commitment', `${sessionCode}:${body.participantId}`, () =>
      this.experimentService.submitIntegrityCommitment(sessionCode, body),
    );
  }

  @UseGuards(AdminAuthGuard)
  @Get('session/:code/progress')
  getSessionProgress(@Param('code') code: string) {
    return this.experimentService.getSessionProgress(code.toUpperCase());
  }

  @UseGuards(AdminAuthGuard)
  @Get('session/:code/tasks')
  getSessionTasks(@Param('code') code: string) {
    return this.experimentService.getSessionTasks(code.toUpperCase());
  }

  @Get('session/:code/tasks/:taskId/draft')
  getTaskDraft(
    @Param('code') code: string,
    @Param('taskId') taskId: string,
    @Query('role') role: ParticipantRole,
    @Query('section') section?: 'main' | 'feedback',
    @Query('participantId') participantId?: string,
  ) {
    return this.experimentService.getTaskDraft(code.toUpperCase(), taskId, { role, section, participantId });
  }

  @Post('session/:code/tasks/:taskId/draft')
  saveTaskDraft(
    @Param('code') code: string,
    @Param('taskId') taskId: string,
    @Body() body: { role: ParticipantRole; section?: 'main' | 'feedback'; payload: Prisma.InputJsonValue; expectedRevision?: number; mutationId?: string },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.experimentService.saveTaskDraft(sessionCode, taskId, { ...body, mutationId: body.mutationId ?? key });
  }

  @UseGuards(AdminAuthGuard)
  @Get('session/:code/tasks/:taskId/snapshots')
  getTaskSnapshots(@Param('code') code: string, @Param('taskId') taskId: string) {
    return this.experimentService.getTaskSnapshots(code.toUpperCase(), taskId);
  }

  @UseGuards(AdminAuthGuard)
  @Post('session/:code/tasks/:taskId/restore-latest')
  restoreLatestSnapshot(@Param('code') code: string, @Param('taskId') taskId: string) {
    return this.experimentService.restoreLatestSnapshot(code.toUpperCase(), taskId);
  }

  @Post('session/:code/tasks/:taskId/view-a-info')
  viewAInfo(@Param('code') code: string, @Param('taskId') taskId: string, @Headers('x-participant-id') participantId: string, @Headers('idempotency-key') key?: string) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'view-a-info', `${sessionCode}:${taskId}`, () =>
      this.experimentService.viewAInfo(sessionCode, taskId, participantId),
    );
  }

  @Post('session/:code/tasks/:taskId/view-a-materials')
  viewAMaterials(@Param('code') code: string, @Param('taskId') taskId: string, @Headers('x-participant-id') participantId: string, @Headers('idempotency-key') key?: string) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'view-a-materials', `${sessionCode}:${taskId}`, () =>
      this.experimentService.viewAMaterials(sessionCode, taskId, participantId),
    );
  }

  @Post('session/:code/tasks/:taskId/a-submit')
  aSubmitTask(@Param('code') code: string, @Param('taskId') taskId: string, @Headers('idempotency-key') key?: string) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'a-submit', `${sessionCode}:${taskId}`, () =>
      this.experimentService.aSubmitTask(sessionCode, taskId),
    );
  }

  @Post('session/:code/tasks/:taskId/b-complete')
  bCompleteTask(@Param('code') code: string, @Param('taskId') taskId: string, @Headers('x-participant-id') participantId: string, @Headers('idempotency-key') key?: string) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'b-complete', `${sessionCode}:${taskId}`, () =>
      this.experimentService.bCompleteTask(sessionCode, taskId, participantId),
    );
  }

  @Get('session/:code/questionnaire')
  getQuestionnaire(@Param('code') code: string, @Query('participantId') participantId?: string) {
    return this.experimentService.getQuestionnaire(code.toUpperCase(), participantId);
  }

  @Post('session/:code/questionnaire')
  submitQuestionnaire(
    @Param('code') code: string,
    @Body() body: { participantId: string; answers: Prisma.InputJsonValue; segmentIndex: number },
    @Headers('idempotency-key') key?: string,
  ) {
    const sessionCode = code.toUpperCase();
    return this.idem(key, 'submit-questionnaire', `${sessionCode}:${body.participantId}:${body.segmentIndex}`, () =>
      this.experimentService.submitQuestionnaire(sessionCode, body.participantId, body.answers, body.segmentIndex),
    );
  }

  @Post('session/:code/questionnaire/draft')
  saveQuestionnaireDraft(
    @Param('code') code: string,
    @Body() body: { participantId: string; answers: Prisma.InputJsonValue; segmentIndex: number },
  ) {
    return this.experimentService.saveQuestionnaireDraft(code.toUpperCase(), body.participantId, body.answers, body.segmentIndex);
  }

  @Post('session/:code/sidetask/:planId/answer')
  answerSideTask(
    @Param('code') code: string,
    @Param('planId') planId: string,
    @Body() body: { participantId: string; answer: string; timing?: unknown },
  ) {
    // The answer row is the durable idempotency record. A failed attempt must remain retryable.
    return this.experimentService.answerSideTask(code.toUpperCase(), planId, body.participantId, body.answer, body.timing);
  }

  @Post('session/:code/sidetask/:planId/exposure')
  recordSideTaskExposure(
    @Param('code') code: string,
    @Param('planId') planId: string,
    @Body() body: { participantId: string; eventType: string; payload?: Record<string, unknown> },
  ) {
    return this.experimentService.recordSideTaskExposure(
      code.toUpperCase(),
      planId,
      body.participantId,
      body.eventType,
      body.payload,
    );
  }
}
