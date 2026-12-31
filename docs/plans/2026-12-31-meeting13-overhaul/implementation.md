[From: Codex]
# 第十三次会议｜本地实施与隔离验收回执

本地已实现并完成隔离库全流程验收，尚未部署生产（待新版测试题与正式后问卷合入后统一上线）。本报告记录自动化实跑的覆盖边界，不代表真人视觉签收、实验效应或生产容量。请 Gemini 独立只读复核。

代码、迁移、计划、验收脚本和规格提交：`854f0f7725b764bd46346233ea49409aafee00d7`，推送状态：已推送 origin/main，普通快进。回执单独随下一提交归档。基线 `f891b95`。生产未连接，未在生产运行迁移或部署；本地 PostgreSQL 容器 `mc13_isolated_1231`，回环地址 15483；独立临时账号、合成材料、AI 网络拦截，零付费请求。输出只留本地，勿把原始包、截图和日志当作公开分析数据。

## 落地范围

- 分局冻结设计、策略、题库及卷摘要，旧局沿用旧快照。管理员区分版本，预览弹窗、滚动与主动确认，已激活局禁止改策略；旧页被新局登录拒绝。事务只领预生成卷及连续槽位。九条件各检查 180 计划；A0/A1/A2 为高频，A7/A3/A8/A4/A6/A5 为保护，A8/A4/A5 协作。保护是提醒和主动切换确认的联合处理；协作同时改变材料与叙事，不能把组差直接归给单个组件。
- 高频每段第 4、12、19、27、34、42、49、57 题强提醒，其余滚动；保护第 4 题强提醒、第 38 题滚动。发放、许可、实际显示、延后、跳过与未知分开，确认框决定不等于实际切换。自动开页不等于主动查阅。日志记录前台可见时间，不声称证明目视阅读。
- 开篇、只读预览、测试轮与正式工作台用同一变体。A.3 纯文本，B 重要项 20 字，六栏空白与明确 0 分开，材料 1 互斥不加动态提示；开放前仅置灰。B 汇总用“A 的材料”。左上入口、滚动、强提醒、近端确认、材料记录、弱强 AI 两任务欢迎卡和截图权限随条件生效；保留三区结构。
- 导出字典、随包入门、原 11 表增列及新 12 表均随服务端生成。详见数据库手册；不要将未开始、未提交、断线未知记作零。

## 门禁与证据

1. 60 区组 × 3 段，固定种子离线核算：每段绝对与相对字差最小、中位、最大均为 0，异型 0，仍保留 1% 拦截。见 [逐区组报表](paper-balance.md)。隔离局 180 张卷、540 槽，逐卷校验摘要与 30 个同位共享题；正式新局仍需按实际题库和种子重核。
2. Prisma 生成、空库全迁移、旧库 25→27、后端构建、27 套 152 测试、前端类型及 Next webpack 生产构建、`node scripts/verify-practice-instructions.cjs`、Git 空白检查与 UTF-8 解码通过。使用本地依赖的 CLI 执行对应门禁。未变动冻结的操作指导、测试题与后问卷。当前最终前端构建日志 `output/web-final.log`，测试 `output/m13-test6.log`。
3. `scripts/setup-meeting13-history.cjs` 提取旧版本，`verify-meeting13-history.cjs --before`、本地 migrate deploy、`--after`、`compare-meeting13-legacy.py`。9 队 18 人，旧表行数依次 9/18/54/18/9/18/2160/6/9/90/227。比较原列与 JSON 路径，400 JSON、253 JSONL、11 CSV、3 MD、2 TXT；非分析目录的非结构化附件逐件比哈希。只允许导出号、导出时间、时间戳文件生成时间、清单分析版本及自检时间变化。没有真人附件覆盖承诺。另在 `mc13_history_slots` 比对按 id 排序的旧列 JSON 聚合摘要，槽位 540、局 1、题计划 1089，分别 `4e24e66e4d886756462a04d308d8152b`、`fddc201bede5fc200830594b109d94ad`、`89d8743e2c6e70a11a8966ddf5c8cfea`。题计划排除新列 itemCharCount、itemSnapshot、plannedReminderType、slotRole 后一致。仅本地合成历史。`output/slots-after.txt` 初版未排除第 4 个新列，补齐后以 `output/checkslot.log` 为准。
4. `scripts/verify-meeting13.cjs --full` 启动，测试轮后脚本未勾准备框，修复后 `--full --resume` 复用原双人配对。A1、A5 两队四个独立 Chromium 上下文，不改时钟，不改主样本记录，三段中途没有重启。每队 PostgreSQL 完成 1200/300/1200/300/1200 秒，四人 12 次各 15000 ms；结束页于北京时间 16:32:21–22 到达。初版脚本在结束页退出；续跑旧构建被新登录门禁拒绝，重新构建后 `--finish` 接回，补齐数字题输入再从草稿完成。两组每人 2/4/6 和 99 均提交，数据库 payment_phone_confirmed、experiment_completed 各两人，四张 confirmed 图；这是模拟确认，不发钱。分段证据 `output/meeting13-realtime.log`、`output/meeting13-resume2.log`、`output/finish3.log`、`output/finish4.log`。工作段主要观察提醒及超时，未模拟真人密集答题；空答、质量层拦截与未知如实保留。
5. A0 实际检查两任务无 AI 与截图，A1 弱、A5 强。另用 A2/A6 实际等待开放、填写、查看 A 和材料、交反馈；两份 B 提交都齐 review/pre_unlock/pre_view_a/first_materials/final，编号 1 从自己移到提及，自己显式 0，变更数 8；其余无终稿的变化量为空。补充组只验指定节点，退出或被终止不算完整队。A3/A4 强提醒检查 Escape/Enter 不关窗；A7/A8 补拍工作台。补充组不作为正式实验数据。
6. `--pressure --fresh-pressure` 单机独立压力库 60 个并发登录、30 队连续槽、5400 计划；登录完成 p95/max 19730/20517 ms。120 批写 p95/max 829/836 ms，60 唯一许可，480 唯一材料事件。首次连接池超时后增加准入串行与事务锁，重跑通过；正式招募前应再测峰值排队。`--faults` 隔离反例：许可过期、非成员、伪造种类、超批、后台、并发重复、序号缺口、过期 epoch、刷新、错段、负增量、激活锁及旧客户端。非六十真人，压力库构造时间窗口，不作用于真实计时库。见 `output/m13-pressure3.log`、`output/m13-fault3.log`。


