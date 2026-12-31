[From: Codex]
# 第十三次会议 Plan 2｜只读审查，等待复核

12 份 Word 用 Word 导出逐页看图：00/九局/界面/42E/42F/配题/AI/48A/B/C/D/04 分别 1、1、4、4、4、3、2、2、2、2、2、1 页。沿用 Plan 1 八模块和已定决定，以下修正优先。04 覆盖图3数量图注，00 限新场次。图注、本地文件链接、开发说明、篇名及组号不进界面。未查生产。

## 1 分组与隔离

论文1–9 对应 A0 A1 A2 A7 A3 A8 A4 A6 A5；无/基础/高级为1,4,6 / 2,5,7 / 3,8,9。1–3高频，4–9保护；6/7/9协作48B/D，余下中性48A/C。同队三段固定。1:4、2:5、3:8 比较打断和确认组合；4:6、5:7、8:9 同时改变文本、题和提示，不单独归因。以团队为随机单位，曝光是处理后变量。

apps/server/src/experiment/experiment-conditions.ts 保留旧表，按 run.designVersion 选 v2；auth/auth.service.ts:441,530,575–655,822 配对事务冻结 Plan 1 模块1全部字段、instructionVersion、卷摘要、配置哈希、文本排列、角色。源码用 sideDispatchMode=continuous/batch、narrativeGroup=neutral_info/coop_narrative，不能照抄简报别名；batch 在 v2 禁启动旧批提醒。Admin 创建/激活/续领、准入和运行态都校验版本；旧局只读，不自动切换；保留换轮隔离，拒绝旧客户端进入 v2。manual 独立调试 seed，不占正式槽。参与者 DTO 仅发本人行为参数和正文。

Prisma schema.prisma 增量提案（ID沿用原类型，时间UTC）：ExperimentConfig.meeting13Policy Json?；ExperimentRun 复用 designVersion，增 paperBankHash String?、policySnapshot Json?；新增 BlockPaper(runId,blockIndex Int,segmentIndex Int,seed String,algorithm String,bankHash String,slots Json,digest String)，前三列主键，run 外键 Restrict。SideTaskPlan 加 slotRole String?、plannedReminderType String?、itemCharCount Int?、itemSnapshot Json?。TaskAssignment 加 meeting13Evidence Json?；新增 ReadingCredit(sessionId,participantId,segmentIndex Int,epoch String,seq Int,creditedMs Int,lastAt DateTime,visible Boolean)，前三列主键。新增 ResearchReceipt(sessionId,participantId,eventId String,segmentIndex Int,kind String,clientAt DateTime?,receivedAt DateTime,body Json)，前三列唯一，索引(sessionId,participantId,segmentIndex,receivedAt)，展示另建部分唯一索引按人及planId限一次。校验参与者归属。其余复用快照和事件，不双计。可空无回填，不改旧默认。缺版本走原逻辑，含旧27题、40题、原分值或未知、原材料权限与编辑器。42 是交接数，不作为线上断言。

## 2 排程与提醒

side-schedule.ts 另建 formal60_v3；auth 改三段 plannedCount，experiment.service.ts:3294 起排程及释放、答题截止、批提醒、SSE/runtime 与前端 sidetask-strip.tsx:271 分支。工作开始+10+20×(序号−1)秒，1..60，按服务端到时可答；19:50末题仅10秒，旧末题留30秒校验不能复用。三段180题每人，正确1分错/空0，测试0，任务1人工。Admin 分档编辑两类序号及主动确认，整数去重越界/交叉拒绝，预览时间、静默数；正式锁20分钟/60/10/20。建议按局冻结避免区组内换参数。

