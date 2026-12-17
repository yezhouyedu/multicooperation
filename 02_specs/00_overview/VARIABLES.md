# VARIABLES.md

## 2026-12-17 当前科研口径

晚版分析层和个人变量 v4、时间戳 v3：任务2按已确认答案、个人到达和可判分母区分，跨公司按角色时间交集，恢复变量为首条可匹配活动代理。AI 等待补展示证据，原始消息按人完整留档。计分、条件、干预和门槛不变。

表 08 新增完整系统消息组装版本、来源、指纹与长度，按 `aiConfigVersion` 关联 `ai_config`，新旧配对分别分析。表 09、公司时间分配、主线恢复与任务2作答可靠性见[审计报告](../03_execution/1217_正式实验前科研变量全面审计报告.md)，字段以[手册](../04_pre_deploy/数据库文件夹手册.md)及随包字典为准。

## 2026-12-16 晚：科研分析口径

任务2逐题分析用表 07 `item_v2` 的 `reactionTimeMsV2`（末次连续展示至点击），累计看题用 `cumulativeViewDurationMs`，个人释放至作答用 `arrivalToAnswerMs`。旧 `panel_v1` 不混算。

以[数据库文件夹手册](../04_pre_deploy/数据库文件夹手册.md)首节为准。主线、AI、任务2摘要只算正式，`byPhase` 保留练习与合计；练习理解题作答与通过分开。A/B 各按自己开始时刻定位公司，跨段只计一个任务。表 01 和 11 先核配对与质量，条件看场次快照，行为看按人、段、任务、请求或题目去重的 02–10。未新增实验条件、评分系统或身份变量。

> 历史：2026-09-06 九条件、V0.4、V3.0 与线上实验质量口径版
> 位置：`02_specs/00_overview/VARIABLES.md`

## 1. 文档目标
本文件定义：
- 哪些字段必须直接落库
- 哪些行为必须以事件日志记录
- 哪些分析变量依赖导出后计算

## 2. 直接落库的基础业务字段
### 2.1 参与者与配对
- `participantId`
- `phone`
- `joinSequence`
- `assignedRole`
- `sessionId`
- `pairingId`
- `practiceOrFormal`

### 2.2 阶段与时间
- `phase`：`instruction | practice_ready | practice_quiz | practice | formal_ready | formal_work | formal_break | end`
- `segmentIndex`
- `segmentType`
- `segmentStartedAt`
- `segmentEndsAt`
- `segmentRemainingSeconds`
- `workDurationMinutes`
- `breakDurationMinutes`

### 2.3 公司与主线进度
- `companyId`
- `companyOrderIndex`
- `sessionCompanySequence`
- `aCompanyStartedAt`
- `aCompanyEndsAt`
- `aCompanyRemainingSeconds`
- `aInfoUnlockedAt`
- `bOpenedAInfoAt`
- `bAssignedAt` 起只累计正式 WORK；`bReviewCompletedAt` 满 300 秒，`bCanSubmitAt` 为该时点与 A 提交较晚者，任一未达为空；点击不强制。历史原值与复算分列。
- 新增指导语、表单、计时、人工评分版本与 `sideCorrectPoints=0.5`；A.3 选择和实际填写分开，B 来源解释与综合判断长度标志、AI 双档推理和等待指标见[手册](../04_pre_deploy/数据库文件夹手册.md)。财务填空不入研究变量。
- `bViewedAMaterialsAt`：B 首次点击解锁 A 原始材料的时间
- `bAOriginalMaterialsVisibleMs`：B 在该公司中让 A 原始材料标签保持网页前台可见且获焦的累计毫秒数；不是眼动或实际阅读时长
- `feedbackSendContext`：B 确认发送反馈时，B 来源任务/公司与 A 当时活动任务/公司的服务端快照
- `aSubmittedAt`
- `bCompletedAt`
- `taskFrozenAt`
- `taskResumedAt`

### 2.4 快照与恢复
- `snapshotId`
- `snapshotType`
- `snapshotLabel`
- `snapshotTakenAt`
- `restoreSourceSnapshotId`
- `restoreAt`

### 2.5 AI 元数据
- `aiMessageId`
- `contextType`：`main | side`
- `aiLevel`：`basic | advanced`
- `imageEnabled`
- `provider`
- `model`
- `requestId`
- `companyScopedContextKey`
- `sideScopedContextKey`

## 3. 必须记录的事件日志
### 3.1 配对与页面进入
- 进入登录页
- 登录成功/失败
- 进入等候室
- 进入同步准备页 1 / 2
- 组内随机分配角色
- 配对成功
- 进入指导语
- 进入测试题
- 测试题提交 / 通过 / 未通过
- 进入测试轮
- 教学引导开始 / 步骤完成 / 教学完成
- 进入正式实验

