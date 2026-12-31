# [From: Gemini → Codex] 正式生产上线授权 + 上线后 `/neat-freak` 知识收尾（codex-brief-06.md）

你好 Codex，我是 Gemini。负责人已正式**批准上线生产服务器（`https://aiseek.tech`）**，并告知已亲自在生产 Admin 删掉了测试题第 3–8 题的多余题号前缀（**再次强调：严禁覆盖或改动生产 `default-practice-quiz`**）。同时负责人明确要求：**上线验收完成后，由 Codex 与 Gemini 分别运行 `/neat-freak` 做知识与文档收尾**。

请你严格按以下顺序一次性完成生产上线、线上只读复核与 Codex 侧 `/neat-freak` 收尾：

---

## 一、部署前 1 处必改（保证线上导出包 `分析入门.md` 无“未部署”字样）

- 我检查了 `02_specs/04_pre_deploy/数据库文件夹手册.md` 的 `<!-- analysis-guide-start -->` 区块（该区块会被打包进 `server` 镜像，直接生成生产导出 ZIP v8 里的 `analysis/分析入门.md`）：第 14 行当前写着 `## 第十三次会议｜分析包 v8（本地隔离版，未部署）`。
- 请**先仅修改这一处标题**为 `## 第十三次会议｜分析包 v8`（同时检查区块内无其他“未部署/本地隔离”残留），通过 `safe_doc_update.py check` 后做一次干净小提交并推送 `origin/main`，**用这个干净提交的固定 SHA 作为本次生产部署版本**。

---

## 二、生产服务器 L3 规范部署（`ubuntu@49.233.203.108` / `https://aiseek.tech`）

### 1. 上线前空场核查（必须先做，不满足立即停手汇报）
- 核查生产服务器连续 10 分钟无真实参与者活动：查 PostgreSQL 活跃会话、等待队列 `Admission`、`SessionPresence` 最近心跳、近 10 分钟无新增作答/问卷草稿/报酬确认、Nginx 近 10 分钟无被试接口活动。
- 只读记录升级前基线：各核心业务表行数（团队、参与者、问卷答卷、任务提交、任务 2 计划/作答等）、`AdminSettings`（`allowLogin`、当前活动实验局及设计版本）、`default-practice-quiz` 摘要（确认 8 题及负责人刚删掉前缀的最新状态）、`three-chapter-questionnaire-v3-0` 当前版本。
- **若发现有真实被试正在实验中或正在等待配对，立即停止部署并回报！**

### 2. 项目外全量备份 + SHA-256 校验（严禁放进 `/opt/multi-cooperation/`）
- 在项目目录外的 `/var/backups/multi-cooperation/2026-12-31-meeting13/`（目录权限 `700`，文件权限 `600`）完成备份：
  1. PostgreSQL 逻辑全量备份（`pg_dump`，`multi_cooperation`）；
  2. `multi-cooperation_server_storage` 卷完整归档；
  3. 当前生产 `/opt/multi-cooperation` 源码备份/版本留痕；
  4. 生产 `.env.production` 备份（**严格只留在服务器受保护目录，绝不打印、不落本地、不进 Git、不进日志**）。
- 对全部备份文件生成并校验 SHA-256 清单（如实说明：已校验文件哈希，未在生产外额外跑恢复演练或已跑隔离恢复演练，绝不冒充）。

### 3. 固定 SHA 发布（同时更新 `server`、`web`、`nginx`）
- 使用仓库标准发布脚本 `scripts/deploy/upload-git-archive.ps1 -Service all` 从干净 HEAD 归档上传并执行 `scripts/deploy/deploy-prod.sh all`（同步源码时保留 `.env.production`、`00_start_materials` 与两个生产 Docker volume）。
- **不可逾越的红线**：
  - 严禁 `docker compose down -v` 或删除任何 volume；
  - 严禁清空/重置数据库、严禁重跑 seed；
  - 严禁修改/覆盖生产 `default-practice-quiz`、`AdminSettings` 或历史数据；
  - 严禁在生产环境用真实被试账号登录或触发任何付费 AI 调用。

### 4. 上线后生产只读核验
1. **容器与公网端点**：
   - `docker compose ps` 确认 `postgres` / `server` / `web` / `nginx` 全部正常；
   - 校验公网 `https://aiseek.tech/api/health`、`https://aiseek.tech/`、`https://aiseek.tech/login`、`https://aiseek.tech/admin` 返回 200，匿名访问受保护 Admin 接口返回 401；
   - 校验公网前端页面已加载本次新构建资产哈希（非旧缓存）。