图1 左上任务2浅底细灰边无计数，滚动【任务 2 有待答题目】，统一入口 fixed_button/ticker。高频4/12/19/27/34/42/49/57强弹其余52滚动，保护4强弹38滚动其余静默。共同提醒时点未必同题。测试保留教学无确认无真实计划。调度放跨公司持久层，预下发段锚、planId、序号及类型，不提前给题面或答案；估计服务端时差，单定时器唤醒，先同步队列再显示，SSE仅校时去重。首载及恢复将已过时点设水位，页面实例+当前登录代际，服务端按人段题原子领取一次展示许可，过期拒绝，客户端再核可见性、段及阻断层，绘制后报告。许可不等于展示，断在两者间标 unknown，不补。按段末/终止、质量层、后台、断线历史、B反馈、任务2、既有强框、确认框、重复优先判定，沿用 Plan 1 原因码；重复只记诊断。无报告不能算跳过。刷新不重播，换公司保队列，段末关闭不代选。

图2 保护档无题也确认，入口下8px宽360高约192，非模态 portal；capture 被动监听可信 pointerdown、wheel、beforeinput、键盘与材料回调，按 composedPath 分材料/表单/AI/其他，排除框内及入口，不 preventDefault、不抢焦点，保留首次动作；iframe 用同源内监听或校验消息。图3 宽400高约180，居中，仅显示【任务 2 提醒】【任务 2 有待答题。未答的题保留到本段结束。】【稍后处理】【前往任务 2】。两框同等按钮，边距≥16px。强框挂全屏元素内，背景 inert，清焦，拦截 Esc、重复键、IME及旧按键释放，须新 pointerdown/up 同按钮同指针或新 Tab 后 Enter/Space；前往直接进入。选择重置活动，弹出本身不重置。质量层优先，遮挡后恢复原框，暂停计算可见反应时间；段末/退出优先清理。计时、发题、AI流、自动保存、同伴推进不暂停。

## 3 区组卷实测

第十次开会任务2题库20260906.xlsx 首表900行，非生产。sidetask-admin.service.ts:91–131 question_type→skeletonType、content_subtype→narrativeSubtype；按源主题N/C。字数正文、题干、A/B选项各 trim 后 Unicode 码点数之和含标点。每段N120、C60、V60、S60。题型顺序 TIME/ROLE/MAT/SCOPE/REC/WHY；N每段各20、N1..3各40。

段 | N最短/合计/最长 | C最短/合计/最长 | C题型 | C1–5 | 样卷N减C字数/逐对绝对差和
---|---|---|---|---|---
1|54/10109/119|76/6144/129|7/7/18/10/9/9|13/11/12/12/12|−233/295
2|57/9830/147|73/5317/144|各10|各12|−67/123
3|55/9903/121|73/5311/148|各10|各12|−53/65

实测基准：按子类前两字符、item_id 升序各取首6道C，依次在未用N按(异型标志,绝对长度差,item_id)取最小；三段各30对零异型。第一段差明显。正式建局前离线生成：有效版本按编号冻结题面、选项、答案及摘要；seed=SHA256(算法版|runSeed|bankHash|blockIndex|段)，按哈希(seed|候选轮0..255|itemCode)排序各取6，逐型按上述贪心配，单题替换未用同型N至(总差绝对值,逐对绝对差和,最大差,编号序)不再下降，取最优轮。余N抽30共用；相邻两个位置一共用一专属，seed决定左右和排次，同位对应、队内独立答。每槽冻结两题ID/编码、摘要、题型、子类、长度、角色及序号。预生成所有区组，统计总差率、答案比例、频次与覆盖；建议总差绝对值/中性卷总长度>1%或异型阻止激活，另报难度分布。配对前核验题库哈希，禁止覆盖引用题；配对事务只读卷写180计划，不在锁中跑优化。

## 4 阅读

