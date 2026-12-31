import { mkdir, readFile, writeFile } from 'fs/promises';
import { join, resolve } from 'path';

const team = { sessionCode: '场次代码，文本', experimentCondition: '配对条件 A0-A8；历史可空' };
const person = { ...team, participantId: '参与者 ID，文本', role: '场内角色 A/B' };
const segment = { workSegment: '正式工作段 1/2/3', segmentIndex: '运行段号 1/3/5' };
const task = { taskAssignmentId: '场内公司任务 ID', companyId: '公司 ID', companyCode: '材料代码' };
const times = {
  mainMs: '工作时间减任务2访问并集，非专注时间', sideMs: '任务2访问并集与工作窗口交集',
  totalExcludedMs: '窗口内违规、断线、退出并集', validMainMs: '扣除异常后的任务1时间', validSideMs: '扣除异常后的任务2时间',
};
const company = {
  observedUntil: '计算截止，未结束时取观察截止', rightCensored: '无实测结束，时长仅为截至观察结束的下界',
  ...person, ...task, workSegment: '本角色实际首次开始段，未知留空', enteredAt: '本角色开始', exitedAt: '本角色提交或冻结',
  submittedAt: '本角色实际提交，空为未提交', wallMs: '自然经过', workMs: '工作段内经过', nonWorkMs: '自然减工作',
  validTotalMs: '工作减异常并集', ...times, switchVisitCount: '关联任务2访问次数', aiWaitCount: '关联AI请求窗口数',
  fields: '本角色原始答卷 JSON，含草稿，不代表已提交', crossUpgradeBoundaryFlag: '是否跨升级边界',
};
const gate = {
  bTimingVersion: '公司计时规则版本', bEffectiveWorkMs: '正式工作段内复核时间，不扣违规',
  bPausedDurationMs: '达标前非工作时间', bReviewRemainingSeconds: '剩余秒数向上取整',
  bReviewThresholdAt: '累计满300秒', bReviewSegmentIndex: '达标运行段号', bCorrectedCanSubmitAt: '达标与A提交取较晚',
  bEarlyViewFlag: '任一查看早于校正门槛', bEarlySubmitFlag: '提交早于校正门槛',
  bInfoDelayFromGateMs: '看线索相对门槛的工作时差', bMaterialsDelayFromGateMs: '看材料相对门槛的工作时差',
  bSubmitDelayFromGateMs: '提交相对门槛的工作时差', bEffectiveMsAtInfo: '看线索时累计工作',
  bEffectiveMsAtMaterials: '看材料时累计工作', bEffectiveMsAtSubmit: '提交时累计工作',
};
const assignment = {
  handoffRenderedAt: '首次收到B交接展示事件，非阅读证明', handoffRenderedVersion: '实际展示版本',
  handoffRowCount: '展示材料行数', handoffMissingCount: '未填写的机会或风险格数（共12格）',
  aSubmittedAt: 'A实际提交', bAssignedAt: 'B接手，持久化或分配日志', bViewedAInfoAt: 'B首次看线索',
  bViewedAMaterialsAt: 'B首次看A材料', bCompletedAt: 'B实际提交', bCanSubmitAt: '数据库原始门槛',
  bAOriginalMaterialsVisibleMs: 'A原材料可见时长，不等于阅读', bAOriginalMaterialsVisibleQualityFlags: '可见时长质量标记 JSON',
};
const treatment = {
  surveyRecordingVersion: '问卷采集版本；旧局无事件覆盖承诺',
  sideSchedule: '配对冻结的任务2正式排程及提醒配置 JSON；旧局留空', handoffVersion: '配对时交接版本，非实际展示证据',
  experimentMode: '运行模式', experimentRunId: '随机化批次 ID', aiEnabled: 'AI条件开关', aiCondition: '分配的AI条件',
  aiConfigVersion: '冻结AI配置版本', sideDispatchMode: '任务2派发模式', narrativeGroup: '叙事组',
  themeOrder: '主题顺序 JSON', upgradeCohort: '升级组', instructionVersion: '指导语版本', taskFormVersion: '答卷版本',
  bTimingVersion: '配对计时版本', scoringRulesVersion: '评分规则版本，非自动评分', sideCorrectPoints: '每题正确分值',
};
const participantKey = ['sessionCode', 'participantId'];
const sideEvidence = {
  sharedReleaseCount: '有共享释放证据题数', detailViewedCount: '有逐题首次展示证据题数，旧版不推算',
  coopExposure: '合作题 JSON：planned计划/shared共享/personal个人/detail逐题展示/answered作答',
  neutralExposure: '中性题 JSON：同 coopExposure，题池按关联题库',
  personalReleaseCount: '有个人到达事件的题数', sharedOnlyCount: '仅有共享释放而无个人到达事件的题数',
  gradableCount: '已答且可判正误题数', ungradableCount: '已答但无法判正误题数', accuracyGradable: '正确/可判已答，无分母为空',
};
const companyKey = [...participantKey, 'taskAssignmentId'];
function table(name: string, key: string[], fields: Record<string, string>) {
  return { name: name + '.csv', key, fields };
}
function columns(names:string,description:string) {
  return Object.fromEntries(names.trim().split(/\s+/).map(k=>[k,description]));
}
const reminderCounts=Object.fromEntries(['modal','ticker'].flatMap(type=>['Planned','Shown','Skipped','Unknown'].map(state=>
  [`${type}${state}Count`,`${type} ${state} 次数；未开始为空，缺回执未知`])));
