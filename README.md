# Multi Cooperation

> 第十三次会议｜2026-12-31 生产已部署（`server: a680d2c` / `web: b7d7a61`），正式局 `RUN-20261231133558-B12F33`（`nine_condition_block_v2`）已激活且已开放登录；旧局按快照解释。 [上线回执](docs/plans/2026-12-31-meeting13-overhaul/implementation.md)。

生产已核 900 道启用题、180 张区组配对卷（零字差、180/180 哈希通过）、540 槽与默认提醒策略；证书须在 **2027-01-15 07:59** 前续签。生产 Admin 的 8 道测试题禁止回填。

v2 每段 60 题，论文条件 1–3 高频、4–9 保护（6/7/9 含信息协作），任务 2 答对每题个人 1 分，后问卷为 `three_chapter_v3_2_20261231`。新局按版本冻结处理条件；旧局保持历史任务、计分和导出口径。

2026-12-19：等待队列按轮次隔离，旧登录失效后才允许恢复。现场用 Admin → Session 概览 → 实验现场管理等待，按场次或手机尾号查 A/B 详情，不要代登录。分析按 [数据库文件夹手册](02_specs/04_pre_deploy/数据库文件夹手册.md) 核整组退出、完成度、异常和表 02 排队与登录记录。测试轮退出入口已并入状态栏，B 表新增信息点可整行点击。

2026-12-18（旧局）：当时新配对排程 `formal40_v2`，20 分钟内排满 40 题；B 交接六行，问卷区分四种状态。更新本地环境先重新生成 Prisma 客户端并应用迁移，勿沿用旧 45 秒默认值。

科研导出 v8：Admin 选中场次后下载同一 ZIP。先读 `analysis/分析入门.md` 和 `字段字典.md`，12 张分析表与原始 JSON 一同交付；核实批次、配对、表 11 和表 12 后再分析。[数据库文件夹手册](02_specs/04_pre_deploy/数据库文件夹手册.md) 为当前口径。

> [English](README.en.md) | 中文

2026-12-16（旧局 v1）：[第十二次会议研究逻辑与复核](02_specs/03_execution/1213研究逻辑与验收.md) · [研究导出与变量手册](02_specs/04_pre_deploy/数据库文件夹手册.md)。正式 B 按公司累计工作段 300 秒，且须 A 已提交；查看不强制。旧局 v1 任务 2 答对每题 0.5 分（v2 新局已改为每题 1 分），均采用人工评分规则。身份补全默认关闭，开启时在登录校验后、配对前完成，财务资料与科研导出分离。

一个基于 A/B 协作场景的全栈实验平台，用于研究不同 AI、任务2提醒和合作叙事条件下的人机协作行为。

## 项目简介

本平台支持双人协作实验：两名参与者先按进入顺序成组，再在组内随机分配为 A / B，并在任务1、任务2及对应实验条件下完成协作判断。正式实验以团队/session 为单位，从 A0-A8 九条件平衡区组中原子领取处理槽位；实验条件、角色和公司顺序使用相互独立的 seed，并分别审计。

### 核心功能

- **参与者实验主流程**：登录 → 自动配对 → 开场指导语第 1 页 → 任务表预览第 2 页 → 测试题 → 教学引导 → A/B独立测试轮（均默认5分钟、Admin分别可调；无AI/材料交互/B反馈，到点自动提交）→ 正式注意事项/formal ready → 段前阅读材料 → 3 个正式工作段 + 段后问卷/休息 → 实验后问卷 → 结束
- **统一运行态与阶段引擎**：基于 SSE 的实时状态推送，支持自动阶段切换、倒计时、A 信息解锁
- **A/B 主工作台三区**：材料区（支持 txt/docx/pdf/xlsx 混合阅读）、答题区（结构化表单）、AI 区（支持流式输出、Markdown、图片上传）
- **草稿/快照/恢复系统**：跨工作段内容冻结与自动恢复
- **稳定性与容量验收**：草稿版本防覆盖/本地补传、AI总超时取消、平台恢复审计；2026-10-28真实生产60账号/30组完整三段及数据导出验收通过，材料集中加载仍有慢请求。实测范围及限制见[容量报告](02_specs/06_resilience/CAPACITY_20261028.md)。
- **AI 上下文系统**：无 AI / BASIC / ADVANCED 三类正式条件；任务1按公司连续、任务2按工作段隔离，使用最近N条历史；高级AI追问保留已经发送的图片。BASIC不显示相机，ADVANCED的任务1/任务2均使用站内截图或粘贴图片，不打开本地文件选择器
- **任务2系统**：900 题题库、高频提醒与注意力保护、neutral_info/coop_narrative 叙事组别
- **admin 管理后台**：手动/正式模式、实验局创建与暂停续领、A0-A8 区组进度、线上实验质量参数、材料管理、题库导入和导出任务
- **线上实验质量**：正式工作段全屏门禁、每次切屏区间、2 秒违规阈值、120+20 秒无效行为、心跳/掉线/正式退出与 A/B 非对称收尾
- **变量记录与服务器导出**：A/B 分目录归档、事件/内容/AI/任务2/问卷/线上质量完整记录，并保存反馈发送瞬间的 A/B 公司状态与 B 查看 A 原始材料的公司级前台可见时长；问卷草稿区分已提交/仅草稿/从未开始，任务2释放与开放完整性区间具备数据库去重；支持 zip 导出包 + 动态自检

