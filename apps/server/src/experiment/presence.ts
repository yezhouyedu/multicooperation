import { BadRequestException, ConflictException } from '@nestjs/common';
import { admissionVariables, queueState } from '../auth/admission';
import { ParticipantRole as Role, Prisma, PrismaClient, SessionPresence } from '@prisma/client';

type Signal = { last?: number; phase?: string };
type Change = { role?: Role; at: number; kind: string; phase: string; since?: number };
export type Presence = Record<Role, Signal> & { history: Change[]; quit?: Change; stop?: Change };
const roles = ['A', 'B'] as const;
const other = (role: Role) => role === 'A' ? 'B' : 'A';
const phases: Record<string, string> = {
  INSTRUCTION: '阅读指导语', PRACTICE_READY: '测试前准备', PRACTICE_QUIZ: '测试题',
  PRACTICE: '测试轮', FORMAL_READY: '正式前准备', PRE_SEGMENT_INSTRUCTION: '段前指导',
  FORMAL_WORK: '正式工作', FORMAL_BREAK: '段间休息', END: '收尾',
};
const select = {
  code: true, id: true, experimentRunId: true, runtimePhase: true, status: true,
  currentSegmentIndex: true, practiceCompletedAt: true, presence: true,
  pairings: { select: { participantAId: true, participantBId: true } },
  integrityStates: { select: { role: true, hasFormalDropout: true, formalDropoutAt: true } },
  experimentEvents: { where: { eventType: 'platform_service_interruption' }, orderBy: { serverTime: 'desc' },
    select: { serverTime: true }, take: 1 },
  progresses: {
    where: { stage: { in: ['practice_ready', 'practice_quiz_passed', 'practice_timer_started',
      'practice_tutorial_completed', 'practice_a_task_auto_submitted', 'practice_b_task_auto_completed',
      'formal_ready', 'pre_segment_instruction_completed', 'payment_phone_confirmed', 'experiment_completed',
      'post_survey_submitted', 'segment_survey_submitted', 'instruction_viewed'] } },
    select: { participantId: true, stage: true, createdAt: true, payload: true },
    orderBy: { createdAt: 'desc' },
  },
  questionnaireAnswers: { where: { phase: 'FORMAL' }, select: { participantId: true, segmentIndex: true } },
} satisfies Prisma.SessionSelect;
type Summary = Prisma.SessionGetPayload<{ select: typeof select }>;

export function beforeWork(s: Pick<Summary, 'currentSegmentIndex' | 'runtimePhase' | 'status'>) {
  return ['MATCHED', 'IN_PROGRESS'].includes(s.status) && s.currentSegmentIndex <= 1 &&
    ['INSTRUCTION','PRACTICE_READY','PRACTICE_QUIZ','PRACTICE','FORMAL_READY','PRE_SEGMENT_INSTRUCTION'].includes(s.runtimePhase);
}

export function signalState(signal: Signal, created: number, now: number) {
  const age = now - (signal.last ?? created);
  if (age >= 180000) return '长时间断联';
  if (age >= 30000) return '暂时断联';
  return signal.last ? '在线' : '等待首次连接';
}