const nodes=Object.fromEntries(['review','preUnlock','preViewA','final'].flatMap(node=>[
  ...['At','Revision','ImportantOpportunityCount','ImportantRiskCount','Decision','Confidence','Material1Conflict'].map(field=>[node+field,`${node} 节点 ${field}`]),
  ...['Own','Mentioned','Other'].flatMap(source=>['Opportunity','Risk'].flatMap(direction=>
    ['Ids','ZeroSelected','Unanswered','Count'].map(field=>[node+source+direction+field,`${node} ${source} ${direction} ${field}，未答不等于零`]))),
]));
export const schema = {
  teams: table('01_团队信息', ['sessionCode'], {
    presenceVersion: '配对后连接监测版本，旧局空', preFormalTerminated: '首次工作前经管理员确认终止',
    excludeTeamForExit: '任一成员明确退出或整组终止，整组排除；0不代表有效',
    ...team, sessionId: '数据库场次 ID', status: '场次状态', createdAt: '场次创建', completedAt: '完成局最后更新',
    participantAId: 'A ID', participantBId: 'B ID', pairComplete: '双方账号仍有关联，非交卷标志',
    unlinkedAiMessages: '无法关联到场内成员的AI消息条数，不计个人表', ...treatment,
    sessionDataUsable: '行为与平台初筛，不等于有效样本', hasAnyParticipantConnectionLoss: '任一人断线',
    hasAnyParticipantFormalDropout: '任一人正式退出', requiresPlatformReview: '平台中断需复核',
  }),
  participants: table('02_参与者信息', participantKey, {
    queueRound:'登录开放轮次，非实验局', queueEnteredAt:'本次入队', queueMatchedAt:'本次配对',
    queueWaitSeconds:'成功轮次从入队到匹配的自然秒数，含短暂失联', queueAttemptCount:'本账号累计排队次数，含本次',
    queueExpiredCount:'此前失联或未确认失效次数，不含取消与管理员结束', queueEndReason:'本次配对结果 matched；未成组见后台',
    duplicateLoginBlockedCount:'本次入队以来在线重复登录拦截请求数', reloginCount:'成功恢复登录次数，不含刷新',
    staleWriteRejectedCount:'旧或无效凭证写请求拒绝次数，含重试和心跳；非违规判定',
    excludeTeamForExit: '整组退出排除标记，同01', formalStartedAt: '第一工作段实际开始时间',
    preFormalDisconnected: '首次工作前曾失联，首次连接前不计', preFormalDisconnectCount: '正式前失联次数',
    preFormalDisconnectSeconds: '超过30秒宽限部分累计到重连或观察截止', preFormalDisconnectOpen: '截止时仍断联',
    formalReadyWaitSeconds: '本人正式准备至第一段指导开始或退出终止秒数，未闭合为空',
    abnormalWaiting: '监测到单方等待满5分钟，正式准备扣除对方正常测试时间',
    exitPhase: '本人退出阶段', exitReason: '本人退出原因', terminationSource: '本人退出或管理终止来源',
    affectedByPartnerExit: '队友有明确退出证据，不据断联推测',
    ...sideEvidence, meanTimeToViewASeconds: '从A解锁到B查看线索的自然秒均值', meanBSubmitDelaySeconds: '从A解锁到B提交的自然秒均值',
    meanBInfoDelayFromGateMs: '相对校正门槛查看工作时差均值', meanBSubmitDelayFromGateMs: '相对校正门槛提交工作时差均值',
    ...person, phone: '登记手机号，按文本导入', partnerParticipantId: '搭档 ID', ...treatment,
    practiceQuizAttempted: '是否作答测试题', practiceQuizPassed: '曾明确通过；未答或不可判空',
    companyCountTouched: '正式触达公司数', companyCountCompleted: '正式提交公司数', viewedAInfoCount: 'B查看线索公司数',
    viewedAMaterialsCount: 'B查看材料公司数', plannedCount: '正式任务2计划数', releasedCount: '有释放依据数',
    answeredCount: '已作答数', correctCount: '正确数', accuracy: '正确/已答，无作答为空',
    mainAiRequestCount: '任务1用户请求数', sideAiRequestCount: '任务2用户请求数', basicRequestCount: '基础请求数',
    advancedRequestCount: '高级请求数', eligibleWorkMs: '正式工作段总时间', validEligibleWorkMs: '扣除异常后总时间',
    validMainTimeMs: '有效任务1时间', validSideTimeMs: '有效任务2时间', validSideTimeShare: '有效任务2/有效工作',
    switchVisitCount: '任务2访问数', switchTransitionCount: '进入与返回次数和', medianRestartDelayMs: '返回重启时差中位数',
    aiWaitCount: '正式请求窗口数', sideDuringAIWaitCount: '等待有任务2事件数', mainDuringAIWaitCount: '等待有主线事件数',
    idleDuringAIWaitCount: '等待未见两类事件数', medianReturnDelayAfterAIResponseMs: 'AI结束至主线活动中位数',
    segmentSurveySubmittedCount: '已提交段问卷数', postSurveySubmitted: '末问卷是否提交',
    paymentPhoneConfirmed: '是否确认手机号', qualityFlags: '个人质量标记 JSON',
  }),
  segments: table('03_工作段表现', [...participantKey, 'workSegment'], {
    scheduleVersion: '正式排程版本', intervalSec: '基准间隔秒', jitterSec: '中间题最大偏移秒', batchTriggerSec: '集中提醒秒',
    scheduledInWindow: '计划时间位于段开始（含）和计划结束（不含）之间的题数，不等于实际释放',
    ...person, ...segment, aiLevel: '段AI水平', themeLabel: '段主题', instructionTextId: '指导语代码',
    openedAt: '指导页打开', completedAt: '继续点击', viewDurationSeconds: '指导页停留秒',
    startedAt: '工作开始', plannedEndsAt: '计划结束', actualCompletedAt: '实际完成记录', endedAt: '计算截止',
    endTimeSource: '截止来源', durationMs: '原始工作时长', validDurationMs: '工作减异常并集', ...times,
    disconnectExcludedMs: '断线交集', postDropoutExcludedMs: '退出交集', invalidBehaviorExcludedMs: '违规并集交集',
    companiesStarted: '本段开始公司数', companiesSubmitted: '本段提交公司数', plannedCount: '计划题数',
    answeredCount: '已答题数', correctCount: '正确数', accuracy: '正确/已答', aiRequestCount: '本段用户请求数',
    responseState: '本段后问卷状态', ...sideEvidence,
  }),
  a: table('04_A任务表现', companyKey, {
    ...company, sequenceIndex: '公司顺序', aDeadlineAt: 'A截止', aAiLevelAtWindow: 'A窗口AI水平',
    handoffMemoChoice: '交接备注选择', handoffMemoFilled: '有无交接备注',
  }),
  b: table('05_B任务表现', companyKey, {
    ...company, ...assignment, ...gate, bSequenceIndex: 'B接手序号', bAssignmentPath: '分配路径',
    bPreAAiLevel: 'A交卷前B的AI水平', bPostAAiLevel: 'A交卷后B的AI水平',
    assessmentLength: '去首尾空白后长度', assessmentOver120: '是否超过120', assessmentMentionsDecision: '是否含投资二字，非评分',
    rawFeedbackDraft: '反馈草稿 JSON', feedbackSendContext: '反馈上下文 JSON',
  }),
  collaboration: table('06_团队协作', ['sessionCode', 'taskAssignmentId'], {
    ...team, ...task, participantAId: 'A ID', participantBId: 'B ID', aTouched: 'A有任务记录', bTouched: 'B有任务记录',
    aWorkSegment: 'A首次工作段', bWorkSegment: 'B首次工作段', ...assignment, ...gate,
    bothSubmitted: '双方均已提交', handoffDelayMs: 'B接手减A提交，自然时差，可为负',
  }),
  side: table('07_任务2作答', [...participantKey, 'planId'], {
    ...person, ...segment, planId: '共享计划 ID', itemId: '题库 ID', itemCode: '题号', itemWorkSegment: '题库段',
    queueOrder: '顺序', batchNo: '批号', poolType: '题池', narrativeCategory: '叙事大类', narrativeSubtype: '叙事子类',
    eventChain: '事件链', directAiFlag: '直接涉及AI', questionVariantId: '问题变体', evidenceSpan: '证据片段',
    distractorType: '干扰项类型', spilloverRiskFlag: '溢出标记', spilloverRiskNote: '溢出备注', difficulty: '难度', version: '题库版本',
    scheduledAt: '计划时刻', releasedAt: '计划释放', releaseEventAt: '个人释放事件', shownAt: '释放代理，非实际阅读',
    releaseSource: 'personal 个人、shared_only 仅共享、missing 缺失', answerRecordCount: '入库答案行数',
    viewContinuityRisk: 'v2存储失败或展示快照不一致，0不保证连续',
    notifiedAt: '通知', openedAt: 'v2 末次详情展示（客户端）；v1 面板打开（服务器）', answeredAt: '服务器记录作答', selectedOptionKey: '所选选项', selectedAnswer: '原始答案',
    goldAnswer: '正确选项', isCorrect: '正误；未答空', reactionTimeMs: '兼容列，先分版本，禁止混算', archivedAtSegmentEnd: '段末归档',
    reactionTimeVersion: 'item_v2 逐题；panel_v1 旧面板；无证据空',
    firstViewedAt: '客户端首次展示题干', lastViewedAt: '客户端末次展示题干', clientAnsweredAt: '客户端点击答案',
    viewCount: '本题可见访问次数', cumulativeViewDurationMs: '累计可见毫秒，未答仅计已结束访问',
    reactionTimeMsV2: '末次连续可见至点击的毫秒数', arrivalToAnswerMs: '个人释放至作答（服务器毫秒，含等待）',
    points: '按冻结分值折算；无分值或未释放未答为空',
  }),
  ai: table('08_AI交互', [...participantKey, 'requestId'], {
    ...person, ...segment, requestId: '请求 ID', phase: '运行阶段，未知保留', contextType: 'main/side',
    taskAssignmentId: '任务1关联', sideTaskPlanId: '任务2关联', aiLevel: '实际水平', provider: '供应商',
    aiConfigVersion: 'AI配置版本', requestedModel: '请求模型', responseModel: '实际返回模型', modelVersion: '原记录模型',
    promptAssemblyVersion: '组装版本 admin_only_v2 或 composed_v1', systemPromptSource: '提示词来源 admin 或 legacy_composed',
    systemPromptHash: '实际系统消息 UTF-8 SHA-256', systemPromptLength: '实际系统消息 Unicode 码点数，含空白',
    thinkingEnabled: '思考开关', reasoningEffort: '思考强度', reasoningTokens: '推理token', promptTokens: '输入token',
    completionTokens: '输出token', startedAt: '请求开始', endedAt: '等待结束', providerStatus: '供应商状态',
    latencyMs: '服务端总耗时', firstContentLatencyMs: '首正文延迟', firstVisibleLatencyMs: '客户端首可见延迟',
    renderLatencyMs: '客户端渲染耗时', durationMs: '等待自然时长', eligibleDurationMs: '等待与正式段交集',
    sideDuringAIWait: '等待有任务2事件', mainDuringAIWait: '等待有主线事件', idleDuringAIWait: '等待未见两类事件',
    firstMainAfterAIEventId: '响应后首次匹配主线事件ID', sidePanelOverlapMs: '等待与工作段任务2面板区间交集',
    sideDetailEventDuringAIWait: '等待期存在打开、结束展示或答案事件',
    firstMainActivityAfterResponseAt: '响应后主线活动', returnDelayAfterAIResponseMs: '响应后返回时差',
    userCount: '用户消息条数', assistantCount: '回复条数', question: '首条用户正文', response: '首条回复正文',
  }),
  switches: table('09_任务切换', [...participantKey, 'switchId'], {
    lateCloseMs: '段末页面卸载事件迟到毫秒，不计入访问', censoredTaskIds: '访问关联的右删失公司任务ID数组',
    ...person, ...segment, switchId: '进入事件 ID', taskAssignmentId: '关联公司任务', sideTaskPlanId: '关联计划',
    enteredAt: '进入任务2', returnedAt: '返回主线', closedBy: '闭合依据', durationMs: '工作段内访问',
    visitId: '浏览器访问ID，历史可空', closeEventId: '闭合事件ID，截断为空', intervalEndAt: '计算截止时间',
    assignedTaskIds: '按唯一工作窗口拆分的公司任务ID数组', unassignedMs: '无唯一公司窗口的访问毫秒', firstMainEventId: '返回后首次匹配主线事件ID',
    totalExcludedMs: '访问内异常并集', validDurationMs: '有效访问', firstMainActivityAt: '返回后主线活动', delayMs: '重启时差',
  }),
  surveys: table('10_问卷回答', [...participantKey, 'segmentIndex', 'attemptNo', 'itemCode'], {
    ...person, segmentIndex: '0测试/2、4、6段后/99末问卷', attemptNo: '本阶段提交序号，未交为0',
    responseState: 'submitted正式/draft_only仅草稿/activity_only仅操作/no_record无答卷或操作证据', templateId: '模板 ID', templateVersion: '提交时版本',
    surveyOpenedAt: '首次收到表单挂载事件', submitAttemptCount: '收到提交尝试事件数', submitFailureCount: '客户端未确认次数（可含断网）',
    lastSubmitFailure: '末次失败类别，非最终状态', deadlineUnsubmittedAt: '休息结束未提交检查时刻；仅2、4，空不代表已提交',
    templateItemsSource: '题面依据', itemCode: '题号，无内容阶段以空题号占位', displayed: '提交时列为展示题；未知为空',
    prompt: '冻结题面', answer: '提交值，复合值为JSON', draftAnswer: '仅草稿值', submittedAt: '提交时间',
    correctCount: '本次测试正确数', passCount: '当次通过线', passed: '当次是否通过',
  }),
  quality: table('11_数据质量', [...participantKey, 'flag', 'reference'], {
    ...person, flag: '复核代码', reference: '任务/请求/阶段等定位键', detail: '复核说明，不自动剔除',
  }),
  reminders:table('12_任务2提醒与确认',[...participantKey,'recordKind','recordId'],{
    ...person,...segment,...task,recordKind:'modal/ticker 为系统计划，entry 为主动入口',recordId:'计划ID或入口ID',
    planId:'系统计划键',queueOrder:'本段题序',plannedAt:'服务端计划时点',shownAt:'绘制回执客户端时刻',
    resolvedAt:'操作客户端时刻',durationMs:'页面单调钟决策耗时',visibleMs:'可见累计，缺报留空',
    shown:'1有绘制回执，0明确跳过，空未知；许可不等于展示',skipReason:'明确跳过原因',
    outcomeGroup:'结果分组',outcomeDetail:'具体操作',entrySource:'入口来源',entryId:'主动入口键',confirmId:'切换确认键',
    reminderId:'关联提醒键',pendingCountAtShow:'展示时待答数',pendingCountAtClick:'点击时待答数',
    aiStreamingAtShow:'展示时AI是否输出',switchId:'实际切换键',restartDelayMs:'关闭至首次主线有效行为',
    restartDelayIncludingMaterialMs:'含主动材料的恢复间隔',recoveryCensorReason:'右删失原因',
  }),
};

