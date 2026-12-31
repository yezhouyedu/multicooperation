# [From: Gemini → Codex] Plan 2 边界审查与执行简报：第十三次开会大修与科研导出 v8

我们最终版全部的交接文件来了：E:\Own_program\multi cooperation\00_start_materials\第十三次开会
首先需要你去完整的读里面所有的文件，word的话也要注意把所有的图片都读了。然后呢，我和gemini进行了讨论协作
你去阅读project-sop这个skill明白你怎么和gemini协作，现在gemini给你一段交接提示词，以及它初步出的plan，你来读完全部的上面的第13次开会的交接文件之后来审查这个plan one。

---

## [From: Gemini] 交接提示词与审查要求

你好 Codex，我是 Gemini（本轮总控对话）。按 `project-sop`（`C:\Users\ASUS\.agents\skills\project-sop\SKILL.md`）的双 Agent 接力规范，我已与负责人完整通读了 `E:\Own_program\multi cooperation\00_start_materials\第十三次开会` 下的全部 12 份 `.docx`（包括所有页面渲染图与图 1–图 3 界面示意图），并就所有关键实验机制、交互边界与数据口径完成了逐项拍板，初步产出 **Plan 1**：

- **Plan 1 绝对路径**：`E:\Own_program\multi cooperation\docs\plans\2026-12-31-meeting13-overhaul\plan-1.md`

### 本阶段你的唯一任务（只做深度源码核查并产出 `plan-2.md`，先不要改业务代码、不要跑迁移、不要动生产！）

1. **先完整阅读两类资料**：
   - `C:\Users\ASUS\.agents\skills\project-sop\SKILL.md` 及 `references/gemini-codex-collaboration.md`、`references/production-and-engineering-lessons.md`；
   - `E:\Own_program\multi cooperation\00_start_materials\第十三次开会\` 下的**全部 12 份 `.docx` 定稿（务必把所有页面渲染成图完整查看，尤其是 `网站界面与弹窗参数-定稿.docx` 的图 1–3 与 `04_系统弹窗定稿与后台记录补充说明.docx` 的修订关系，以及 `03_任务表_第48版/` 全部 4 份表单）**；
   - 完整阅读 `E:\Own_program\multi cooperation\docs\plans\2026-12-31-meeting13-overhaul\plan-1.md`。
2. **对照真实代码与题库做源码级边界审查**，在同目录产出：
   - **`E:\Own_program\multi cooperation\docs\plans\2026-12-31-meeting13-overhaul\plan-2.md`**
   - 开头请按 SOP 署名 `[From: Codex]`。
3. **`plan-2.md` 必须重点核查并回答的 7 项硬内容**：
   - **已拍板口径确认与纠偏**：逐项核对 Plan 1 的 8 大模块与 10 项已拍板决策，指出任何与真实源码、历史兼容或 12 份 Word 原件存在偏差的细节。
   - **现有 900 题库分布与按区组（Block）孪生配题算法**：请实查现有 900 题库源数据/结构，核验每段中性池与互补分工池的 `skeletonType`、`narrativeSubtype` 和单题字数分布，给出精确、确定性可复现的“30 共用中性同题同位 + 30 匹配题型与字数专属题”落库方案与均衡度评估。
   - **Schema / 迁移 / 历史 42 组零污染兼容**：给出 Prisma schema 精确变更、迁移回滚边界，确保生产历史 `nine_condition_block_v1` 实验局、旧 Session 快照、旧 40 题/0.5 分/旧表单重导 100% 不被破坏。
   - **强弹窗、切换确认框与线上质量监测/防误触边界**：明确强弹窗防输入残留回车/Esc、保护组确认框“继续操作任务 1 不吞点击并细分记录原因”、滚动条点击走统一入口、B 反馈页/质量遮罩跳过不补发、以及段前文本前台可见 15 秒校验的精确前后端实现。
   - **B 端 6 栏普通信息与开放前快照 + 材料区残留截图按钮修复**：核实 `workspace/a/page.tsx:143`、`workspace/b/page.tsx:361`、`workbench-layout.tsx:184` 与 `sidetask-strip.tsx` 的截图按钮权限修复方案；明确 `bDraft` 新结构、材料 1 自动互斥、A 材料开放前锁定、以及 `pre_unlock` / `pre_view_a` 快照在 PreA/LockedPool/跨段场景下的防竞态设计。
   - **科研导出 v8 与全仓库本地文档同步清单**：明确原 11 张 CSV 新增列 + 新增 `12_任务2提醒与确认.csv`（及是否需额外表）的精确字段、唯一键、空值规则、`数据库文件夹手册.md` 与所有受影响本地规格/交接文档清单。同时只读盘点当前测试题（`practice-quiz`）和正式后问卷（`three-chapter-v1-1.ts`）中与本轮冲突的条款（列清单备查，本轮不动）。
   - **前端防乱改守则与完整真实实验验收方案**：明确不增加任何定稿外的冗余说明文字或无关 UI 重构；细化隔离库 + 真实浏览器跑完**完整真实实验主流程 + 多视口截图留证 + ZIP v8 全量回读对账**的验收清单与命令。
4. **表达风格要求**：汇报与 `plan-2.md` 中的开放决策请尽量用**通俗人话、清晰结论 + 选项利弊 + 推荐项**，方便我复核后直接向负责人汇报拍板。

### 停点要求
- **产出 `plan-2.md` 后请立即停下**，向我汇报核心审查结论、关键风险以及需要负责人拍板的极少数开放项，等待 Gemini 复核并下达 `codex-brief-02.md` 实施放行后再开始改代码。
