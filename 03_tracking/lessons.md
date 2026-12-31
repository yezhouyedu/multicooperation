# lessons.md

### 2026-12-31｜发布后如何区分历史改写与重启审计

空场按队列、实际请求与心跳核实。遗留 MATCHED / IN_PROGRESS 会在重启时被存活探针标记；比对旧事件摘要，另按时间和原因统计新增审计，复核导出质量旗标。不能为了让总数相等删事件。

不要用展示许可代表实际呈现，不从最新草稿倒推开放前草稿。正式实时实验、单公司 UI 验证和并发造数使用分开的证据。全局排队锁前先在进程内排队，否则等待锁的请求也会占满连接池。

### 2026-12-17 科研记录复验

不能用总数吻合代替逐次配对，也不能只用手工补齐任务 ID 的夹具。沿浏览器、服务端事务、原始事件、个人汇总、CSV 逐层核查。模拟请求未到达与已到达后抛错两种失败，重试不能重取反应时。区间分配测试要含无公司、跨公司、重复进入与缺返回；AI 原件对账不依赖公司是否有分配记录。

## 2026-12-17 模拟数据不能代替真实采集链路

造数直接写 taskAssignmentId 会掩盖浏览器漏传，时长守恒仍可能归错公司。要同时从真实页面、数据库事件、独立构造的反例和导出验证，注入请求失败后同时检查 UI 与落库。配置版本必须包含组装策略；比对实际发送的系统消息与冻结原件，历史重建另标来源。

## 2026-12-16 任务2逐题计时

面板打开、排队到达、题干展示和点击作答是四个不同事件。不要遍历整个队列充当逐题曝光，也不要依赖独立请求的抵达顺序计算逐题反应时。答案应带同一浏览器单调时钟的时长。回归要让面板保持打开并送入新题，验证切题返回、自动推进和打开上报丢失，最终查导出。旧数据不按新定义追补。

## 2026-12-16 科研包与版本核对

同一任务跨段可有多个目录，统计键是场次、参与者和任务 ID。正式段用运行段号，不按题库段或目录名猜；释放不等于阅读，测试提交不等于通过。历史关联缺失单独标记，完成状态不保证两人记录都在。导出需同时验证原件、表头、唯一键、跨段时间守恒和真实 ZIP 回读。

Admin 的测试题题号可复用，不能把旧 pq2 内容当长期部署前提。以当前整套题和配置摘要为基线；备份后有保存操作时停止切换，保留修改、重做备份并复核，不按历史配置回写。

## 2026-12-16 计时与历史解释

自然时间跨段会把问卷与休息计入 B 的工作时间。应分别核验分配、有效工作达标、双方条件成立、查看与提交，不能以“没有提前交卷”推断没有提前看到材料。测试需包含跨段、分配时 A 已交、A 延后交、末段不足和跳过查看；历史重算保留原记录。表单措辞冲突先确认可见范围，不据此扩展数据权限。

## 2026-12-15 AI 速度与干预可追溯性

- 模型别名不能区分处理组。显式传递思考开关和强度，在配对时冻结非密钥版本；旧局不要随 Admin 修改而切换。
- 首段可能只是 Markdown 标记。服务端首正文、浏览器首次可见、完整响应、原有等待窗口分别记录；缺失不是零，未报告推理 tokens 不等于关闭思考。
- 供应商直测、带数据库的服务调用和浏览器端到端不是同一指标。记录首次失败与复测，预算先预留，不能把预留写成实付。重启前后要核对遗留进行中会话的中断审计。

## 2026-04-22 反思补充

- 这轮连续 bug 的核心不是“没写规则”，而是没有把规则转成编码前的强制检查。
- **依赖纪律教训**：workspace 项目已确定使用 `pnpm` 时，不要为图快临时切到 `npm install`；否则极易引入 `package-lock.json`、污染依赖树，并触发 Next/lockfile 的额外问题。
- **第三方库接入教训**：接入 `react-resizable-panels` 这类关键布局库前，必须先核对真实导出/API；不能凭印象写 `PanelGroup / PanelResizeHandle`，应先确认当前版本实际导出的是 `Group / Panel / Separator`。
- **验证纪律教训**：涉及依赖切换、布局底座替换、AI provider 兼容、启动脚本这类高影响改动，必须先做最小验证（导出检查 / 单页 dev 验证 / 最小请求验证），再继续推进，不要先大面积接线再回头灭火。
- **调试纪律教训**：出现连续 bug 时，先把问题分层：环境 / lockfile / 依赖导出 / 代码实现。不要把多层问题混在一起修，否则会显得像“越修越坏”。

