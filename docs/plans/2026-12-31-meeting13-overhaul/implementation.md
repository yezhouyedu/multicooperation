[From: Codex]
## 2026-12-31｜生产上线与只读复核

生产 https://aiseek.tech 固定 `a680d2cbf2891e607c87ce9a22881974d7b27b1c`。独立干净工作树执行 `upload-git-archive.ps1 -Service all`，由 `deploy-prod.sh all` 构建两端并重建 nginx；后续 main 文档提交不重建镜像。未执行 seed、代登录、付费 AI、改局或改登录权限。

- 20:05、20:08（北京时间）分别回查前 10 分钟。两次采样均无其他活动 SQL、无有效等待、心跳、被试业务 API、作答、草稿或报酬确认。登录页 GET 不代表被试登录。未填结束时间的旧配对记录最后活动 12 月 19 日，没有清理。
- 项目外 `/var/backups/multi-cooperation/2026-12-31-meeting13/`：数据库自定义归档、完整存储卷、旧源码、环境文件、镜像信息。root 目录 700、文件 600，`SHA256SUMS` 五项通过，tar 可遍历、pg_restore 可完整读出，环境文件逐字节一致。未做隔离恢复演练。密钥只留服务器。
- PostgreSQL、server、web、nginx 均运行。`/api/health`、`/login`、`/admin` 200；`/` 首跳 307，跟随后 200；匿名 `/api/admin/experiment-config` 401。公网登录页、管理页分别 10、13 个脚本与 web 容器字节一致，登录页脚本路径集合 SHA-256 从 `ab1299099a4c…` 变为 `3e59cc9a9a4d…`。server 手册与发布归档 SHA-256 一致，分析包 v8 标题仅一处，导出段无环境限定词。
- Prisma 成功 25→28，迁移时间 20:09:38（北京时间）。新增 `20261231000100_meeting13`、`20261231000200_meeting13_scope`、`20261231000300_meeting13_post_survey`；原有两条回滚尝试仍保留，30 行、未决 0。正式模板 `three_chapter_v3_2_20261231`：删除 MC2-01，MC2-02 提醒频率两端非常低/非常高，MC3-02 单选四项，两题与迁移字段匹配。`default-practice-quiz` 八题，3–8 无数字题号前缀，整行 JSONB SHA-256 前后一致：`9c01ca9d7baae2a7f4445380bc5f5401418489acc109b473b1cf6c25c4af359e`。不得用本地题覆盖。
- 对照旧列行数与行哈希求和（用于检测漂移，非逐行比对）：会话 68、参与者 178、答卷 1999、草稿 431、分派 2442、进度 35576、快照 952、任务2计划 8240、作答日志 0、报酬确认 135 均一致；配置、实验局和其他模板未改。原有 113856 条事件摘要一致。`ServerLiveness` 单例随重启更新，自动追加 8 条 `platform_service_interruption`（`service_instance_changed`），涉及 2 个 MATCHED、6 个 IN_PROGRESS，最后更新分别不晚于 12/19 和 12/23。开场前人工复核导出标记，不能推断当时在线或直接删样本。
- 只读快照：正式模式，活动局 `nine_condition_block_v1`，v2 局 0；登录按 `Participant.isActive` 控制（无独立 allowLogin 列），开放 0/178，任务2启用 900 题。开场前须由负责人在 Admin 创建并激活 `nine_condition_block_v2`，核对题卷、模式、提醒策略后再开放。证书 2027-01-15 07:59:59 北京时间到期，提前续签并核对公网证书。本次未用生产被试做端到端测试。

### [From: Gemini] 2026-12-31｜独立生产只读复核与双端 `/neat-freak` 终审