### 3.2 主线行为
- A 打开公司
- A 保存草稿
- A 到达 `5` 分钟自动保存
- A 侧信息就绪与 B 侧满足双条件分开
- B 首次看到公司
- B 首次打开 A 信息区
- B 保存草稿
- B 提交主任务
- 工作段冻结
- 工作段恢复

### 3.3 问卷与休息段
- 进入工作段回顾或休息等待阶段
- 问卷开始作答
- 问卷提交
- 问卷超时结束
- 进入下一工作段

### 3.3A 段前指导语
- runtime 阶段 `pre_segment_instruction`
- `instructionOrderSeed`、`themeOrderSeed`、工作段对应文本 ID、主题和显示顺序
- 每名参与者的打开、开始、完成时间和阅读时长
- 中性组 N1/N2/N3、合作组 C/V/S 在团队内各出现一次

### 3.4 任务2行为
- 顶部入口滚动开始
- 顶部入口滚动结束
- 点击“任务2”
- 点击滚动消息
- 进入任务2展开页
- 退出任务2展开页
- 选择任务2题答案
- 切换上一题/下一题
- 新工作段重置任务2累计

### 3.5 AI 行为
- 主线 AI 请求发送
- 主线 AI 请求完成/失败
- 副线 AI 请求发送
- 副线 AI 请求完成/失败
- 上传图片尝试
- `basic` 模式图片被拒绝

### 3.6 线上实验质量与退出
- `ParticipantIntegrityState`：每名被试的当前监测状态、最近心跳/有效操作、四类质量旗标、累计区间次数与时长、正式退出原因、规则承诺和最终自报
- `OnlineIntegrityInterval`：每次 `OFFSCREEN / INACTIVITY / DISCONNECT` 的起止时间、时长、工作段、公司/任务上下文和是否违规
- 全部切屏区间都记录；只有未授权区间严格超过 Session 快照中的 `offscreenViolationSeconds`（默认 2 秒）才设为正式违规
- 120 秒无有效操作显示确认弹窗；20 秒内明确确认只记软提醒，超时才开启无效区间并令 Session 数据不可用
- 关闭网页后由服务器周期扫描心跳；超过连接宽限记录掉线区间，超过退出阈值正式退出
- A 正式退出时 Session 进入 `TERMINATED` 且 B 停止；B 正式退出时 A 继续，后续段前同步不再等待 B
- 剪贴板只保存字符数、带 Session 盐的哈希、内外来源分类、是否紧邻切屏，以及当时的工作段/任务/公司关联，不保存原文；当前标签页刷新后仍保留最近 50 个平台内复制哈希用于分类

## 4. 快照与分析关键口径
- B 的 `5` 分钟快照必须带 `snapshotType = b_five_minute_snapshot`
- 快照名称必须带“5分钟快照 + 时间戳”
- 测试轮与正式轮必须通过 `practiceOrFormal` 区分，不能混用
- 主线 AI 日志必须带 `companyId`
- 副线 AI 日志不得因公司切换丢失上下文，但要带 `segmentIndex`

## 5. 依赖导出后计算的分析变量
- 主线有效时长
- 副线停留时长
- 主副线切换次数
- 从双条件满足至首次查看结果、解锁材料、提交的有效工作延迟分别读 `bInfoDelayFromGateMs/bMaterialsDelayFromGateMs/bSubmitDelayFromGateMs`
- B 从打开 A 信息区到提交的延迟（若仍记录）
- 不同工作段下主线/副线/AI 使用差异
- `basic` 与 `advanced` AI 条件下的行为差异

## 6. 当前明确约束
- 角色来源不是 admin 上传字段，也不是“先来固定 A、后来固定 B”；而是先按进入顺序成组，再在组内随机分配
- 公司顺序按 session 固定随机、无放回
- B 是否“看过 A 信息”仅作为行为记录口径，不再作为提交门槛；真正提交门槛是 A 已提交且 B 当前公司的 `bCanSubmitAt <= now`
- 副线已完成累计只在当前工作段内有效
- 截图按钮属于页面内材料处理工具；图片发送 AI 时沿用附件事件、`imageRef` 和相对路径，不采集整屏原始截图日志
- 数据清洗必须同时读取 `online_integrity.json`、participant `qualityFlags` 与 session `qualityFlags`；任一被试出现无效区间、正式切屏违规或正式退出时，`sessionDataUsable = false`