## 2026-04-23 反思补充

- **不要反复推翻已修好的前端基线**：当 UI 适配、滚动条、小卡片居中与拖拽面积已经在真实页面里修好后，后续工作的第一原则应是“保护稳定结果”，不是重新寻找更优雅的新方案。
- **母版优先于自我发挥**：这轮再次证明，`apps/web/指导文件/index.html` 不只是参考图，而是前端高优先级母版；偏离母版越多，越容易把页面带回错误方向。
- **动画与定位要解耦**：副线小卡片的问题本质不是样式数值小错，而是把动画和定位揉在一起，导致动画覆盖居中逻辑；后续凡是运动 UI，都优先拆分“运动职责”和“静态定位职责”。
- **拖拽体验先求稳再求抽象**：分区拖拽如果抽象层太重、响应链太长，手感就会变差；在这个项目里，先保证操作直观、零延迟、边界清楚，再考虑是否抽象成更通用方案。

## 2026-05-23 反思补充

### 副线传送带动画三次失败的根因分析

**目标**：让"您有新事项入库，请尽快处理"从右往左滚动，到左端停留 5s，2s 淡出，间隔 30s 循环。

**第一次尝试：`<style jsx>` 里的 `@keyframes`**
- 做法：在 sidetask-strip.tsx 的 `<style jsx>` 块里定义 `.ticker-item` 和 `@keyframes sideTicker`
- 结果：动画完全不触发，文字停在 `left: 100%`（屏幕外），页面上什么都看不到
- 原因：`styled-jsx` 的 `@keyframes` 在 Next.js App Router 下不生效。`styled-jsx` 会给 CSS 类名加哈希后缀做作用域隔离，但 `@keyframes` 名称不会被重写，导致 `animation` 属性引用的 keyframes 名称找不到匹配的定义

**第二次尝试：全局 CSS (`globals.css`) 里的 `@keyframes`**
- 做法：把 `.ticker-item` 和 `@keyframes sideTicker` 移到 `globals.css`
- 结果：仍然不显示
- 原因：本项目使用 Tailwind v4（`@import "tailwindcss"`），Tailwind v4 的层叠层（cascade layers）机制会把非 layer 内的自定义 CSS 的优先级压到极低。即使 `.ticker-item` 写在 `globals.css` 的 `@import` 之后，其 `animation` 属性仍然可能被 Tailwind 的 reset/base 层覆盖或失效。具体来说，Tailwind v4 的 `@import "tailwindcss"` 会创建 `@layer theme, base, components, utilities`，而 import 之后的裸 CSS 处于无 layer 的最顶层，行为不可预测

**第三次尝试（成功）：`useRef` + `requestAnimationFrame` 直接操作 DOM**
- 做法：用 `useRef` 拿到 button 的 DOM 引用，在 `requestAnimationFrame` 回调里直接写 `el.style.left` / `el.style.opacity` / `el.style.display`，完全不经过 React state
- 结果：正常运行
- 原因：绕开了所有 CSS 层叠问题。`requestAnimationFrame` 直接改 inline style，优先级最高，不受 Tailwind 层叠层、styled-jsx 作用域、或任何 CSS-in-JS 方案的影响

**核心教训**：
1. **Tailwind v4 + styled-jsx 的 @keyframes 是雷区**：两者都会干预 CSS 的作用域和优先级，`@keyframes` 在这个组合下几乎不可用
2. **动画不要用 React state 驱动**：`requestAnimationFrame` 每秒 60 帧，如果每帧调 `setState`，会触发 60 次 re-render，轻则卡顿，重则动画被打断。应该用 `useRef` 直接操作 DOM
3. **母版的实现方式就是最佳实践**：`index.html` 里用 `document.createElement` + `addEventListener('animationend')` 的纯 JS 方式能稳定工作，说明这个项目环境下，动画就该走 JS 路线，不要信任 CSS 动画

## 2026-05-27 反思补充：progress.md 编码损坏事件

### 事件经过

2026-05-27 Codex 会话在向 `03_tracking/progress.md` 追加内容时，产生了严重的编码损坏：
- 前 527 行：中文字符末尾被截断，替换为 U+FFFD（替换字符）
- 第 538-562 行：整段乱码，U+FFFD 替换字符遍布全文
- 第 580-587 行：spec 补充段落同样乱码