Object.assign(schema.teams.fields,columns('conditionDesignVersion paperCondition attentionRegime collabSetting taskFormVariant taskFormVersion aiWelcomeVersion','配对冻结版本与处理条件，旧局留空'));
Object.assign(schema.participants.fields,reminderCounts,columns('laterCount goCount entryCount confirmEnterCount confirmStayCount confirmUnselectedCount materialActionCount','个人实际回执计数'));
Object.assign(schema.segments.fields,reminderCounts,{creditedMs:'服务端确认阅读毫秒'});
Object.assign(schema.a.fields,{handoffMemo:'交接备注原文',cluesMentionOrdinary:'依据中出现普通，仅词面',cluesMentionImportant:'依据中出现重要，仅词面',taskFormVariant:'A表版本'});
Object.assign(schema.b.fields,nodes,{meeting13Evidence:'B四节点原始记录，空草稿保留'});
Object.assign(schema.collaboration.fields,nodes,{meeting13Evidence:'B四节点原始记录，空草稿保留'});
Object.assign(schema.side.fields,columns('pairedItemCode slotRole itemCharCount plannedReminderType reminderShown reminderSkipReason modalChoice sideCorrectPoints','v2配题、展示证据及正确分值；静默不算跳过'));
Object.assign(schema.ai.fields,{aiWelcomeVersion:'纯前端欢迎卡版本'});
Object.assign(schema.switches.fields,columns('entrySource entryId reminderId confirmId restartDelayIncludingMaterialMs recoveryCensorReason','关联入口与恢复窗口'));
Object.assign(schema.surveys.fields,{conditionDesignVersion:'条件设计版本'});
Object.assign(schema.quality.fields,{conditionDesignVersion:'条件设计版本'});