experiment.service.ts:490–576,2942 目前 openedAt 加 durationSeconds，切后台照走。pre-segment-instruction/page.tsx 与服务端共改。V3 按独立随机整数0..5选三篇排列，队内共用，刷新恢复。中性用同一份报告，两场会/交叉的两条线/培训课上的旧报告；协作用标注帮助发现漏项/提供判断依据/反馈与下一次交接。只渲染阅读材料和两段，不入AI。绘制后可见且聚焦启动，2秒一次带 epoch/序号/单调增量，hidden、blur、pagehide立即结算暂停；服务端锁本人段行，仅同代连续可见信用 min(客户端间隔,服务端间隔,2500ms)，断档重开不追计，最后一次补报尾差，累计≥15000且当前可见才允许完成，双人完成原子开工。刷新沿用已确认时间，换端废旧epoch；防直接调用完成接口，不证明目视阅读。记录打开、首次可见、累计、隐藏次数、双方完成与开工，等待不计工作。

## 5 指导与问卷

apps/web/src/content/meeting-13.ts 新建，instruction/page.tsx 按快照用42E/F六节逐字含表、展馆示例、固定20元公式、异常退出、同意按钮，保留原确认链。meeting-1213.ts:64,71,116–161 旧半分和综合判断仅旧版。practice-instructions.ts:19–23 演示与重置不冲突，不改。practice-quiz 不是硬编码题：experiment.service.ts:292–331,681,815 实取 practiceQuizTemplate 或 activeQuestionnaireTemplate，判分也取配置。未读取生产活动题，不能声称其中有某个题号；正式采集前只读导出模板ID/题干/选项/答案逐题比对半分、批量到达、提醒、旧备注、综合判断、来源、B门槛、六栏、计酬；未核不得放行采集。questionnaire/three-chapter-v1-1.ts:126–142 MC2-01 问列表到达而非打断，两组都逐题；MC2-02 可留频率但不测确认；MC3-02 核验记录/共同责任已非专属且不再轮换主题，检查 experiment.service.ts:4270,4302 动态拼题。SEG-SD-02、POST-STR-02/04 仍可用但负荷和奖励改变。冻结旧问卷与测试题，本轮不代改。

## 6 表单与证据

instruction/task-preview、practice P37、workspace/a、b、反馈页与 a/b-task-editor 共享变体，预览只读。四表沿 Word 原节序、速查、来源及完整绩效表，不复制旧分数。A.1例检测设备/12台，A.2六材料双方向≤30字，48B额外普通/重要示例；A.3两版各用原提示，去选择，handoffMemo原文+trim判非空；B只能看A.2/A.3及授权原件，屏蔽A.1。B重要项≤20字、可增删、未发现禁用，四来源保留原值另映射A的原始材料；删综合判断。48D只换填写第3条和反馈提示。汇总重要项未发现0否则非空行，普通三栏任空显示横杠，留自选建议和1–5信心，不代算判断或评分。人工规则A基础2、判断1/−1/−3、证据9/−2；B重要25及来源10、普通12/−10、规则一致5；团队20+5+5，细则以四表末节为准。

bDraft.normal48={own,mentioned,other}×{opportunity,risk}，叶{selected:排序去重1..6,zeroSelected:boolean}。空数组且false未答；0清编号，编号清0。同行A左右同号移列不补0；本人和A材料1同方向最后点击胜，跨方向独立。服务端拒绝矛盾输入。测试与正式未开放锁后四栏，拒绝伪写；开放不依赖查看。保存、恢复、提交都校验；不因草稿空拒绝保存。

experiment.service.ts:1309,1393,1484,1531,3907，b-review.ts：所有草稿、恢复、A提交、B计时、首次看、提交统一先锁session再按ID锁任务，重读revision和服务端时间，先结算边界后写新值。以分配起正式工作交集累计300秒，LockedPool先有A交卷则到阈值同时写review/unlock；PreA先到阈值则单写review，等A交卷再写unlock；跨段排除休息/阅读，段末恰满须封存，非工作期仍禁止读。meeting13Evidence 各节点仅首次写{thresholdAt,capturedAt,revision,draft,reason,lagMs}。所有A结果和原件签发路径先过同一门禁；首次view前停防抖，等在途，携最后草稿及expectedRevision、mutationId在同事务保存并冻结pre_view_a后才返回，冲突重同步不泄露。另记首次原件，不能假定先看结果。开放前只能保证服务器已收版本，迟到草稿另留版本时间，不能倒填。未提交保留末稿，不能称终稿；六栏自报不等于因果采纳。