### 根因分析（已通过字节级验证）

**直接原因**：Codex 使用的 shell 命令是 `@' ... '@ | Add-Content -Path 'progress.md'`

**编码链**：
1. Codex 模型生成的中文完全正确（JSONL 中 Unicode 码点验证正确：`U+FF08=（, U+8865=补, U+8BB0=记`）
2. PowerShell here-string `@'...'@` 在内存中正确（PowerShell 内部用 UTF-16）
3. **`Add-Content` 在 PowerShell 5.1 中默认使用系统 ANSI 代码页写入文件**，中文 Windows 上是 GBK/CP936，不是 UTF-8
4. 文件中存储的是 GBK 字节（已验证：`a3 a8 b2 b9 bc c7 a3 a9` = GBK 的 `（补记）`）
5. 后续 git/编辑器/Python 按 UTF-8 读取 → GBK 字节是无效 UTF-8 序列 → 产生 U+FFFD 替换字符

**关键证据**：git commit `65b6c4c` 中 progress.md 的字节 `a3 a8 b2 b9 bc c7 a3 a9` 是标准 GBK 编码，不是 UTF-8。文件中 U+FFFD 计数为 0（因为文件整体是 GBK，不是"UTF-8 中的无效字节"）。

**为什么不是其他原因**：
- 不是 Codex 模型输出乱码 → JSONL 码点正确
- 不是 here-string 编码问题 → PowerShell 内部 UTF-16 正确保留中文
- 不是传输层编码问题 → 命令字符串中的中文在 JSONL 中可正确解码
- **就是 `Add-Content` 默认编码问题** → 字节级证据确凿

### 恢复过程

1. 前 527 行：从 git commit `3e6e4fd` 恢复干净版本（该 commit 在损坏发生前创建）
2. 第 538-562 行：从 Codex 会话的 rollout JSONL 文件中提取原始内容（JSONL 中 Unicode 正确），重建为 UTF-8
3. 第 580-587 行：根据上下文重建
4. 恢复后仍有零星乱码行（532-537, 567-568, 592-594），逐行手动替换

### 核心教训

1. **`Add-Content` 在 PowerShell 5.1 中默认用 GBK，不是 UTF-8**
   - 这是 Windows 上写中文文件的头号陷阱
   - 即使 here-string 内容正确、即使文件本身是 UTF-8，`Add-Content` 也会用 GBK 覆盖写入
   - 必须用 `Add-Content -Encoding utf8` 或 `Set-Content -Encoding utf8`

2. **写 .md 文件必须用 Write 工具或 Python 脚本，不能用 shell 命令**
   - Write 工具直接写 UTF-8，不经过 shell 编码层，是最安全的方式
   - 如果必须用脚本，用 Python `open(path, 'w', encoding='utf-8')`
   - 如果必须用 PowerShell，必须加 `-Encoding utf8`

3. **中文内容写入后必须验证**
   - 写入后立即用 Python 读取文件原始字节，检查编码是否为 UTF-8
   - 检查是否有 U+FFFD 字符
   - 特别注意追加操作（`Add-Content` / `>>`），容易引入不同编码

4. **版本控制是最后防线**
   - 损坏发生前的 git commit 是恢复的关键来源
   - 重要文件写入前先 commit，写入后验证无误再 commit

5. **Codex rollout JSONL 文件是意外的备份源**
   - Codex 会话的完整交互记录保存在 `~/.codex/sessions/` 下
   - JSONL 中的文本是正确的 Unicode（不受 shell 编码影响）
   - 不应依赖此方式作为常规备份，但损坏时值得尝试

### 写入 .md 文件的强制准则

**必须遵守**：
- 使用 Write 工具写入完整文件内容
- 使用 Python 脚本 + `open(path, 'w', encoding='utf-8')` 做追加或局部修改
- 写入后立即读取验证，检查原始字节是否为有效 UTF-8

**严禁**：
- 用 PowerShell `Add-Content` 或 `>>` 追加中文（默认 GBK 编码，会破坏 UTF-8 文件）
- 用 PowerShell `@' ... '@` here-string 管道写中文到文件（同样的问题）
- 用 bash `echo "中文"` 或 `cat <<EOF` 写中文到文件
- 用 Codex 的 `shell_command` 直接写中文到 .md 文件（经过 shell 编码层）