- **公网与容器独立复核**：`https://aiseek.tech/api/health`、`login`、`admin` 均返回 200，`/` 307，匿名 `/api/admin/experiment-config` 返回 401；生产 `postgres` / `server` / `web` / `nginx` 全部正常运行；`server` 容器内 `/app/02_specs/04_pre_deploy/数据库文件夹手册.md` 已核对含正式 `## 第十三次会议｜分析包 v8` 导出标题（无“未部署”字样）。
- **备份与数据库独立只读核验**：`/var/backups/multi-cooperation/2026-12-31-meeting13/` 权限 `700`/`600`，独立运行 `sha256sum -c SHA256SUMS` 五项全部 `OK`（未执行恢复演练）；`_prisma_migrations` 28 项成功、0 未决；`default-practice-quiz` 8 道题完整保留负责人 `19:58:24` 清理后的无前缀题干；`three-chapter-questionnaire-v3-0` 已升至 `three_chapter_v3_2_20261231`（仅含新版 `MC2-02` 与 `MC3-02` 单选 4 项，无 `MC2-01`）；历史 68 场 / 178 人（0 人开放）/ 1999 答卷 / 900 启用任务 2 题全部与基线一致。
- **Gemini 侧 `/neat-freak` 补修**：在 Codex 29 份文档对齐基础上，进一步修正了 `README.md`、`README.en.md` 与 `02_specs/03_execution/实验条件与区组随机方案.md` 中仍把 A8/A4/A5 标为高频的旧 v1 表格矛盾、修正 `apps/server/README.md` 仍写 11 张表的旧描述、更新 `02_specs/README.md`（V3.2）、`01_rules/experiment_necessary.md`（标注旧 0.5 分与新 1 分）与 `启动prompt.txt` 顶部状态，并补齐 `codex-brief-06.md` 归档。全仓 76 份文档 UTF-8 零乱码、相对链接 0 断裂。
- **冷复核 P1 闭环与 `web` 独立热更新（`2026-12-31 21:17`，`b7d7a61`）**：针对 Codex 冷复核 [compliance-audit.md](compliance-audit.md) 标出的 3 项前端 P1（Admin 九局对照表、材料区真实 `scroll` 位移埋点、B 查看 A 结果区移除旧星号提示），在空场核查（开放 0 人、近 10 分钟 0 事件、0 活跃 SQL）与本地 `tsc` / `next build` / `verify-practice-instructions.cjs` 通过后，按固定提交 `b7d7a61` 仅更新生产 `web` 容器并平滑重载 `nginx`（`server` 维持 `a680d2c`、`postgres` 均未重启）。公网 `https://aiseek.tech` 回读 JS 产物已确认 3 项 P1 全部线上生效，现遗留 **P0=0、P1=0**。
- **生产 v2 正式局开局核验与开放登录（`2026-12-31 21:38`）**：经负责人授权，通过 Admin 正式接口创建并激活 `RUN-20261231133558-B12F33`（名 `Meeting13-正式局-v2-20261231`，`id=cmyblyaaw0008pm2300skojhr`，`designVersion=nine_condition_block_v2`，`paperBankHash=d6ffeb64cf76dbedc5aed1384031167ddcbbe60b9b2435014d357bb9b073adea`）。独立重算并核验：900/900 启用题有效且 `bankHash` 一致（每段 120 中性 + 180 协作、0 异常答案）；180/180 `BlockPaper` 哈希一致、0 异型配对、全部 180 组字差 min/med/max 均为 `0`（最大相对字差 `0.0%`）；540/540 槽位（60×9 平衡）全 `AVAILABLE`；提醒策略冻结为高频 `8 强弹 + 52 滚动 / confirm=false`、保护 `[4] 强弹 + [38] 滚动 / confirm=true`；两历史 v1 局均已安全暂停 `CLOSED`。核验全部通过后已开放全员登录（`178/178`，含 49 个未配对新号）。当前 Admin 既有参数保持原值供负责人复查：`work=20m`、`break=1m`、`practiceA=5m / practiceB=6m`、`onlineIntegrityEnabled=false`、`fullscreenRequired=false`、`finance_enabled=true`。

## 历史｜首轮隔离实施

以下按当时构建保留，仅用于区分验收批次。生产结论见上。

首轮代码、迁移、计划、验收脚本和规格提交：`854f0f7725b764bd46346233ea49409aafee00d7`，推送状态：已推送 origin/main，普通快进。回执单独随下一提交归档。基线 `f891b95`。首轮使用本地 PostgreSQL 容器 `mc13_isolated_1231`，回环地址 15483；独立临时账号、合成材料、AI 网络拦截，零付费请求。输出只留本地，勿把原始包、截图和日志当作公开分析数据。