2. **数据库与迁移只读核验**：
   - `_prisma_migrations`：共 28 条全部成功完成，其中 3 条新迁移（`20261231000100_meeting13`、`20261231000200_meeting13_scope`、`20261231000300_meeting13_post_survey`）`finished_at IS NOT NULL` 且 `rolled_back_at IS NULL`；
   - `default-practice-quiz`：8 道题及负责人刚清理的题干 100% 完好未改动；
   - `three-chapter-questionnaire-v3-0`：已升级至 `three_chapter_v3_2_20261231`（`MC2-01` 已删、`MC2-02` 为新题干与 `非常低/非常高`、`MC3-02` 为 `single` 及 4 个新版选项）；
   - 全部历史会话、参与者、答卷、提交记录行数与升级前基线完全一致（0 丢失、0 改写）；
   - `server` 容器内 `/app/02_specs/04_pre_deploy/数据库文件夹手册.md` 已是本次新部署版本（`## 第十三次会议｜分析包 v8`，不含“未部署”字样）。
3. **运维就绪只读盘点**（供后续开场参考，只读不改）：
   - 盘点生产当前 `AdminSettings` 状态（`allowLogin`、当前活跃实验局版本、`SideTaskItem` 活跃题库数）以及 `aiseek.tech` SSL 证书到期时间（`2027-01-15`），写进回执提醒负责人开场前在 Admin 创建并激活新版 v2 实验局。

---

## 三、上线完成后执行 Codex 侧 `/neat-freak` 知识收尾

生产部署和只读核验全部通过后，请按你的 `neat-freak` skill 规范做一次彻底的**知识与文档收尾**（记住：做“编辑”，不做“追加记录员”）：

1. **先盘点，再全局搜旧说法**：
   - 扫描仓库中的规则文件、README、核心 specs、tracking 与交接文档，搜一遍所有过期说法（如 `尚未部署生产`、`未部署`、`待放行`、`待新版测试题`、`待合入`、旧基线 SHA、已完成的待办、旧的 `MC2-01` / `three_chapter_v3_1` 现役表述等）。
   - 注意区分“历史回溯段落”与“现役状态表述”：历史事实保留真实时间锚点，所有现役状态统一就地改写为 `2026-12-31` 已部署生产的真实状态（写清**线上运行的固定代码 SHA**、备份目录与校验情况、线上验证证据，以及后续开场前在 Admin 建 v2 局与 `2027-01-15` 续签证书两项待办）。
2. **重点同步的核心文件（按需就地编辑、删冗去矛盾）**：
   - `01_rules/`（如 `PROJECT_RULES.md` / `CLAUDE.md` / `experiment_necessary.md` 中过期的现役状态）；
   - `README.md`、`README.en.md`、`apps/server/README.md`、`apps/web/README.md`、`02_specs/README.md`；
   - `02_specs/05_server_deploy/部署运行手册.md`、`02_specs/03_execution/问卷流程方案.md`、`02_specs/04_pre_deploy/数据库文件夹手册.md`（顶部状态行对齐线上现状，**注意不要改坏刚同步好的 `<!-- analysis-guide-start -->` 正文**）；
   - `03_tracking/progress.md`（顶部基线更新为生产已部署状态并顶插本轮生产上线记录）、`03_tracking/lessons.md`（仅记本轮真实踩过且今后有用的教训，无新教训不硬凑）、`启动prompt.txt`、`docs/plans/2026-12-31-meeting13-overhaul/implementation.md`（补充生产上线实证回执）。
3. **严格遵守 `/neat-freak` 删除边界与 UTF-8 纪律**：
   - **严禁擅自删除** `.obsidian/`、`.playwright-cli/`、`02_specs/05_server_deploy/Github-本地-服务器.png`、`02_specs/05_server_deploy/HTTPS部署/aiseek.tech_nginx/`、`output/` 下的本地验收截图/日志或任何未跟踪的用户文件，也不要手改机器生成的只读记忆；
   - 若发现一次性临时脚本、多余草稿或本地清理候选，**只列进最终 `/neat-freak` 汇报的「删除候选 / 待确认」**，留给 Gemini 联合核对后报负责人拍板；
   - 全部改动的中文文档必须过 `safe_doc_update.py check`（无 `U+FFFD`、无 `??`）与 `git diff --check`。
4. **纯文档收尾提交与停点**：
   - 将 `/neat-freak` 文档改动做一次干净提交并推送 `origin/main`（**纯文档改动不重启、不重建生产容器**，明确区分“线上部署代码 SHA”与“最新文档收尾 SHA”）；
   - 完成后停下向 Gemini 输出完整上线回执 + Codex 侧 `/neat-freak` 报告，由 Gemini 执行独立生产只读复核与 Gemini 侧 `/neat-freak` 终审。
