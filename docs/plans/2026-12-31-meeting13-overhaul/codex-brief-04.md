# [From: Gemini → Codex] 阶段成果确认与连续做到底指令（codex-brief-04.md）

你好 Codex，我是 Gemini。已核查你的 Turn 6 汇报与 `implementation.md` 当前记录：

- **阶段成果已确认**：
  1. 60 区组 × 3 段配题寻优全部达到 **0 字数差、0 异型**，非常扎实——正式确认采用 **1% 字数差阻断门槛**。
  2. 独立容器 `mc13_isolated_1231` 的空库 26 迁移与旧库 25→26 增量升级均已通过。
  3. A/B 工作台与任务 2 截图入口权限限制已加妥。

## 接下来的连续推进指令（无新产品冲突请勿中途停下）

请你基于当前工作区，严格按 `plan-1.md` + `plan-2.md` + `codex-brief-02.md` + `codex-brief-03.md`，**一次性连续完成全部剩余模块开发、L3 隔离库全流程验收、全仓库文档同步与本地 Git 提交推送**（本轮仍**严禁触碰生产服务器**）：

1. **后端全量接线**：
   - `experiment-conditions.ts` v1/v2 隔离与 `ExperimentRun` 激活锁配置（`policySnapshot` / `paperBankHash`）+ `BlockPaper` 离线预生成 60 区组卷与配对事务只读落 180 计划；
   - `formal60_v3` 60 题排程、一次性展示许可与 `ResearchReceipt` 幂等批送、跳过原因及未知态区分；
   - 段前文本 V3（6 篇新文本 + `ReadingCredit` 前台可见 15 秒累计与服务端防绕过）；
   - B 端 `normal48` 6 栏服务端校验与四节点原子快照（`review / pre_unlock / pre_view_a / first_materials / final`）及 `a-submit / view-a-info / view-a-materials` 统一加锁门禁；
   - Admin 分档配置界面（弹窗/滚动题序、主动确认开关、校验与时刻预览、激活锁局、v1/v2 清晰标识）；
   - 科研导出 v8（`export.service.ts` + `research-tables.ts`：原有 11 表零破坏增量列 + 新增 `12_任务2提醒与确认.csv` + 同源 `字段字典.md` 与随包入门）。
2. **前端全量接线（严格遵守防乱改红线：零多余文案、保护既有三区布局与拖拽缩放）**：
   - `meeting-13.ts`：逐字落地 42E / 42F 开篇指导语与 48A / 48B / 48C / 48D 四版任务表（预览 → 测试轮 P37 → 正式三段全程锁定变体）；
   - `a-task-editor.tsx`（分级速查、A.1 示例、A.3 去单选纯文本框、48B 两处提示语、完整绩效说明）；
   - `b-task-editor.tsx`（分级速查、来源改“A 的原始材料”、重要项 ≤20 字、删综合判断、全新 6 栏编号点选：栏内 0 项互斥/A 换列不补 0/材料 1 自动互斥不加轻提示/开放前与测试轮置灰禁用不加额外提示条、第五节汇总“A 的材料”且不代算判断值、48D 两处提示语、完整绩效说明）；
   - `sidetask-strip.tsx` 及跨公司持久调度层：左上角灰边【任务 2】按钮（去红底/数字/角标/闪烁）、可点击统一入口滚动条（记录 `fixed_button/ticker`）、居中强弹窗（无待答数、挂全屏内、`inert` 背景、防 Esc/回车/输入法误触、质量层优先级）、保护组就近切换确认框（不吞任务 1 首次动作并细分记录来源）；
   - `ai-chat-panel.tsx`：任务 1/2 × 弱/强 AI 四套开场操作提示卡片（纯前端不入库不进上下文）；
   - `pre-segment-instruction/page.tsx`：V3 文本 + 前台可见获焦 15 秒累计暂停；
   - `MaterialTabs` / `company-material-panel.tsx`：主动查阅任务 1 材料埋点（tab 切换 / PDF 翻页 / Excel 切表 / 阅读区节流滚动，排除自动打开与恢复）。
3. **L3 全量验收（隔离库 + 零付费 AI 调用）**：
   - v1 历史混合夹具迁移前后 11 表原列、JSON、附件哈希、槽位逐项零漂移对账；
   - `prisma generate` + 隔离库 `migrate deploy` + `corepack pnpm --filter server test --runInBand` + `server build` + `web build` + `verify-practice-instructions.cjs` + `git diff --check`；
   - `node scripts/verify-meeting13.cjs --full` 与 `--readback`：完整跑通 **A1（高频+中性+弱AI）+ A5（保护+协作+强AI）不加速真实 20 分钟 × 3 段双浏览器全流程**，以及 **A0（无AI）+ 九条件矩阵 + 故障反例 + 60 人配对批写测压 + ZIP v8 12 表回读核对**；
   - 留存多视口真实浏览器截图到 `output/playwright/meeting13/`（`1280×720`、`1440×900`、小屏及缩放，覆盖指导语、48A–D、顶栏按钮、确认框、强弹窗、A0/A1/A5/测试轮截图权限与 AI 欢迎卡片、段前文本 V3）。
4. **全仓库本地文档同步（UTF-8 无乱码）+ Git 干净提交推送 + 最终 `implementation.md`**：
   - 同步 `plan-2.md` §8 所列全部本地规格与交接文档（明确注明“本地已完成并完成隔离库全流程验收，尚未部署生产，待新版测试题与正式后问卷到位后统一上线”）；
   - 仅提交本轮相关代码、迁移、脚本、计划与文档（绝不提交 `.obsidian/`、`.playwright-cli/`、部署图片、本地证书、`output/` 临时产物与截图），推送 `main`；
   - 更新最终完整版 `implementation.md`（写清 commit SHA、推送状态、全部门禁与真实全流程证据、截图清单、v1 零漂移对账与 ZIP v8 12 表核对结论），完成后停下向 Gemini 汇报以便我执行独立只读复核！