## 7 AI与权限

workspace/a:143、b:361 无条件给回调，workbench-layout:178 按回调存在显示。统一正式工作且启用且 ADVANCED 才传 onSidebarCapture、onScreenshot，sidetask-strip 同判，核粘贴、快捷键和后端图片拒绝；基础保留文字。ai-chat-panel 按任务1公司/任务2段与强弱四格在历史顶部渲染固定操作提示含第二页快捷键，不进日志、模型、计费；不重置流。不改提供方或金融、准入、判退。

## 8 导出合同

recording/export.service.ts:770,847,1305,1464 和 research-tables.ts:56–170,214 同改，ZIP2、分析/个人8、时间5；沿用11表原键原列，以下花括号按笛卡尔展开。UTC、毫秒、布尔1/0，未观察空，确知无才0。事件按人+eventId幂等批送，附段/角色/公司/任务/页面实例/序列/客户端时刻/单调钟/服务端接收/校时误差，登录代际校验，失败本地按账号隔离重试，pagehide兜底。使用Plan1模块8事件枚举，统一字段为slotRole、queueOrder、sideCorrectPoints。原始明细入 events.jsonl，个人variables同步，时间戳保留原始与推导区分。

表 | 追加字段
---|---
01 | conditionDesignVersion,paperCondition,attentionRegime,collabSetting,taskFormVersion,taskFormVariant,sideScheduleVersion,sidePairingVersion,sideCorrectPoints,instructionVersion,aiWelcomeVersion,scoringRulesVersion,bankHash,policyHash
02 | 同01及下述计数（个人三段）
03 | 同计数按人段，paperDigest,sharedCount,exclusiveCount,totalChars,textId,visibleMs,hiddenCount
04 | handoffMemo,handoffMemoFilled,evidenceHasOrdinary,evidenceHasImportant（仅词面）
05、06 | {review,preUnlock,preViewA,final}×{At,Revision,ImportantOpportunityCount,ImportantRiskCount,Decision,Confidence,Material1Conflict}及各节点×六栏×{Ids,ZeroSelected,Unanswered,Count}，changedSinceUnlock,changedFieldCount（六栏每栏一项，重要两表各一项、建议及信心各一项，缺任一快照留空）
07 | slotRole,itemCharCount,pairedItemCode,plannedReminderType,reminderShown,reminderSkipReason,modalChoice,sideCorrectPoints,points；不改原逐题反应时，未到题不得算错
08 | aiWelcomeVersion,captureAllowed（不造欢迎消息）
09 | entrySource,entryId,reminderId,confirmId,restartDelayIncludingMaterialMs,recoveryCensorReason；旧restartDelayMs保留
10 | questionnaireVersion,conditionDesignVersion；不改历史选项
11 | 复用flag/reference加 paper_mismatch、missing_receipt、duplicate_display、unlock_snapshot_missing、material_conflict、timing_uncertain，仅复核

计数列：{modal,ticker}×{Planned,Shown,Skipped,Unknown}Count、laterCount,goCount,entryCount,confirmEnterCount,confirmStayCount,confirmUnselectedCount,materialActionCount。按计划左连，静默不算跳过，未开始段不进曝光分母。