### A0-A8 九个正式实验条件（现役 v2：`nine_condition_block_v2`）

| 论文条件 | 系统码 | AI 条件 | 任务2提醒（v2） | 叙事与协作（v2） |
|---:|---|---|---|---|
| 1 | A0 | 无 AI | 高频 | 中性信息 |
| 2 | A1 | BASIC | 高频 | 中性信息 |
| 3 | A2 | ADVANCED | 高频 | 中性信息 |
| 4 | A7 | 无 AI | 保护 | 中性信息 |
| 5 | A3 | BASIC | 保护 | 中性信息 |
| 6 | A8 | 无 AI | 保护 | 信息协作 |
| 7 | A4 | BASIC | 保护 | 信息协作 |
| 8 | A6 | ADVANCED | 保护 | 中性信息 |
| 9 | A5 | ADVANCED | 保护 | 信息协作 |

> 历史兼容：旧局 `nine_condition_block_v1` 中 A8/A4/A5 曾为高频提醒，系统按建局快照保留旧局口径，不以 v2 回写历史数据。详见 [实验条件与区组随机方案.md](02_specs/03_execution/实验条件与区组随机方案.md)。

每个正式实验区组包含 A0-A8 各一次。已分配槽位不因退出或 session 取消而回收；Admin 切换实验局只影响后续新组成的 session，旧 session 始终使用创建时保存的快照。

## 技术栈

| 层     | 技术                                                   |
| ------ | ------------------------------------------------------ |
| 前端   | Next.js 16.2.4 + React 19.2.4 + Tailwind CSS v4        |
| 后端   | NestJS 11 + Prisma 6.16.2 + PostgreSQL 16              |
| AI     | [DeepSeek V4.1 Flash 双档](02_specs/06_resilience/DEEPSEEK_20261215.md)：新配对 BASIC 关闭思考，ADVANCED 开启 high 并允许图片。旧局保留原配置。 |
| 部署   | Docker Compose（生产式单机部署，Nginx HTTPS 反向代理） |
| 包管理 | pnpm（monorepo workspace）                             |

## 项目结构

```
multi cooperation/
├── apps/
│   ├── web/                  # Next.js 前端
│   └── server/               # NestJS 后端
├── infra/                    # 基础设施（Docker 等）
├── packages/                 # 共享包（预留）
├── scripts/                  # 脚本（启动/停止/部署）
├── 00_start_materials/       # 原始材料（不入库）
├── 01_rules/                 # 协作规则
├── 02_specs/                 # 规格文档
│   ├── 00_overview/          # 总览（APP_FLOW, PRD 等）
│   ├── 01_frontend/          # 前端规格
│   ├── 02_backend/           # 后端规格
│   ├── 03_execution/         # 执行验收
│   ├── 04_pre_deploy/        # 上线前数据准备
│   ├── 05_server_deploy/     # 服务器部署
│   └── 06_resilience/        # 韧性、故障恢复与研究记录
├── 03_tracking/              # 进度跟踪
├── 04_archive/               # 归档
└── storage/                  # 运行态存储
```

## 快速开始

### 本地开发

```powershell
# 安装依赖
corepack pnpm install

# 启动数据库
docker compose up -d postgres

# 生成 Prisma Client
corepack pnpm --filter server prisma:generate

# 初始化数据库
corepack pnpm --filter server prisma migrate dev

# 填充测试数据
corepack pnpm --filter server prisma:seed

# 启动开发服务器
corepack pnpm run dev:local
```

或者直接运行一键启动脚本：

```powershell
启动本地开发环境.bat
```

### 访问地址