function describe(s: Summary, now: number) {
  const record = s.presence;
  const data = record?.data as Presence | undefined;
  const pair = s.pairings[0];
  const pre = beforeWork(s);
  const segment = Math.ceil(s.currentSegmentIndex / 2);
  const phase = s.status === 'WAITING' ? '等待配对' : s.status === 'TERMINATED' ? '已终止'
    : (segment && !['END','FORMAL_READY'].includes(s.runtimePhase) ? `第${segment}段 · ` : '') + phases[s.runtimePhase];
  function person(role: Role) {
    const id = role === 'A' ? pair?.participantAId : pair?.participantBId;
    const rows = s.progresses.filter(p => p.participantId === id);
    const find = (key: string) => rows.find(p => p.stage === key && (key !== 'pre_segment_instruction_completed'
      || Number((p.payload as {workSegment?: number})?.workSegment) === segment));
    const survey = (index: number) => s.questionnaireAnswers.some(q => q.participantId === id && q.segmentIndex === index);
    const dropped = s.integrityStates.find(i => i.role === role && i.hasFormalDropout);
    const signal = data?.[role];
    const finished = !!find('payment_phone_confirmed');
    const link = !id ? '未配对' : dropped || data?.quit?.role === role ? '已退出'
      : record?.closed || s.status === 'TERMINATED' ? '已终止' : finished ? '已完成'
      : data?.quit ? '待管理员处理'
      : signal && record ? signalState(signal, +record.createdAt, now) : '未监测';
    let step = phase;
    let ready: typeof rows[number] | undefined;
    if (s.runtimePhase === 'PRACTICE_READY') ready = find('practice_ready');
    if (s.runtimePhase === 'PRACTICE_QUIZ') ready = find('practice_quiz_passed');
    if (s.runtimePhase === 'PRACTICE') {
      step = find('practice_a_task_auto_submitted') || find('practice_b_task_auto_completed') ? '正式前确认'
        : find('practice_timer_started') ? '测试操作中' : '测试教学';
    }
    if (['PRACTICE', 'FORMAL_READY'].includes(s.runtimePhase)) ready = find('formal_ready');
    if (s.runtimePhase === 'PRE_SEGMENT_INSTRUCTION') ready = find('pre_segment_instruction_completed');
    if (ready) step = ready.stage === 'practice_quiz_passed' ? '测试已通过' : '已确认，等队友';
    if (s.runtimePhase === 'FORMAL_BREAK') step = survey(s.currentSegmentIndex) ? '已提交，休息中' : '段后问卷';
    if (s.status === 'COMPLETED') step = finished ? '报酬已确认' : survey(99) ? '末问卷已交，待确认报酬'
      : survey(6) ? '待交末问卷' : '待交第三段问卷';
    const eligible = ready && ready.stage === 'formal_ready' ? s.practiceCompletedAt : ready?.createdAt;
    const waitingSince = ready && !record?.held ? +ready.createdAt : null;
    const longWait = !!(waitingSince && eligible && now - Math.max(+eligible, waitingSince) >= 300000);
    return { role, step: !id ? '未配对' : dropped ? '正式退出' : step, link, waitingSince, longWait,
      last: signal?.last ?? null, lastAction: rows[0]?.stage, actionAt: rows[0]?.createdAt,
      disconnected: link.endsWith('断联') };
  }
  const members = roles.map(person);
  const bothWaiting = members.every(m => m.waitingSince);
  if (bothWaiting) for (const m of members) { m.longWait = false; m.waitingSince = null; }
  const issues = members.flatMap(m => [
    ...(m.disconnected ? [`${m.role}${m.link}`] : []),
    ...(m.longWait ? [`${m.role}等待超5分钟`] : []),
    ...(m.link === '已退出' ? [`${m.role}已退出`] : []),
  ]);
  const complete = members.every(m => m.link === '已完成');
  const interruptedAt = s.experimentEvents[0]?.serverTime;
  const recovering = !!interruptedAt && now - +interruptedAt < 180000;
  if (interruptedAt && record && !complete) issues.push('平台中断需复核');
  const canStop = pre && !!record && !!(data?.quit || (!recovering && members.some(m => m.longWait || m.link === '长时间断联')));
  return { code: s.code, run: s.experimentRunId, phase: complete ? '已完成' : phase,
    members, complete, pre, issues: s.status === 'TERMINATED' ? [] : issues, canStop,
    recovering, excluded: !!(s.status === 'TERMINATED' || data?.quit || s.integrityStates.some(i => i.hasFormalDropout)),
    history: data?.history ?? [] };
}

