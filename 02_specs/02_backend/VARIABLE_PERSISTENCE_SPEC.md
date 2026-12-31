# VARIABLE_PERSISTENCE_SPEC.md

> 第十三次会议｜2026-12-31 生产已部署 `a680d2c`。开场前在 Admin 新建并激活 v2 实验局；旧局按快照解释。 [上线回执](../../docs/plans/2026-12-31-meeting13-overhaul/implementation.md)。

ExperimentRun 固定条件及提醒策略，BlockPaper 按局、区组、段存卷，SideTaskPlan 冻结题目；ResearchReceipt 按局、人、事件幂等，ReadingCredit 按局、人、工作段累计，TaskAssignment.meeting13Evidence 保留各节点草稿与版本。新增字段缺失不可自动填 0。

## 2026-12-17 晚 任务2写入

`SideTaskExposureLog.deduplicationKey=side-task-answer:<participantId>:<planId>`，与 `ExperimentEvent` 在同一事务创建，历史先查已有行。重试读首份答案，首次校验配对、工作段、截止、计划与选项。展示接口不能写答案。浏览器缓存原点击快照，服务端未确认不标完成。面板事件 payload.visitId 串联进出，无迁移、无历史回写。数据解释见[手册](../04_pre_deploy/数据库文件夹手册.md)。

## 2026-12-17 AI 配置

新配对在 `AiProfile.settings` 冻结 `admin_only_v2` 和两段完整提示词，版本前缀 `flash-v2-`。`AiMessageLog.inference` 保存 `promptAssemblyVersion/systemPromptSource/systemPromptHash/systemPromptLength`。旧版哈希和组装器独立兼容，不回填。导出只引用本次场次配置，按白名单归档，不导出凭据。见[手册](../04_pre_deploy/数据库文件夹手册.md)。

## 2026-12-16 晚：导出与题面追溯

仅新增测试提交时 `QuestionnaireResponse.answers.templateItems`，存判题所用模板，不把答案键写入参与者进度或事件。旧局无快照时标明 `current_template_not_historical` 或 `missing`，不重判。正式问卷取提交时 `answers.items`。无表迁移；分析包与质量标记在导出时生成，不写回实验事实。详见[数据库文件夹手册](../04_pre_deploy/数据库文件夹手册.md)。

> 更新时间：2026-08-10
> 本文档定义当前已经落地的实验必要变量保存层。流程以 `APP_FLOW.md` 为准，A0-A8 条件分配以 `实验条件与区组随机方案.md` 为准，线上质量以 `线上实验质量与行为监测方案.md` 为准，导出结构以 `数据库文件夹手册.md` 为准。

---

## 1. 保存层目标

保存层必须同时满足：

- 支撑实验运行时恢复，不因刷新、断线或阶段切换丢失任务状态。
- 保存实验条件、角色和公司顺序三层独立随机化的 seed、方法、时间与结果。
- 保存被试关键行为、答题全文、AI、任务2、问卷、段前指导语和时间戳原始事实。
- 生成可独立阅读、可审计、可后处理的 session → participant 树状导出包。

业务运行表不是论文分析的唯一真相源；分析时应结合随机化审计、实验事件、内容表与导出文件。

## 2. 当前四层结构

### 2.1 业务运行层

核心模型：

- `Session`、`Pairing`
- `TaskAssignment`、`TaskSnapshot`
- `SessionSegmentState`
- `QuestionnaireTemplate`、`QuestionnaireResponse`
- `SideTaskItem`、`SideTaskPlan`、`SideTaskExposureLog`、`SideTaskSessionConfig`
- `AiMessageLog`

这一层支撑页面、阶段推进、草稿、公司流转、任务2队列、问卷和 AI 请求。

### 2.2 行为与幂等层

- `ExperimentEvent`：关键行为、段前指导语、任务1/任务2切换、AI 等待/结束、恢复活动等审计事件。
- `TaskProgress`：保留历史 progress 与部分兼容阶段记录；新分析优先使用 `ExperimentEvent`。
- `IdempotencyRecord`：保护 ready、段前指导语、问卷、A/B 提交、查看 A 信息/材料和任务2作答等关键 POST。

### 2.3 随机化审计层

- `ExperimentRun`：一次正式实验局，保存主 seed、设计版本、状态和已生成区组数。
- `ExperimentConditionSlot`：保存 A0-A8 九条件平衡区组槽位、区组位置、全局位置、block seed 与领取结果。
- `RandomizationAudit`：保存角色随机、正式公司顺序、B 动态公司分配和相关审计日志。
- `Session.experimentRunId / experimentCondition / conditionAssignedAt`：保存 session 实际领取结果。

实验条件、角色和公司顺序不得共用 seed。条件槽位在两人匹配成功的数据库事务中原子领取，已领取槽位不得回收。

### 2.4 Session 配置快照层

当前不另建 `SessionConfigSnapshot` 表，使用 `Session.experimentSnapshot` 固化：

- `experimentMode`、`experimentRunId`、`experimentCondition`
- `aiEnabled`、`aiCondition`、`practiceAiState`、三段 `segmentAiStates`
- `sideDispatchMode`、`narrativeGroup`、`themeOrder`
- `instructionPlan`
- 固定变量与各类 seed

Admin 后续切换模式、实验局或配置，不得改变已创建 session 的快照。