## 管理员 ZIP 与分析边界

本地重新启动独立回环 Admin，执行 `node scripts/verify-meeting13.cjs --reuse --admin --readback --completed`。匿名访问 401，鉴权下载 200 且与服务端字节相同，校验 CRC、分析版号 8、全部 JSON 和 JSONL、12 CSV 唯一表头与列宽、清单行数和计划键。`output/playwright/meeting13/admin-readback-v8.zip` 是第一区组九队的时间截面，含未完成组，不是 18 名完成人。表 08 无 AI 内容记录符合阻断外呼的设置。第二个区组的 AI 补拍不混入此范围。

隔离库快照（补充组仍在运行，重导出动态表会变化），`output/readplus.log`：

```text
01_团队信息.csv 9
02_参与者信息.csv 18
03_工作段表现.csv 54
04_A任务表现.csv 35
05_B任务表现.csv 11
06_团队协作.csv 35
07_任务2作答.csv 3240
08_AI交互.csv 0
09_任务切换.csv 11
10_问卷回答.csv 310
11_数据质量.csv 376
12_任务2提醒与确认.csv 649
A1 both roles confirmed, 3x60 each, reminders shown/skipped/unknown [('24', '0', '0', '152', '1', '3'), ('24', '0', '0', '152', '0', '4')]
A5 both roles confirmed, 3x60 each, reminders shown/skipped/unknown [('3', '0', '0', '3', '0', '0'), ('3', '0', '0', '3', '0', '0')]
archive sha256: ab294af857866c233bf9c55fcfb7abb606fd52fc0ace192294610471066918be
```

A1 两人每人强提醒 24 显示、0 跳过、0 未知；滚动分别 152/1/3 和 152/0/4（显示/跳过/未知）。A5 两人每人强提醒 3/0/0、滚动 3/0/0。主组四人 720 计划逐条按段首 10 秒、随后间距 20 秒至 1190 秒核对。全卷 3240 条人员×计划唯一；每段双方 30 同题同位；逐人作答数、正确数与 03 对齐，未发放不按错答计。12 的个人×记录类型×记录号唯一，按人和计划回连 07 核对可见证据；计划=显示+跳过+未知。未知只表示缺可靠回执。B 表没终稿不填变化。核查时请先筛 run/状态/质量，再按人、段、计划聚合，12 事件不直接加总作干预效果。

## 待复核和上线前置条件