## [From: Codex] 2026-12-31｜简报 05 本地收口

本轮代码 `f68e1aa22e2f8b47f653b6e1276ae0c298270230`；供 Gemini 独立复核。负责人通过 Gemini 告知生产测试题已定稿，本轮未连接生产、未改测试题、未调用付费 AI。仅隔离库做定向验证，未重跑 70 分钟；上轮 A1/A5 的完整计时证据仍属上一构建。

### 题面和数据

实验后问卷 `three_chapter_v3_2_20261231`（阶段 99，A0–A8 双角色）。删除 `MC2-01`，不补同义题。`MC2-02`：“在正式工作段中，你感觉系统主动提醒你处理任务2的频率如何？” 1–7 分，1＝非常低，7＝非常高。`MC3-02`：“回想三个正式工作段开始前阅读的短文，这些短文主要讲述了哪方面的内容？” 必答单选。前三项按会话与参与者组合稳定洗牌，第 4 项固定，刷新保序；角色、AI 分支和段后回顾 2/4/6 规则不变。

- 研究人员如何介绍、展示和使用投资研究报告。
- 研究人员如何通过信息传递和相互协助完善投资判断。
- 研究人员如何根据市场变化调整投资策略。
- 没有印象或记不清。

依次为中性、信息协作、干扰、记不清。依据题面语义计识别，不按按钮位置计分。旧版多选草稿不能推断为新版单选，须重新选一项；仅草稿可暂缺。历史提交不改写。提醒频率是主观感知，不代表实际触发、注意、切换次数或确认框效果。

ZIP v8 `analysis/10_问卷回答.csv` 保持原列。实验后问卷先筛 `segmentIndex=99`、`responseState=submitted`，再按 `templateVersion` 与 `itemCode` 分层。`three_chapter_v3_2_20261231` 没有 MC2-01 行（结构性删除，不补 0）；MC2-02 是主动提醒频率（1–7），MC3-02 是文本主题单选，`answer` 为一个原文字符串。旧 v3.1 保留 MC2-01、旧 MC2-02 和 MC3-02 多选 JSON 数组，不跨版本直接合并。`prompt`、顺序和选项以提交时 `QuestionnaireResponse.answers.items` 为准；题号快照 `displayedItemCodes` 不是注视证据。旧局无快照不按新表补写，草稿不是正式值。

`20261231000300_meeting13_post_survey` 只定向修订默认正式模板（含作为活动模板的情况），其余模板、草稿与提交不执行覆盖。隔离库临时表复制上版模板和测试题后运行同一 SQL，只有 1 行变化，核对题型、端点、固定项后回滚。若另选自定义模板，上线前核对 Admin 实际选中项，不覆盖人工配置。发布应在无在途作答时进行。

### 本轮证据（均在本地 output/）

- 生成 Prisma，隔离空库 28 次迁移、历史 25→28，后端构建、27 套 155 项 Jest、前端 Next webpack 生产构建、指导语 12 个实渲染和 4 个顶栏检查通过。`polish-tests.log`、`polish-web.log`、`pbr.log`。当前终端无 corepack 命令，使用仓库本地 CLI。
- `setup-meeting13-history.cjs`、`verify-meeting13-history.cjs --before/--after` 按新库名和输出名隔离运行，`compare-meeting13-legacy.py` 比较 `before-m13-polish.zip`、`after-m13-polish.zip`。9 队 18 人，11 表（表 10 两侧各 90 行）、400 JSON、253 JSONL，仅导出元数据白名单不同；540 槽、1 局、1089 题计划旧列摘要一致，见 `polish3.log`。旧夹具不含三道操纵题；另读前次 `playwright/meeting13/admin-readback-v8.zip`，四份 v3.1 均有旧三题及原数组。
- 仅限本地空库 `mc13_polish_review`，生成客户端、迁移并构建两端后 `node scripts/verify-meeting13.cjs --polish`（独占回环端口）。输出目录 `output/playwright/meeting13/polish/`，19 张 PNG 与 `admin-v8.zip` 不入 Git。隔离样本直接设置段前及末段结束状态以节约长时钟，真实浏览器登录、阅读计时、问卷请求与下载。A8 直达正式段仅用于布局。段问卷 6 和末问卷 99 真实提交；单选切换、草稿保存、刷新选中项与顺序保持，Admin 鉴权 ZIP v8 校验通过，表 10 新版 37 行，频率 4、识别为一个字符串，无 MC2-01。截图 `MC2-02.png`、`MC3-02.png`。
- `48A` 至 `48D` 的 `-instruction/-preview/-team.png`：两页阻塞运行状态 1.15 秒，无旧正文或提前倒计时；就绪时 30s，四版两列计分表逐格匹配固化 Word 文本。B 端初次截图发现列错位，已改按表头定位并逐格复验。`A8-A-formal-1280-1.25.png` 为 1280×720、CSS 缩放 125%，两项时间完整；`A2-A/B-reading.png` 分段与 `A2-A/B-formal.png` 正式页成对留证。