测试轮 AI 统一口径：所有条件均不显示 AI 区，所有新 Session 均拒绝 `phase=practice` 的 AI 请求；正常新 Session 不产生测试轮 `AiMessageLog` 或图片附件。测试轮任务的 `aAiLevelAtWindow / bPreAAiLevel / bPostAAiLevel` 保存为 `null`。

## 3. A0-A8 必要保存口径

| 条件 | AI | 任务2提醒 | 叙事 |
| --- | --- | --- | --- |
| A0 | NONE | continuous | neutral_info |
| A1 | BASIC | continuous | neutral_info |
| A2 | ADVANCED | continuous | neutral_info |
| A3 | BASIC | batch | neutral_info |
| A4 | BASIC | continuous | coop_narrative |
| A5 | ADVANCED | continuous | coop_narrative |
| A6 | ADVANCED | batch | neutral_info |
| A7 | NONE | batch | neutral_info |
| A8 | NONE | continuous | coop_narrative |

A0/A7/A8 必须满足：

- `aiEnabled=false`、`aiCondition=NONE`。
- 测试轮与正式段都不向参与者展示任务1或任务2 AI。
- 后端拒绝 AI 请求。
- 导出中 AI 请求数和图片附件数均应为 0。
- 正式任务的 `aAiLevelAtWindow / bPreAAiLevel / bPostAAiLevel` 保存为 `null`，不能回退误记为 BASIC。

A0-A8 的实际 AI、提醒、叙事与指导语暴露必须和 session 快照一致；A0/A7/A8 均要求前后端无 AI。旧 `upgradeCohort` 只用于历史兼容，新正式 session 写 `null`。

## 4. 当前必须保存的关键事实

### 4.1 流程与问卷

- 登录、角色分配、开篇指导语、任务表预览、两次 ready 屏障。
- 测试题所有 attempt、通过结果与测试轮教学事件。
- 三次段前指导语的打开、完成、文本 ID 和阅读时长。
- 三个工作段回顾、V3.0 最终长问卷的实际显示题号、跳题上下文和原始答案。
- 独立支付手机号确认状态；完整手机号不得写入问卷答案或分析导出。

### 4.2 任务1与公司流转

- A 的正式公司顺序、5 分钟窗口、自动提交与内容快照。
- B 的 locked pool / PreA fallback 分配路径、候选池、seed 及 `bAssignedAt`。分配日志不预测开放；`bReviewCompletedAt` 在有效工作 300 秒时落库，`bCanSubmitAt` 取达标与 A 提交较晚者。
- 版本快照、A.3 选择和实际文字、B 来源与长度、提前查看/提交复算及 AI 请求指标按[数据库文件夹手册](../04_pre_deploy/数据库文件夹手册.md)；财务表不参加科研序列化。
- B 查看 A 信息、解锁 A 原始材料与最终提交的独立时间戳。
- B 实际发送反馈时的 B 来源任务/公司，以及服务端快照的 A 当时活动任务/公司。
- B 查看 A 原始材料时成对的前台可见/获焦区间事件；导出按公司合并为累计毫秒数。
- A/B 答题全文、B feedback、段末冻结与恢复快照。

### 4.3 任务2

- session 共享计划、题目、队列顺序、`scheduledAt`、`releasedAt` 和段末归档。
- A/B 各自的提醒、打开、作答、正确率、反应时与任务2 AI。`SideTaskExposureLog` 按人按题记录 `side_task_opened` 和未答离开的 `side_task_view_ended`。`side_task_answered.payload` 同存答案与 `item_v2` 快照，打开事件迟到也按快照导出 `reactionTimeMsV2`；旧面板 `panel_v1` 不回填。
- continuous / batch 只改变提醒频率，不改变后台题目实际到达节奏。
- 测试轮真实任务2为 0；`practice_demo_sidetask` 只作为教学行为，不进入正式任务2变量。

### 4.4 AI 与附件

- user/assistant 消息、`requestId`、上下文类型、公司/任务2归属、工作段、实际模型、AI 档位、耗时和错误。
- 图片保存为文件；JSON 只保存 `imageRef + relativePath`，不得保存 base64。
- `ai_wait_started / ai_wait_ended` 与主线/任务2活动用于生成 `timestamps.json`。

## 5. 导出与真相源

导出由 `ExportJob`、`ExportService` 和 `StorageService` 生成，生产文件写入 `STORAGE_ROOT=/app/storage` 对应的 `multi-cooperation_server_storage` volume。

主要真相源：

- 流程：`02_specs/00_overview/APP_FLOW.md`
- 条件：`02_specs/03_execution/实验条件与区组随机方案.md`
- 问卷：`02_specs/03_execution/问卷流程方案.md`
- 树状导出：`02_specs/04_pre_deploy/数据库文件夹手册.md`
- 时间戳：`02_specs/04_pre_deploy/时间戳变量保存方案.md`

## 6. 当前边界

当前已保存足够原始事实，可后处理任务2正确率/反应时、B 查看/提交延迟、主副任务时间占比与恢复时滞。

仍属于后续分析或评分模块：

- 内容质量评分与人工评分员流程。
- gold fact / gold issue 金标准。
- AI 采纳率自动编码。
- 更细的滚动、原始高频 focus/blur 和逐操作停留时间。正式 `OFFSCREEN` 区间与剪贴板摘要已经保存，不属于此后续项。