- 预览和测试轮有独立截图；正式素材使用本地文本夹具。未实测付费对话、外部服务、生产真实 PDF/Excel 的全部组合、真人 IME 竞态、所有网络断点与多端同时操作的穷举组合。故障注入的具体范围以前述断言为准。未人工逐一签收所有 PNG；视觉复核重点看窄屏与 125% 页面缩放顶栏（A8-A 右侧时间在 1280 样图被裁），不据此擅改旧三区或新增解释。3A 自动互斥无轻提示，3B 禁用无额外条，3C 汇总保留定稿。
- 测验从局内模板读，未查线上题号。新版到位后逐题核对半分/一分、批到与逐题、截图、确认、六栏、来源与计酬，校验答案、通过条件、重试与旧局。MC2-01 当前问到题方式，不能当打断操纵检验；MC2-02 问频率，不测切换确认。MC3-02 需核验记录/共同责任与主题动态拼题；段干扰和策略量表需结合负荷变化。冻结现版 99 问卷，等新版再对分支、草稿、模板版本、字典和原列兼容复测。
- 下一步 Gemini 只读复核。新版题、问卷、独立验收和后续单独上线授权齐备后再考虑空场、备份、恢复演练、题库及配置核对、迁移、重跑和正式放行。本报告不授权上线。

## 截图证据说明

A1/A5 为首区组正式闭环；A2、A6 的锁定与六栏终稿看 locked、final；A3/A4 的强提醒和弱卡看 strong、side-from-modal。A7/A8 的 A、B 双方补拍 formal 实测 1440×900、1280×720、1024×640、1280×720 CSS 125%，第 38 题 ticker 为真实时钟；静态图不证明点击。A5 的 extra-strong-side 在本段首题前主动打开，虽队列空，右侧任务 2 欢迎卡及相机已可见。A2 第二批在阅读后回根页，原因未定，未计为成功或重跑主组；不影响第一批 A2 的网格和第一批 A1/A5 的记录。第一批脚本中部分截图对应早于最后构建的页面，未对最终 bundle 再重跑整套 70 分钟。工作台复核优先用第二批 A7/A8 和 A5-extra。图名可能复用，日志与提交时间以隔离库和独立回读为准。截图清单后附。

## 变更文件（相对于仓库根目录）