**如果必须用 PowerShell**：
- 必须加 `-Encoding utf8`：`Set-Content -Path $path -Value $text -Encoding utf8`
- 写入后用 `[System.IO.File]::ReadAllBytes($path)` 验证前几字节是否为正确 UTF-8

## 2026-06-17 反思补充：Codex + 裸 IP 服务器部署链路长期化

### 事件经过

2026-06-16 到 2026-06-17 连续几轮线上同步中，服务器部署多次被网络和跨平台细节拖慢：

- 本地 SSH 到服务器基本可用，但服务器访问 GitHub `github.com:443` 多次超时。
- `sync-from-github.sh` 在 `git clone` 阶段失败，错误包括 `Failed to connect to github.com port 443`。
- 临时改走本地源码包上传后，曾暴露 Windows / Linux 行尾问题，导致远端 bash 看到 `pipefail\r`，以及 server entrypoint 无法启动。
- 纯前端修复曾被完整 `deploy-prod.sh` 卷入 server 重建，扩大了失败面和等待时间。

### 根因分析

1. **链路过长**：本地 Codex 同时承担编码、SSH、远端 GitHub 拉取、Docker 构建、服务健康检查，任何一层抖动都会拖慢整轮工作。
2. **服务器到 GitHub 不稳定**：当前服务器位于中国网络环境，直连 GitHub 443 并不可靠，不能作为唯一部署路径。
3. **构建粒度过粗**：纯 web 改动也完整构建 web + server，会增加耗时和故障面。
4. **跨平台行尾风险真实存在**：Windows 工作区进入 Linux 容器/服务器时，`.sh` 必须稳定保持 LF。

### 长期处理原则

- Codex 默认负责本地实现、本地验证、文档记录、commit、push；不要把“手动 SSH 排障”当作每轮主路径。
- 服务器直连 GitHub 只能作为可选路线，不再作为唯一推荐路线。
- 当前推荐使用 `scripts/deploy/upload-git-archive.ps1`：本地从 Git commit 生成源码包，上传服务器，同步后按 `web/server/all` 定向部署。
- 纯前端修复只部署 `web`；后端和 Prisma 相关修复才部署 `server` 或 `all`。
- `.sh` 文件必须由 `.gitattributes` 固定为 LF，并在上传部署脚本中再次做远端 LF 修正。

### 仍需人工/环境配置的事

- 如果以后要恢复服务器 GitHub 直连，需要给服务器配置稳定访问 GitHub 的网络、deploy key 或 token。
- 如果要进入更标准的长期形态，建议配置 GitHub Actions 或 self-hosted runner，让 CI 接管部署。
- 正式实验前仍应补数据库和 `server_storage` 的自动备份/恢复演练；部署链路稳定不等于数据备份完成。

## 2026-06-17 反思补充：ready 页长时间停留必须后端幂等 + 自同步

### 事件经过

正式 ready 页在用户长时间停留后复现 `Current session phase does not support this readiness action`。两名参与者间隔很久才点击“我已准备”时，前端仍停在 `/ready?target=formal`，但后端 runtime 可能已经因测试轮到点、`syncRuntime` 或另一端操作推进到后续阶段。

### 根因分析

1. **ready 动作不是纯前端按钮，而是阶段推进触发器**：浏览器睡眠、SSE 断线、页面长时间不刷新都会让前端显示落后于后端真实阶段。
2. **旧后端只校验当前 `runtimePhase`，没有先自同步**：`ready-formal` 直接读数据库阶段，遇到滞后状态就返回英文 400。
3. **新增 `PRE_SEGMENT_INSTRUCTION` 后，ready 页更容易遇到“已经过站”的情况**：formal ready 后的合法后续阶段不再只有 `FORMAL_WORK`，还包括段前指导语。

### 长期处理原则

- 所有“准备 / 继续 / 阶段推进”类接口都应该先执行或等价调用 runtime 同步逻辑。
- 阶段推进接口要尽量幂等：如果 session 已经进入合法后续阶段，重复点击应返回成功并让前端刷新跳转，而不是 400。
- 前端遇到阶段不匹配错误时，不应只展示原始英文错误；应刷新 runtime 并提示“当前阶段已变化”。
- 对长时间实验流程，必须把浏览器休眠、SSE 断线、用户离开页面再回来当作常态，而不是异常。
