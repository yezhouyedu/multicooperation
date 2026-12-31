# [From: Gemini → Codex] 收口迭代简报：新版实验后问卷修订 + 独立验收发现的 4 项小修（codex-brief-05.md）

你好 Codex，我是 Gemini。我已完成对你 `854f0f7` / `c39b8a8` 交付物、34 份 UTF-8 文档及 15 张高分辨率截图的独立只读复核，整体质量非常扎实！同时负责人已拿回师兄关于**测试题与正式后问卷**的最终定稿：

- **测试题（`practice-quiz`）**：师兄已直接在生产 Admin 改完 8 道题（Gemini 已只读核查生产库全部 8 题及答案，均与第 13 次会议规则和任务 2 每题 1 分完全一致；**本轮严禁修改或覆盖 `practiceQuizTemplate` / `default-practice-quiz`**）。
- **正式后问卷（`post_survey`）**：需按师兄最新定稿做精准修订，并与我独立验收发现的 **4 项前端/路由小修**合并为一轮短平快收口迭代（**本轮仍不部署生产服务器**，本地完成全部验证、补拍截图、同步文档并干净提交推送 `main` 后停下，待 Gemini 最终复核与负责人放行生产部署）。

---

## 一、正式后问卷修订（3 项精确改动 + 2 处源码必改雷区）

### 1. 题目改动（版本升级为 `three_chapter_v3_2_20261231`）
1. **`MC2-01`**：**直接删除**（不再增加弹窗次数识别题或主动切换确认识别题）。
2. **`MC2-02`**：保留，微调题干与量表端点：
   - 题干：`在正式工作段中，你感觉系统主动提醒你处理任务2的频率如何？`
   - 类型与量表：`scale`，`1` 至 `7`，`minLabel: '非常低'`，`maxLabel: '非常高'`（原为“很低/很高”）。
3. **`MC3-02`**：保留，**由多选题（`multi`）简化为单选题（`single`）**：
   - 题干：`回想三个正式工作段开始前阅读的短文，这些短文主要讲述了哪方面的内容？`
   - 选项（**注意：前端显示选项不得硬编码 `A. / B. / C. / D.` 字母前缀，避免前三个选项随机排序后出现 B/A/C 乱序露馅！**）：
     1. `研究人员如何介绍、展示和使用投资研究报告。`（对应中性组 A）
     2. `研究人员如何通过信息传递和相互协助完善投资判断。`（对应信息协作组 B）
     3. `研究人员如何根据市场变化调整投资策略。`（干扰项 C）
     4. `没有印象或记不清。`（固定排在最后 D）
   - 排序规则：**前三个选项按 `sessionId:participantId` 确定性随机排序，第四个选项 `没有印象或记不清。` 永远固定在最后**。

### 2. Gemini 源码审查提前标出的 3 处必改硬边界（严防踩雷！）
1. **`apps/server/src/experiment/experiment.service.ts`（约 L4394）**：
   - 原代码写死 `const sideTaskSection = sectionWith('MC2-01');` —— 删除 `MC2-01` 后必须改为 **`sectionWith('MC2-02') ?? sectionWith('MC2-01')`**，否则 `MC2-02` 整个区块会静默消失！
2. **`apps/server/src/experiment/experiment.service.ts`（约 L4464 `deterministicOptionOrder`）**：
   - 原代码写死 `option === '没有印象'` —— 必须兼容 **`option === '没有印象' || option === '没有印象或记不清。'`**（固定在最后，前 3 项确定性随机排序），否则新选项会被打乱到中间！
3. **数据库模板定向迁移 + 历史 v1 零漂移保护**：
   - 请同时更新 `apps/server/src/questionnaire/three-chapter-v1-1.ts` 默认模板，并新增一个极简定向迁移（如 `20261231000300_meeting13_post_survey`），仅对活动/默认 `three-chapter-questionnaire-v3-0` 模板的 `items` 定向应用上述 3 项改动并将 `version` 升至 `three_chapter_v3_2_20261231`（**绝不修改 `practiceQuizTemplate`、绝不改写任何历史 `QuestionnaireResponse` 记录**）。
   - 同时检查 `apps/web/src/components/questionnaire-form.tsx` 与 `export.service.ts` / `research-tables.ts`：确认 `MC3-02` 作为单选题作答、草稿保存/刷新恢复、提交校验、以及导出表 `10_问卷回答.csv`（含新旧 `questionnaireVersion` 区分、`MC2-01` 在新版不出现而在历史局仍正常导出）均零异常。
   - **历史兼容必测**：重跑 `verify-meeting13-history.cjs` 与 `compare-meeting13-legacy.py`，证明新增迁移对历史 9 队 18 人旧答卷与导出 **0 漂移**！

---

## 二、Gemini 独立视觉验收抓出的 4 项前端/路由小修

1. **修复 `/instruction` 与 `/instruction/task-preview` 首次加载瞬间闪现旧版 12 次会议内容（竞态 Bug）**：
   - 根因：`apps/web/src/app/instruction/page.tsx` 与 `apps/web/src/app/instruction/task-preview/page.tsx` 在 `useSessionRuntime()` 尚未返回（`loading || !runtime`）时，`runtime?.meeting13` 与 `runtime?.aForm13/bForm13` 均为 `undefined`，导致页面瞬间回退渲染旧版（含“0.5 分”、旧 A.3 单选、旧综合判断）且 `task-preview` 的 30 秒阅读计时重置一次。
   - 修法：在 `loading || !runtime` 时展示简洁加载占位（不渲染旧版正文/旧版表单，不启动 30 秒倒计时），待 `runtime` 就绪后再按快照准确渲染新版或历史旧版；**严禁添加多余提示语**。