- `01_rules/experiment_necessary.md`
- `02_specs/00_overview/APP_FLOW.md`
- `02_specs/00_overview/PRD.md`
- `02_specs/01_frontend/AI_PANEL_SPEC.md`
- `02_specs/01_frontend/A_B_WORKBENCH_UI.md`
- `02_specs/01_frontend/SIDETASK_PANEL_SPEC.md`
- `02_specs/02_backend/SIDETASK_REBUILD_SPEC.md`
- `02_specs/02_backend/VARIABLE_PERSISTENCE_SPEC.md`
- `02_specs/03_execution/1213研究逻辑与验收.md`
- `02_specs/03_execution/实验条件与区组随机方案.md`
- `02_specs/03_execution/段前指导语方案.md`
- `02_specs/03_execution/线上实验质量与行为监测方案.md`
- `02_specs/03_execution/问卷流程方案.md`
- `02_specs/04_pre_deploy/变量实现自检表.md`
- `02_specs/04_pre_deploy/变量记录与服务器导出方案.md`
- `02_specs/04_pre_deploy/数据库文件夹手册.md`
- `02_specs/04_pre_deploy/时间戳变量保存方案.md`
- `02_specs/05_server_deploy/部署运行手册.md`
- `02_specs/README.md`
- `03_tracking/lessons.md`
- `03_tracking/progress.md`
- `README.en.md`
- `README.md`
- `apps/server/README.md`
- `apps/server/prisma/migrations/20261231000100_meeting13/migration.sql`
- `apps/server/prisma/migrations/20261231000200_meeting13_scope/migration.sql`
- `apps/server/prisma/schema.prisma`
- `apps/server/src/admin/admin.controller.ts`
- `apps/server/src/admin/admin.service.ts`
- `apps/server/src/auth/auth.controller.ts`
- `apps/server/src/auth/auth.service.ts`
- `apps/server/src/experiment/block-paper.ts`
- `apps/server/src/experiment/experiment-condition-assignment.service.spec.ts`
- `apps/server/src/experiment/experiment-condition-assignment.service.ts`
- `apps/server/src/experiment/experiment-conditions.ts`
- `apps/server/src/experiment/experiment.controller.ts`
- `apps/server/src/experiment/experiment.service.ts`
- `apps/server/src/experiment/meeting13.spec.ts`
- `apps/server/src/experiment/meeting13.ts`
- `apps/server/src/experiment/normal48.ts`
- `apps/server/src/experiment/reading13.ts`
- `apps/server/src/experiment/side-schedule.ts`
- `apps/server/src/recording/export.service.ts`
- `apps/server/src/recording/research-tables.ts`
- `apps/web/README.md`
- `apps/web/src/app/admin/page.tsx`
- `apps/web/src/app/instruction/page.tsx`
- `apps/web/src/app/instruction/task-preview/page.tsx`
- `apps/web/src/app/login/page.tsx`
- `apps/web/src/app/pre-segment-instruction/page.tsx`
- `apps/web/src/app/workspace/a/page.tsx`
- `apps/web/src/app/workspace/b-feedback/page.tsx`
- `apps/web/src/app/workspace/b/page.tsx`
- `apps/web/src/components/a-task-editor.tsx`
- `apps/web/src/components/ai-chat-panel.tsx`
- `apps/web/src/components/b-task-editor.tsx`
- `apps/web/src/components/company-material-panel.tsx`
- `apps/web/src/components/material-tabs.tsx`
- `apps/web/src/components/normal48-grid.tsx`
- `apps/web/src/components/reminder-entry.tsx`
- `apps/web/src/components/sidetask-strip.tsx`
- `apps/web/src/content/meeting-13.ts`
- `apps/web/src/lib/normal48.ts`
- `apps/web/src/lib/session-runtime.ts`
- `apps/web/src/lib/side-recording.ts`
- `docs/plans/2026-12-31-meeting13-overhaul/codex-brief-01.md`
- `docs/plans/2026-12-31-meeting13-overhaul/codex-brief-02.md`
- `docs/plans/2026-12-31-meeting13-overhaul/codex-brief-03.md`
- `docs/plans/2026-12-31-meeting13-overhaul/codex-brief-04.md`
- `docs/plans/2026-12-31-meeting13-overhaul/paper-balance.md`
- `docs/plans/2026-12-31-meeting13-overhaul/plan-1.md`
- `docs/plans/2026-12-31-meeting13-overhaul/plan-2.md`
- `scripts/compare-meeting13-legacy.py`
- `scripts/setup-meeting13-history.cjs`
- `scripts/verify-meeting13-history.cjs`
- `scripts/verify-meeting13.cjs`
- `scripts/verify-research-export.cjs`
- `启动prompt.txt`
- `docs/plans/2026-12-31-meeting13-overhaul/implementation.md`

## 本地截图逐张索引

下列文件均相对于 `output/playwright/meeting13/`。尺寸直接读自 PNG；长图是页面全高。`formal` 为工作台，尾数为 CSS zoom，不代表系统缩放。A3/A4 早批实际 1440×900，文件名不能作为小屏证据；使用 A7/A8 补拍判尺寸。`current` 为轮询记录。每一行是复核入口，不代表每张都经过人工签字。