12_任务2提醒与确认.csv 主键 sessionCode+participantId+recordKind+recordId，系统按planId，主动按entryId含直达，确认不重复成行。字段 recordKind,recordId,sessionCode,participantId,role,workSegment,taskAssignmentId,companyId,planId,queueOrder,plannedAt,shownAt,resolvedAt,durationMs,visibleMs,shown,skipReason,outcomeGroup,outcomeDetail,entrySource,entryId,confirmId,reminderId,pendingCountAtShow,pendingCountAtClick,aiStreamingAtShow,switchId,restartDelayMs,restartDelayIncludingMaterialMs,recoveryCensorReason。系统24/156或3/3为每人完整三段计划强/滚；第07表保留静默。强弹稍后或确认留在原任务从关闭起，09从返回起，取同人同公司同段首次有效编辑/任务1 AI，扩展口径再含主动材料，触发关闭的同一操作计0；切走、下次打断、换公司、段末、断线先到则右删失。不得解释为真实注意。材料明细复用JSONL，不增13：MaterialTabs用户切换、PDF可信翻页、sheet切换、阅读滚动累计≥100px每3秒最多一次，记录materialId/code,pageNumber,isAMaterial,actionKind；排除自动加载及恢复。字典、入门、包内手册逐列同步，先按01整组排除再核11。

文档：数据库文件夹手册、变量记录与服务器导出方案、时间戳变量保存方案、变量实现自检表、APP_FLOW、PRD、实验条件与区组随机方案、线上实验质量与行为监测方案、段前指导语方案、问卷流程方案冲突备注、1213研究逻辑与验收、SIDETASK_REBUILD_SPEC、VARIABLE_PERSISTENCE_SPEC、AI_PANEL_SPEC、SIDETASK_PANEL_SPEC、A_B_WORKBENCH_UI、experiment_necessary、根中英及两端README、02_specs索引、启动prompt、03_tracking/progress及lessons、部署运行手册。历史报告保留，不提交私有原件。

## L3 放行与停止

批准后按版本/卷→排程→界面与证据→导出→全流程顺序，每步失败即停。仅隔离库校验主机端口和随机库名后 corepack pnpm --filter server exec prisma generate、corepack pnpm --filter server exec prisma migrate deploy、corepack pnpm --filter server test --runInBand、corepack pnpm --filter server build、corepack pnpm --filter web build、git diff --check。新增 node scripts/verify-meeting13.cjs --full 与 --readback（计划命令，尚未运行）。迁移前留v1混合夹具基准，迁移后同数据逐字段比11表原列、原JSON、附件哈希、槽位、表行摘要；排除动态导出时间，旧空列不填0。空库和升级库都跑，旧二进制读扩展库演练。

真实双浏览器独立上下文 A1/A4 各一队不加速，另A0与九条件矩阵。登录配对→42→只读48→测验→P37教学→准备→阅读隐藏/刷新/伪完成→三段真实20分钟含两休息、问卷和报酬→Admin下载。断网、双页、后台、段末、质量层、输入法、点击穿透、PDF、AI流用本地mock，跨段PreA与LockedPool并发保存、材料1、空/0与恢复、截图权限、重复提交均留反例。1280×720、1440×900、小屏及放大截图对照三图四表，核滚动拖拽、按钮边界与文案差分，不改布局不加字。解压逐行读12表及JSONL，核每人180计划、共用同位、实际呈现与跳过守恒含未知、答题积分、三快照及段末删失；60人同步峰值测领取和批写延迟，不等同真人容量。

收到 brief-02 及明确部署授权后才核空场、备份库/storage/环境/源码，SHA256、pg_restore -l及隔离恢复，固定提交部署，核公网资产、健康、权限、历史只读摘要。未开v2可回旧应用保留新增结构；已有v2写入立即关新入场，保留兼容读写版本前向修复，不降库不覆盖。越权、混卷、重复提醒、历史漂移均停止。

待复核：建议正式局锁配置（换参数新建局，牺牲现场便利换区组一致）；建议1%字差门槛先跑全卷再定。测试题和问卷新版到位前仅限隔离验收。本文不代表已迁移、跑通或上线。