export async function monitor(db: PrismaClient, current: boolean) {
  const run = (await db.experimentConfig.findUnique({ where: { id: 'default' } }))?.activeExperimentRunId;
  const sessions = await db.session.findMany({
    where: {status:{notIn:['WAITING','QUEUE_ENDED']},...(current && run ? { experimentRunId: run } : {})},
    select, orderBy: { createdAt: 'desc' },
  });
  const now = Date.now();
  const ids = sessions.flatMap(s => s.pairings.flatMap(p => [p.participantAId,p.participantBId])).filter((id):id is string=>!!id);
  const people = await db.participant.findMany({where:{id:{in:ids}},select:{id:true,phone:true}});
  const suffix = new Map(people.map(p => [p.id,p.phone?.slice(-4)]));
  const rows = sessions.map(s => {
    const summary = describe(s,now);
    const pair = s.pairings[0];
    return {...summary,members:summary.members.map(m=>({...m,
      suffix:suffix.get((m.role==='A'?pair?.participantAId:pair?.participantBId)??'')}))};
  });
  return { now, run, queue:await queueOverview(db), rows: rows.sort((a,b) => Number(!!b.issues.length) - Number(!!a.issues.length)) };
}

export async function queueOverview(db: PrismaClient) {
  const {number:round}=await db.queueRound.findUniqueOrThrow({where:{id:'default'}});
  const entries=await db.admission.findMany({
    where:{ OR:[{reason:null},{reason:{notIn:['matched','legacy_matched']}}] },
    orderBy:{enteredAt:'desc'},
  });
  const people=await db.participant.findMany({where:{id:{in:entries.map(r=>r.participantId)}},select:{id:true,phone:true}});
  const phones=new Map(people.map(p=>[p.id, p.phone ? `***${p.phone.slice(-4)}` : '未知']));
  const now=Date.now();
  return {round,now,entries:entries.map(r=>({id:r.id,round:r.round,phone:phones.get(r.participantId)??'已归档',
    enteredAt:r.enteredAt,last:r.lastSeenAt,endedAt:r.endedAt,state:queueState(r,now)}))};
}

export async function personDetail(db: PrismaClient, code:string, role:string) {
  const s=await db.session.findUniqueOrThrow({where:{code},select});
  const id=role==='A'?s.pairings[0]?.participantAId:role==='B'?s.pairings[0]?.participantBId:null;
  if (!id) throw new BadRequestException('没有对应成员');
  const where={sessionId:s.id,participantId:id};
  const [admission,integrity,events,tasks,answered,questions,person,panel]=await Promise.all([
    db.admission.findUnique({where:{sessionId_participantId:where}}),
    db.participantIntegrityState.findFirst({where}),
    db.experimentEvent.findMany({where,orderBy:{serverTime:'desc'},take:30,select:{eventType:true,serverTime:true}}),
    db.taskAssignment.findMany({where:{sessionId:s.id,phase:'FORMAL'},select:{aStartedAt:true,aSubmittedAt:true,bAssignedAt:true,bCompletedAt:true,company:{select:{name:true}}}}),
    db.sideTaskExposureLog.count({where:{...where,eventType:'side_task_answered',plan:{segmentIndex:{gt:0}}}}),
    db.aiMessageLog.count({where:{...where,messageRole:'user',phase:'FORMAL'}}),
    db.participant.findUnique({where:{id},select:{phone:true}}),
    db.experimentEvent.findFirst({where:{...where,phase:'FORMAL',segmentIndex:s.currentSegmentIndex,
      eventType:{in:['side_area_entered','main_area_returned']}},orderBy:{serverTime:'desc'},select:{eventType:true}}),
  ]);
  const summary=describe(s,Date.now());
  const member=summary.members.find(m=>m.role===role)!;
  const timeline=events.map(e=>({kind:e.eventType,at:e.serverTime}));
  const current=tasks.find(t=>role==='A'?t.aStartedAt&&!t.aSubmittedAt:t.bAssignedAt&&!t.bCompletedAt);
  const last=admission?.lastSeenAt ?? member.last;
  return {code,role,phone:person?.phone,phase:summary.phase,step:member.step,link:member.link,last,
    active:!!last && Date.now()-Number(last)<30000, activity:integrity?.lastValidActivityAt,
    integrity:integrity?.currentState, issues:summary.issues, timeline, answered, questions,
    panel:s.runtimePhase==='FORMAL_WORK' && panel ? (panel.eventType==='side_area_entered'?'任务2':'任务1'):null,
    company:s.runtimePhase==='FORMAL_WORK'?current?.company.name:null,
    completed:tasks.filter(t=>role==='A'?t.aSubmittedAt:t.bCompletedAt).length,
    access:admissionVariables(admission??undefined)};
}