| 相对路径 | 实际像素 | 复核点 |
|---|---:|---|
| `A0-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A0-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A0-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A0-A-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A0-A-instruction-task-preview-1024.png` | 1024×3189 | 48 任务表只读预览，核角色与叙事 |
| `A0-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A0-A-instruction-task-preview-1440.png` | 1440×3141 | 48 任务表只读预览，核角色与叙事 |
| `A0-A-no-ai-task2.png` | 1440×900 | 无 AI 任务 2 |
| `A0-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A0-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A0-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A0-A-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A0-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A0-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A0-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A0-B-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A0-B-instruction-task-preview-1024.png` | 1024×4018 | 48 任务表只读预览，核角色与叙事 |
| `A0-B-instruction-task-preview-1280.png` | 1280×3146 | 48 任务表只读预览，核角色与叙事 |
| `A0-B-instruction-task-preview-1440.png` | 1440×3922 | 48 任务表只读预览，核角色与叙事 |
| `A0-B-no-ai-task2.png` | 1440×900 | 无 AI 任务 2 |
| `A0-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A0-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A0-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A0-B-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A1-A-confirmed.png` | 1440×900 | 确认后完成页 |
| `A1-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A1-A-end.png` | 1440×900 | 结束页或确认前 |
| `A1-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A1-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A1-A-instruction-1440.png` | 1440×3161 | 42 开篇与确认入口 |
| `A1-A-instruction-task-preview-1024.png` | 1024×3189 | 48 任务表只读预览，核角色与叙事 |
| `A1-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A1-A-instruction-task-preview-1440.png` | 1440×3141 | 48 任务表只读预览，核角色与叙事 |
| `A1-A-modal-1.png` | 1440×900 | 强提醒居中与双按钮 |
| `A1-A-modal-2.png` | 1440×900 | 强提醒居中与双按钮 |
| `A1-A-modal-3.png` | 1440×900 | 强提醒居中与双按钮 |
| `A1-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A1-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A1-A-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A1-A-reading-3.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A1-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A1-A-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A1-A-work-2.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A1-A-work-3.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A1-B-confirmed.png` | 1440×900 | 确认后完成页 |
| `A1-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A1-B-end.png` | 1440×900 | 结束页或确认前 |
| `A1-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A1-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A1-B-instruction-1440.png` | 1440×3189 | 42 开篇与确认入口 |
| `A1-B-instruction-task-preview-1024.png` | 1024×4018 | 48 任务表只读预览，核角色与叙事 |
| `A1-B-instruction-task-preview-1280.png` | 1280×3110 | 48 任务表只读预览，核角色与叙事 |
| `A1-B-instruction-task-preview-1440.png` | 1440×3922 | 48 任务表只读预览，核角色与叙事 |
| `A1-B-modal-1.png` | 1440×900 | 强提醒居中与双按钮 |
| `A1-B-modal-2.png` | 1440×900 | 强提醒居中与双按钮 |
| `A1-B-modal-3.png` | 1440×900 | 强提醒居中与双按钮 |
| `A1-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A1-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A1-B-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A1-B-reading-3.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A1-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A1-B-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A1-B-work-2.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A1-B-work-3.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A2-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A2-A-extra-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A2-A-extra-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A2-A-extra-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A2-A-extra-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A2-A-extra-instruction-task-preview-1024.png` | 1024×3189 | 48 任务表只读预览，核角色与叙事 |
| `A2-A-extra-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A2-A-extra-instruction-task-preview-1440.png` | 1440×3141 | 48 任务表只读预览，核角色与叙事 |
| `A2-A-extra-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A2-A-extra-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A2-A-extra-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A2-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A2-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A2-A-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A2-A-instruction-task-preview-1024.png` | 1024×3189 | 48 任务表只读预览，核角色与叙事 |
| `A2-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A2-A-instruction-task-preview-1440.png` | 1440×3141 | 48 任务表只读预览，核角色与叙事 |
| `A2-A-modal-1.png` | 1440×900 | 强提醒居中与双按钮 |
| `A2-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A2-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A2-A-saved-A.png` | 1440×900 | A 任务草稿 |
| `A2-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A2-A-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A2-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A2-B-extra-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A2-B-extra-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A2-B-extra-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A2-B-extra-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A2-B-extra-instruction-task-preview-1024.png` | 1024×4018 | 48 任务表只读预览，核角色与叙事 |
| `A2-B-extra-instruction-task-preview-1280.png` | 1280×3146 | 48 任务表只读预览，核角色与叙事 |
| `A2-B-extra-instruction-task-preview-1440.png` | 1440×3922 | 48 任务表只读预览，核角色与叙事 |
| `A2-B-extra-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A2-B-extra-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A2-B-extra-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A2-B-feedback.png` | 1440×900 | 反馈阶段 |
| `A2-B-final-grid.png` | 1440×900 | 正式提交前六栏、显式零和互斥 |
| `A2-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A2-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A2-B-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A2-B-instruction-task-preview-1024.png` | 1024×4018 | 48 任务表只读预览，核角色与叙事 |
| `A2-B-instruction-task-preview-1280.png` | 1280×3146 | 48 任务表只读预览，核角色与叙事 |
| `A2-B-instruction-task-preview-1440.png` | 1440×3922 | 48 任务表只读预览，核角色与叙事 |
| `A2-B-locked-grid.png` | 1440×900 | 开放前置灰，不加提示条 |
| `A2-B-modal-1.png` | 1440×900 | 强提醒居中与双按钮 |
| `A2-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A2-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A2-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A2-B-view-materials.png` | 1440×900 | 首次查阅材料 |
| `A2-B-view-result.png` | 1440×900 | 查看 A 的结果后 |
| `A2-B-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A3-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A3-A-formal-1024-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-A-formal-1280-1.25.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-A-formal-1280-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-A-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A3-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A3-A-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A3-A-instruction-task-preview-1024.png` | 1024×2591 | 48 任务表只读预览，核角色与叙事 |
| `A3-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A3-A-instruction-task-preview-1440.png` | 1440×2471 | 48 任务表只读预览，核角色与叙事 |
| `A3-A-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A3-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A3-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A3-A-side-weak.png` | 1440×900 | 任务 2 弱提示卡或无 AI 版 |
| `A3-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A3-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A3-B-formal-1024-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-B-formal-1280-1.25.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-B-formal-1280-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-B-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A3-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A3-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A3-B-instruction-1440.png` | 1440×4129 | 42 开篇与确认入口 |
| `A3-B-instruction-task-preview-1024.png` | 1024×4018 | 48 任务表只读预览，核角色与叙事 |
| `A3-B-instruction-task-preview-1280.png` | 1280×3110 | 48 任务表只读预览，核角色与叙事 |
| `A3-B-instruction-task-preview-1440.png` | 1440×3922 | 48 任务表只读预览，核角色与叙事 |
| `A3-B-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A3-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A3-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A3-B-side-from-modal.png` | 1440×900 | 强提醒进入任务 2 后 |
| `A3-B-strong.png` | 1440×900 | Esc 和 Enter 前强弹窗 |
| `A3-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A3-B-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A4-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A4-A-formal-1024-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-A-formal-1280-1.25.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-A-formal-1280-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-A-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-A-instruction-1024.png` | 1024×3161 | 42 开篇与确认入口 |
| `A4-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A4-A-instruction-1440.png` | 1440×3981 | 42 开篇与确认入口 |
| `A4-A-instruction-task-preview-1024.png` | 1024×3237 | 48 任务表只读预览，核角色与叙事 |
| `A4-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A4-A-instruction-task-preview-1440.png` | 1440×3189 | 48 任务表只读预览，核角色与叙事 |
| `A4-A-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A4-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A4-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A4-A-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A4-A-side-from-modal.png` | 1440×900 | 强提醒进入任务 2 后 |
| `A4-A-side-weak.png` | 1440×900 | 任务 2 弱提示卡或无 AI 版 |
| `A4-A-strong.png` | 1440×900 | Esc 和 Enter 前强弹窗 |
| `A4-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A4-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A4-B-formal-1024-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-B-formal-1280-1.25.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-B-formal-1280-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-B-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A4-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A4-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A4-B-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A4-B-instruction-task-preview-1024.png` | 1024×4042 | 48 任务表只读预览，核角色与叙事 |
| `A4-B-instruction-task-preview-1280.png` | 1280×3146 | 48 任务表只读预览，核角色与叙事 |
| `A4-B-instruction-task-preview-1440.png` | 1440×3946 | 48 任务表只读预览，核角色与叙事 |
| `A4-B-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A4-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A4-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A4-B-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A4-B-side-from-modal.png` | 1440×900 | 强提醒进入任务 2 后 |
| `A4-B-strong.png` | 1440×900 | Esc 和 Enter 前强弹窗 |
| `A4-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A5-A-confirm-1.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-A-confirm-2.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-A-confirm-3.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-A-confirmed.png` | 1440×900 | 确认后完成页 |
| `A5-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A5-A-end.png` | 1440×900 | 结束页或确认前 |
| `A5-A-extra-confirm-1.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-A-extra-confirm.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-A-extra-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A5-A-extra-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A5-A-extra-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A5-A-extra-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A5-A-extra-instruction-task-preview-1024.png` | 1024×3237 | 48 任务表只读预览，核角色与叙事 |
| `A5-A-extra-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A5-A-extra-instruction-task-preview-1440.png` | 1440×3189 | 48 任务表只读预览，核角色与叙事 |
| `A5-A-extra-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A5-A-extra-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-A-extra-strong-ai.png` | 1440×900 | 强 AI 正式工作台卡片与材料截图入口 |
| `A5-A-extra-strong-side.png` | 1440×900 | 任务 2 强 AI 欢迎与截图 |
| `A5-A-extra-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A5-A-extra-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A5-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A5-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A5-A-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A5-A-instruction-task-preview-1024.png` | 1024×3237 | 48 任务表只读预览，核角色与叙事 |
| `A5-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A5-A-instruction-task-preview-1440.png` | 1440×3153 | 48 任务表只读预览，核角色与叙事 |
| `A5-A-modal-1.png` | 1440×900 | 强提醒居中与双按钮 |
| `A5-A-modal-2.png` | 1440×900 | 强提醒居中与双按钮 |
| `A5-A-modal-3.png` | 1440×900 | 强提醒居中与双按钮 |
| `A5-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A5-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-A-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-A-reading-3.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A5-A-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A5-A-work-2.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A5-A-work-3.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A5-B-confirm-1.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-B-confirm-2.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-B-confirm-3.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-B-confirmed.png` | 1440×900 | 确认后完成页 |
| `A5-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A5-B-end.png` | 1440×900 | 结束页或确认前 |
| `A5-B-extra-confirm-1.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-B-extra-confirm.png` | 1440×900 | 保护组确认状态（含质量层检查） |
| `A5-B-extra-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A5-B-extra-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A5-B-extra-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A5-B-extra-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A5-B-extra-instruction-task-preview-1024.png` | 1024×4042 | 48 任务表只读预览，核角色与叙事 |
| `A5-B-extra-instruction-task-preview-1280.png` | 1280×3146 | 48 任务表只读预览，核角色与叙事 |
| `A5-B-extra-instruction-task-preview-1440.png` | 1440×3946 | 48 任务表只读预览，核角色与叙事 |
| `A5-B-extra-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A5-B-extra-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-B-extra-strong-ai.png` | 1440×900 | 强 AI 正式工作台卡片与材料截图入口 |
| `A5-B-extra-strong-side.png` | 1440×900 | 任务 2 强 AI 欢迎与截图 |
| `A5-B-extra-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A5-B-extra-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A5-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A5-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A5-B-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A5-B-instruction-task-preview-1024.png` | 1024×4042 | 48 任务表只读预览，核角色与叙事 |
| `A5-B-instruction-task-preview-1280.png` | 1280×3110 | 48 任务表只读预览，核角色与叙事 |
| `A5-B-instruction-task-preview-1440.png` | 1440×3946 | 48 任务表只读预览，核角色与叙事 |
| `A5-B-modal-1.png` | 1440×900 | 强提醒居中与双按钮 |
| `A5-B-modal-2.png` | 1440×900 | 强提醒居中与双按钮 |
| `A5-B-modal-3.png` | 1440×900 | 强提醒居中与双按钮 |
| `A5-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A5-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-B-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-B-reading-3.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A5-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A5-B-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A5-B-work-2.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A5-B-work-3.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A6-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A6-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A6-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A6-A-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A6-A-instruction-task-preview-1024.png` | 1024×3189 | 48 任务表只读预览，核角色与叙事 |
| `A6-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A6-A-instruction-task-preview-1440.png` | 1440×3141 | 48 任务表只读预览，核角色与叙事 |
| `A6-A-modal-2.png` | 1440×900 | 强提醒居中与双按钮 |
| `A6-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A6-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A6-A-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A6-A-saved-A.png` | 1440×900 | A 任务草稿 |
| `A6-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A6-A-work-2.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A6-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A6-B-feedback.png` | 1440×900 | 反馈阶段 |
| `A6-B-final-grid.png` | 1440×900 | 正式提交前六栏、显式零和互斥 |
| `A6-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A6-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A6-B-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A6-B-instruction-task-preview-1024.png` | 1024×4018 | 48 任务表只读预览，核角色与叙事 |
| `A6-B-instruction-task-preview-1280.png` | 1280×3146 | 48 任务表只读预览，核角色与叙事 |
| `A6-B-instruction-task-preview-1440.png` | 1440×3922 | 48 任务表只读预览，核角色与叙事 |
| `A6-B-locked-grid.png` | 1440×900 | 开放前置灰，不加提示条 |
| `A6-B-modal-2.png` | 1440×900 | 强提醒居中与双按钮 |
| `A6-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A6-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A6-B-reading-2.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A6-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A6-B-view-materials.png` | 1440×900 | 首次查阅材料 |
| `A6-B-view-result.png` | 1440×900 | 查看 A 的结果后 |
| `A6-B-work-2.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A7-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A7-A-formal-1024-1.png` | 1024×640 | 实际视口、区域边界和缩放 |
| `A7-A-formal-1280-1.25.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A7-A-formal-1280-1.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A7-A-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A7-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A7-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A7-A-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A7-A-instruction-task-preview-1024.png` | 1024×3189 | 48 任务表只读预览，核角色与叙事 |
| `A7-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A7-A-instruction-task-preview-1440.png` | 1440×3141 | 48 任务表只读预览，核角色与叙事 |
| `A7-A-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A7-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A7-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A7-A-side-from-modal.png` | 1440×900 | 强提醒进入任务 2 后 |
| `A7-A-side-weak.png` | 1440×900 | 任务 2 弱提示卡或无 AI 版 |
| `A7-A-strong.png` | 1440×900 | Esc 和 Enter 前强弹窗 |
| `A7-A-ticker.png` | 1440×900 | 任务 2 滚动提醒与入口 |
| `A7-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A7-A-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A7-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A7-B-formal-1024-1.png` | 1024×640 | 实际视口、区域边界和缩放 |
| `A7-B-formal-1280-1.25.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A7-B-formal-1280-1.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A7-B-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A7-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A7-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A7-B-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A7-B-instruction-task-preview-1024.png` | 1024×4018 | 48 任务表只读预览，核角色与叙事 |
| `A7-B-instruction-task-preview-1280.png` | 1280×3110 | 48 任务表只读预览，核角色与叙事 |
| `A7-B-instruction-task-preview-1440.png` | 1440×3922 | 48 任务表只读预览，核角色与叙事 |
| `A7-B-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A7-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A7-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A7-B-side-from-modal.png` | 1440×900 | 强提醒进入任务 2 后 |
| `A7-B-strong.png` | 1440×900 | Esc 和 Enter 前强弹窗 |
| `A7-B-ticker.png` | 1440×900 | 任务 2 滚动提醒与入口 |
| `A7-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A7-B-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A8-A-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A8-A-formal-1024-1.png` | 1024×640 | 实际视口、区域边界和缩放 |
| `A8-A-formal-1280-1.25.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A8-A-formal-1280-1.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A8-A-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A8-A-instruction-1024.png` | 1024×3197 | 42 开篇与确认入口 |
| `A8-A-instruction-1280.png` | 1280×3981 | 42 开篇与确认入口 |
| `A8-A-instruction-1440.png` | 1440×3197 | 42 开篇与确认入口 |
| `A8-A-instruction-task-preview-1024.png` | 1024×3237 | 48 任务表只读预览，核角色与叙事 |
| `A8-A-instruction-task-preview-1280.png` | 1280×2471 | 48 任务表只读预览，核角色与叙事 |
| `A8-A-instruction-task-preview-1440.png` | 1440×3189 | 48 任务表只读预览，核角色与叙事 |
| `A8-A-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A8-A-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A8-A-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A8-A-side-from-modal.png` | 1440×900 | 强提醒进入任务 2 后 |
| `A8-A-strong.png` | 1440×900 | Esc 和 Enter 前强弹窗 |
| `A8-A-ticker.png` | 1440×900 | 任务 2 滚动提醒与入口 |
| `A8-A-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A8-A-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
| `A8-B-current.png` | 1440×900 | 运行中定时快照，可能被覆盖，仅定位 |
| `A8-B-formal-1024-1.png` | 1024×640 | 实际视口、区域边界和缩放 |
| `A8-B-formal-1280-1.25.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A8-B-formal-1280-1.png` | 1280×720 | 实际视口、区域边界和缩放 |
| `A8-B-formal-1440-1.png` | 1440×900 | 实际视口、区域边界和缩放 |
| `A8-B-instruction-1024.png` | 1024×3225 | 42 开篇与确认入口 |
| `A8-B-instruction-1280.png` | 1280×4129 | 42 开篇与确认入口 |
| `A8-B-instruction-1440.png` | 1440×3225 | 42 开篇与确认入口 |
| `A8-B-instruction-task-preview-1024.png` | 1024×4042 | 48 任务表只读预览，核角色与叙事 |
| `A8-B-instruction-task-preview-1280.png` | 1280×3110 | 48 任务表只读预览，核角色与叙事 |
| `A8-B-instruction-task-preview-1440.png` | 1440×3946 | 48 任务表只读预览，核角色与叙事 |
| `A8-B-near-confirm.png` | 1440×900 | 固定入口就近确认位置 |
| `A8-B-practice.png` | 1440×900 | P37 测试轮：不应显示正式截图入口 |
| `A8-B-reading-1.png` | 1440×900 | 段前 V3；不显示条件或标题 |
| `A8-B-side-from-modal.png` | 1440×900 | 强提醒进入任务 2 后 |
| `A8-B-strong.png` | 1440×900 | Esc 和 Enter 前强弹窗 |
| `A8-B-ticker.png` | 1440×900 | 任务 2 滚动提醒与入口 |
| `A8-B-tutorial.png` | 1440×900 | 测试轮引导与三区布局 |
| `A8-B-work-1.png` | 1440×900 | 正式三区、任务 2 灰边入口与 AI 权限 |