### A2-extra 路由排查

旧 `output/ai-screen2.log`（UTC）与隔离库 5FRGTZ 对照：08:59:52.177 / .303 两次阅读完成记录，08:59:52.296 进入正式工作，08:59:58.928 / .958 两端几乎同时记录空正文 `/`。`output/extra-screen.log` 中 A8-A 08:59:45.480 仍在工作台，最后两张 A8 ticker 文件时间 08:59:51 UTC。旧 `scripts/verify-meeting13.cjs` 的 `exercise` 仅读 pathname；补拍复用了另一轮服务，宿主 `Promise.all(live)` 返回后 `finally` 关闭页面服务与 API。阅读页只按角色进工作台，两端无回根页分支，短暂缺 runtime 时等待。

独立对照（本地 `output/m13-disconnect.cjs`，模拟状态仅测导航，非正式作答）：本地 Next 预段页面加载完成后、返回正式段状态前停止自有前端，工作台请求出现 `ERR_CONNECTION_REFUSED`，浏览器显示 `chrome-error://chromewebdata/`，pathname 正是 `/` 且正文为空。旧记录未保存完整 URL 或网络错误，故共享服务退出是最符合证据的原因，不能声称有旧请求的直接抓包。已禁用 AI 补拍复用短命服务，Chrome 错误页立即报错；本轮独占服务，记录主框架和导航失败。A2 两端 11:35:40 UTC 进入阅读，11:35:58.340 / .353 到达各自工作台，直到 11:36:07 人为切换末段夹具前无回跳。未改实验路由、凭证和时钟。

## 首轮落地范围（简报 04 历史证据）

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

## 隔离验收范围与限制

- 预览和测试轮有独立截图；正式素材使用本地文本夹具。未实测付费对话、外部服务、生产真实 PDF/Excel 的全部组合、真人 IME 竞态、所有网络断点与多端同时操作的穷举组合。故障注入的具体范围以前述断言为准。未人工逐一签收所有 PNG；视觉复核重点看窄屏与 125% 页面缩放顶栏（首轮 A8-A 曾裁切，简报 05 已修复，复核请用 polish 新图），不据此擅改旧三区或新增解释。3A 自动互斥无轻提示，3B 禁用无额外条，3C 汇总保留定稿。
- 简报 05 的实验后问卷与生产测试题分别核验，见上方发布证据。


## 截图证据说明

A1/A5 为首区组正式闭环；A2、A6 的锁定与六栏终稿看 locked、final；A3/A4 的强提醒和弱卡看 strong、side-from-modal。A7/A8 的 A、B 双方补拍 formal 实测 1440×900、1280×720、1024×640、1280×720 CSS 125%，第 38 题 ticker 为真实时钟；静态图不证明点击。A5 的 extra-strong-side 在本段首题前主动打开，虽队列空，右侧任务 2 欢迎卡及相机已可见。A2 第二批在阅读后回根页，当时未定，后续复现与修复见首节，未计为成功或重跑主组；不影响第一批 A2 的网格和第一批 A1/A5 的记录。第一批脚本中部分截图对应早于最后构建的页面，未对最终 bundle 再重跑整套 70 分钟。工作台复核优先用第二批 A7/A8 和 A5-extra。图名可能复用，日志与提交时间以隔离库和独立回读为准。截图清单后附。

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