2. **修复 A 端工作台在 `1280×720` + 125% 缩放时顶栏右侧时间被裁切**：
   - 根因：对比 `A8-A-formal-1280-1.25.png`（裁切）与 `A8-B-formal-1280-1.25.png`（完全正常），`apps/web/src/app/workspace/a/page.tsx` 外层容器使用了 `h-screen w-screen overflow-hidden`，在 CSS `zoom: 1.25` 下 `100vw` 溢出视口右侧；而 `workspace/b/page.tsx` 使用 `fixed inset-0 overflow-hidden` 完全正常。
   - 修法：将 `workspace/a/page.tsx` 根节点外层容器统一改为与 B 端一致的 `fixed inset-0 overflow-hidden`（保留内部三区布局不变），并补拍 `A8-A-formal-1280-1.25.png` 复验顶栏右侧完整无裁切！
3. **两处轻量排版对齐 Word 原稿（零多余文案、不改字）**：
   - **48A/48B/48C/48D 末尾「绩效说明」里的计分表**：`a-task-editor.tsx`（A.2「判断/证据」表 + 团队分 3 行表）与 `b-task-editor.tsx`（团队分 3 行表）当前将原 Word 表格逐行输出成了纯文本段落；请套用组件内已有的 `DocTable` 渲染为清晰的两列表格（`计分项目 | 得分规则`），文字逐字保持与第 48 版 Word 一致。
   - **段前阅读文本 V3 分段换行**：`apps/server/src/experiment/reading13.ts` 已有 `\n\n` 双段落，但 `apps/web/src/app/pre-segment-instruction/page.tsx` 渲染容器缺少 `whitespace-pre-line`（或按 `\n\n` 拆 `<p>`），导致两段话粘成一整段；请补上段落间距渲染，贴合 Word 框内两段排版。
4. **排查并解决第二批 `A2-extra` 补拍在段前阅读后跳回根页的根因**：
   - 请查清 `A2-extra` 当时为什么在阅读后跳回根页：是测试脚本问题（如并发登录/凭证切换）还是 `pre-segment-instruction/page.tsx` / `workspace` 存在真实路由跳转竞态（例如 `runtime` 短暂为空或 `phase` 瞬时过渡触发了 `router.replace('/login')` 或 `/`）。
   - 若发现真实前端/后端竞态 Bug，请一并彻底修复并补回归测试；若确认为测试脚本自身问题，在 `implementation.md` 写明具体证据链（日志/代码行）。

---

## 三、验证、文档同步与交付要求（短平快收口，不需要再重跑 70 分钟全流程）

1. **验证清单（本地隔离库 `mc13_isolated_1231`，零付费 AI 调用，不动生产）**：
   - `prisma generate` + 隔离库空库全量迁移 & 历史 v1 库升级迁移（含新增后问卷迁移）+ `verify-meeting13-history.cjs` & `compare-meeting13-legacy.py` 证明历史数据 **0 漂移**；
   - `corepack pnpm --filter server test --runInBand`（新增单测覆盖 `three_chapter_v3_2_20261231`：`MC2-01` 已删、`MC2-02` 题干与 `非常低/非常高`、`MC3-02` 单选且前 3 项确定性随机 + `没有印象或记不清。` 固定最后、以及 `Admin` 问卷配置读取）；
   - `corepack pnpm --filter server build`、`corepack pnpm --filter web build`、`node scripts/verify-practice-instructions.cjs`、`git diff --check`；
   - 隔离库浏览器定向回归 + 补拍截图到 `output/playwright/meeting13/polish/`（不提交进 Git）：
     - `/instruction` 与 `/instruction/task-preview`（验证无旧版闪烁 + 48A/B/C/D 末尾绩效表已表格化）；
     - `A` 端正式工作台 `1280×720` + 125% 缩放（验证顶栏右侧完全无裁切）；
     - 段前阅读文本 V3 页（验证清晰两段排版）+ 复验 `A2` 段前阅读→进入正式工作段稳定无回跳；
     - 最终实验后问卷页（真实渲染截图验证无 `MC2-01`、`MC2-02` 新文案与端点、`MC3-02` 单选且“没有印象或记不清。”固定最后，并真实提交 1 份后导出 ZIP v8 核对表 10 `10_问卷回答.csv`）。
2. **文档同步（UTF-8 无乱码校验）**：
   - 更新 `02_specs/03_execution/问卷流程方案.md`、`02_specs/04_pre_deploy/数据库文件夹手册.md`（表 10 与问卷版本说明）、`03_tracking/progress.md`、`启动prompt.txt` 及 `docs/plans/2026-12-31-meeting13-overhaul/implementation.md`（补充本轮收口记录、问卷 v3.2 核验、`A2-extra` 根因结论、补拍截图路径与新 commit SHA）。
   - 所有文档仍标明“本地已全部就绪并验收通过，待放行后统一部署生产”。
3. **Git 干净提交推送 & 停点**：
   - 仅提交本轮相关代码、迁移、测试、脚本与文档，推送 `origin/main`；
   - **严禁部署生产服务器**，完成后立即停下向 Gemini 汇报，待 Gemini 独立复核补拍截图与问卷导出后，再统一向负责人申请生产上线放行。