| 服务  | 地址                        |
| ----- | --------------------------- |
| 前端  | http://localhost:3000       |
| 后端  | http://localhost:3001       |
| Admin | http://localhost:3000/admin |

### 生产部署

```powershell
# 从干净 git HEAD 打包上传并部署
powershell -ExecutionPolicy Bypass -File scripts/deploy/upload-git-archive.ps1 -Service all
```

生产入口：

| 服务        | 地址                           |
| ----------- | ------------------------------ |
| Web / Admin | https://aiseek.tech            |
| Server API  | https://aiseek.tech/api        |
| Health      | https://aiseek.tech/api/health |

详见 [命令运行清单.md](02_specs/05_server_deploy/命令运行清单.md) 与 [HTTPS域名接入方案.md](02_specs/05_server_deploy/HTTPS部署/HTTPS域名接入方案.md)。

## 文档导航

| 文档                                                                           | 用途                          |
| ------------------------------------------------------------------------------ | ----------------------------- |
| [APP_FLOW.md](02_specs/00_overview/APP_FLOW.md)                                   | 实验主流程真相源              |
| [PROJECT_RULES.md](01_rules/PROJECT_RULES.md)                                     | 协作规则                      |
| [progress.md](03_tracking/progress.md)                                            | 项目实施时间线（2026-04～10 早期记录见 [progress_01.md](03_tracking/progress_01.md)） |
| [实验条件与区组随机方案.md](02_specs/03_execution/实验条件与区组随机方案.md)      | A0-A8 与实验局区组随机真相源  |
| [线上实验质量与行为监测方案.md](02_specs/03_execution/线上实验质量与行为监测方案.md) | 全屏、切屏、无效行为、掉线与退出真相源 |
| [实验123计划.md](02_specs/03_execution/实验123计划.md)                            | 旧 session 历史兼容说明       |
| [问卷流程方案.md](02_specs/03_execution/问卷流程方案.md)                          | 正式问卷流程与保存口径        |
| [段前指导语方案.md](02_specs/03_execution/段前指导语方案.md)                      | 正式工作段前阅读材料流程      |
| [变量记录与服务器导出方案.md](02_specs/04_pre_deploy/变量记录与服务器导出方案.md) | 变量记录设计                  |
| [时间戳变量保存方案.md](02_specs/04_pre_deploy/时间戳变量保存方案.md)             | 任务1/任务2/AI 等待时间戳变量 |
| [数据库文件夹手册.md](02_specs/04_pre_deploy/数据库文件夹手册.md)                 | 导出包阅读指南                |
| [命令运行清单.md](02_specs/05_server_deploy/命令运行清单.md)                      | 服务器运维命令                |

## 当前状态

**阶段（2026-12-31）：第十三次会议大修与后问卷 V3.2 已上线（`server: a680d2c` / `web: b7d7a61`），v2 正式实验局 `RUN-20261231133558-B12F33` 已激活并开放登录**

- ✅ 生产服务（`https://aiseek.tech`）已完成双端只读核验、12 份原件逐字冷复核（P0=0 / P1=0）、28 项迁移、测试题 8 道完好、后问卷 `three_chapter_v3_2_20261231`、导出分析包 v8（12 张 CSV）
- ✅ 新建并激活 `nine_condition_block_v2` 正式局 `RUN-20261231133558-B12F33`（900 题与 180 张配对卷零字差及哈希逐一核验通过、540 可用槽、全员登录已开放 `178/178`）
- ✅ 线上质量状态机、等待队列隔离、B 反馈上下文与 A 原始材料可见时长已上线
- ⏳ `aiseek.tech` HTTPS 证书须在 **2027-01-15 07:59** 前续签；正式大批量开跑前建议按需核对 Admin 休息时长/全屏监测开关并补一次备份恢复演练与公网回退端口收口

## 许可证

本项目为学术研究用途，不公开许可。

### Admin 安全

`/admin` 使用后端认证。密码由服务端环境变量 `ADMIN_PASSWORD` 提供，公开文档不记录真实生产密码。

- 本地：在 server 环境文件中设置 `ADMIN_PASSWORD=新密码`，然后重启 server。
- 线上：修改 `/opt/multi-cooperation/.env.production` 中的 `ADMIN_PASSWORD`，然后重启或重新部署 server。
- 前端不硬编码密码；修改 `ADMIN_PASSWORD` 后，旧 admin token 会失效。
- 如果真实密码曾出现在已提交文档或日志中，应立即轮换线上 `ADMIN_PASSWORD`。