const treatment13 = columns('conditionDesignVersion paperCondition attentionRegime collabSetting taskFormVersion taskFormVariant sidePairingVersion sideCorrectPoints instructionVersion aiWelcomeVersion scoringRulesVersion bankHash policyHash','第十三次设计：冻结配置和版本，旧版新增字段空');
Object.assign(schema.teams.fields,treatment13);
Object.assign(schema.participants.fields,treatment13);
Object.assign(schema.segments.fields,columns('laterCount goCount entryCount confirmEnterCount confirmStayCount confirmUnselectedCount materialActionCount paperDigest sharedCount exclusiveCount totalChars hiddenCount','分段统计，未启动不补零'));
for(const table of [schema.b,schema.collaboration]) Object.assign(table.fields,{
  changedSinceUnlock:'开放前到提交发生字段变化，缺任一节点留空',changedFieldCount:'六栏、重要机会、重要风险、建议、信心共十项',
  firstMaterialsAt:'首次查看 A 原件服务端时间',firstMaterialsRevision:'首次查看原件时草稿版本',
});
Object.assign(schema.ai.fields,{captureAllowed:'正式工作且强AI才有截图权限'});

function cell(value: unknown) {
  if (value == null) return '';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') return String(value);
  let text = value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : JSON.stringify(value);
  if (/^(?:\s*[=+\-@]|[\t\r\n])/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}

export class ResearchTables {
  private readonly data = new Map<keyof typeof schema, { lines: string[]; keys: Set<string> }>();

  add(id: keyof typeof schema, row: Record<string, unknown>) {
    const { key, fields, name } = schema[id];
    const group = this.data.get(id) ?? { lines: [] as string[], keys: new Set<string>() };
    const identity = JSON.stringify(key.map(k => row[k] ?? null));
    if (group.keys.has(identity)) {
      if (id === 'quality') return;
      throw new Error(`Duplicate research key: ${name}`);
    }
    group.keys.add(identity);
    group.lines.push(Object.keys(fields).map(k => cell(row[k])).join(','));
    this.data.set(id, group);
  }

  async write(root: string) {
    const dir = join(root, 'analysis');
    await mkdir(dir, { recursive: true });
    const counts: Record<string, number> = {};
    const dictionary = ['# 科研分析表 v8', '', '先按01的excludeTeamForExit排除整组，再查11复核项。UTF-8 BOM；标识与手机按文本导入。空白非零，布尔 1/0，At 为 UTC，Ms 毫秒，Seconds 秒。可能触发公式的文本前加英文单引号，原文以 JSON 为准。除排队、登录、连接与等待、08、10 的阶段标识和显式测试字段外，行为统计只算正式轮。不要把不同粒度的明细直接相乘。12按参与者与计划或入口汇总，未知不可当作未显示。'];
    for (const [id, { name, fields, key }] of Object.entries(schema)) {
      const lines = this.data.get(id as keyof typeof schema)?.lines ?? [];
      counts[name] = lines.length;
      await writeFile(join(dir, name), '\uFEFF' + [Object.keys(fields).join(','), ...lines, ''].join('\r\n'));
      dictionary.push('', `## ${name} (${lines.length} 行)`, '', `唯一键：${key.join(' + ')}`, '', '|字段|含义|', '|---|---|',
        ...Object.entries(fields).map(([k,v]) => `|${k}|${v}|`));
    }
    await writeFile(join(dir, '字段字典.md'), dictionary.join('\n') + '\n');
    const rootDir = resolve(__dirname, __dirname.includes('dist') ? '../../../../..' : '../../../..');
    const manual = await readFile(join(rootDir, '02_specs/04_pre_deploy/数据库文件夹手册.md'), 'utf8');
    const guide = manual.match(/<!-- analysis-guide-start -->([\s\S]*?)<!-- analysis-guide-end -->/)?.[1];
    if (!guide) throw new Error('Missing research export guide');
    await writeFile(join(dir, '分析入门.md'), guide.trim() + '\n');
    return counts;
  }
}