export async function lockPresence(tx: Prisma.TransactionClient, code: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${code}`}))`;
  const row = await tx.sessionPresence.findFirst({ where: { session: { code } } });
  if (row?.held) throw new ConflictException('本组已暂停或终止，请联系实验负责人');
  return row;
}

export function requirePartner(row: SessionPresence | null, role: Role, now: number) {
  if (!row) return;
  const signal = (row.data as Presence)[other(role)];
  if (signalState(signal, +row.createdAt, now) !== '在线')
    throw new ConflictException('尚未收到队友的在线确认，请等待对方恢复连接后再试。');
}

export async function updatePresence(db: PrismaClient, code: string, action: 'pulse' | 'quit' | 'stop', id?: string) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`experiment-runtime:${code}`}))`;
    const s = await tx.session.findUniqueOrThrow({ where: { code }, select });
    const pair = s.pairings[0];
    const role = id && id === pair?.participantAId ? 'A' : id && id === pair?.participantBId ? 'B' : null;
    if (!role && action !== 'stop') throw new BadRequestException('参与者与场次不符');
    const row = s.presence;
    if (!row) {
      if (action !== 'pulse') throw new ConflictException('旧场次不支持此操作');
      return { enabled: false, legacy: true };
    }
    const now = Date.now();
    const data = row.data as Presence;
    const phase = s.runtimePhase;
    const before = describe(s, now);
    if (action === 'stop' && !data.stop) {
      if (!before.canStop) throw new ConflictException('状态已变化或不符合终止条件，请刷新');
      data.stop = { at: now, kind: '管理员终止', phase };
      data.history.push(data.stop);
      await tx.session.update({ where: { id: s.id }, data: { status: 'TERMINATED', runtimePhase: 'END' } });
      await tx.experimentEvent.create({ data: { sessionId: s.id, eventType: 'pre_formal_terminated',
        serverTime: new Date(now), payload: { phase, source: 'admin', issues: before.issues } } });
    } else if (action === 'quit' && role && data.quit?.role !== role) {
      if (!before.pre || row.held) throw new ConflictException('本组已结束或阶段已变化，请刷新');
      data.quit = { role, at: now, kind: '主动退出', phase };
      data.history.push(data.quit);
      await tx.experimentEvent.create({ data: { sessionId: s.id, participantId: id, role, serverTime: new Date(now),
        eventType: 'pre_formal_quit', payload: { phase, source: 'participant' } } });
    } else if (role && !row.held) {
      const self = before.members.find(m => m.role === role)!;
      if (['已完成','已退出','已终止'].includes(self.link)) return { enabled: false };
      const signal = data[role];
      if (!signal.last) data.history.push({ role, at: now, kind: '首次连接', phase });
      if (self.disconnected) {
        data.history.push({ role, at: now, kind: signal.last ? '重连' : '首次连接延迟',
          phase: signal.phase ?? phase, since: (signal.last ?? +row.createdAt) + 30000 });
      }
      if (self.longWait && !data.history.some(e => e.kind === '异常等待' && e.since === self.waitingSince && e.role === role))
        data.history.push({ role, at: now, kind: '异常等待', phase, since: self.waitingSince! });
      data[role] = { last: now, phase };
    }
    if (!row.held || (action === 'stop' && !row.closed))
      await tx.sessionPresence.update({ where: { sessionId: s.id }, data: {
        data: data as Prisma.InputJsonValue, held: !!(data.quit || data.stop), closed: !!data.stop,
      } });
    const me = before.members.find(m => m.role === role);
    const peer = before.members.find(m => m.role !== role);
    return { enabled: true, now, pre: before.pre, phase, peer: peer?.link, recovering: before.recovering, waitingSince: me?.waitingSince,
      longWait: me?.longWait, stopped: !!data.stop, quit: data.quit ? (data.quit.role === role ? 'self' : 'peer') : null };
  });
}
