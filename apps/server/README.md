# apps/server

> 第十三次会议｜2026-12-31 生产已部署 `a680d2c`。开场前在 Admin 新建并激活 v2 实验局；旧局按快照解释。 [上线回执](../../docs/plans/2026-12-31-meeting13-overhaul/implementation.md)。

本地先指定独立 DATABASE_URL，再生成 Prisma、部署增量迁移、构建。实验局激活前校验 900 题、卷哈希、每段 60 题与提醒配置。科研包分析 v8；详见数据库文件夹手册。

科研导出包（分析版号 v8，12 张 CSV）：`src/recording/export.service.ts` 与 `src/recording/research-tables.ts` 同源生成原始 JSON、12 张分析表（`01`–`12`）、唯一键和字段字典；镜像必须包含 `02_specs/04_pre_deploy/数据库文件夹手册.md`（导出自动提取 `analysis-guide-start/end` 之间正文生成 `analysis/分析入门.md`）。本机隔离回归可使用 `scripts/verify-meeting13.cjs` / `scripts/verify-meeting13-history.cjs`（以及旧基线 `scripts/verify-research-export.cjs`），均仅连本地隔离 PostgreSQL，不请求付费 AI。

2026-12-16：正式 B 以 `b-review.ts` 累计工作段 300 秒，A 已提交后才可查看、反馈或提交。草稿写入须带 `participantId`，B 查看与提交须带 `X-Participant-Id`，材料使用签名链接。财务补全默认关闭，独立密钥与处置流程见[运行手册](../../02_specs/05_server_deploy/部署运行手册.md)。[变量解释](../../02_specs/04_pre_deploy/数据库文件夹手册.md)。

这是 `multi cooperation` 项目的后端应用，负责实验运行时、自动配对、A0-A8 条件槽位分配、线上质量状态机、阶段引擎、草稿与快照、AI 接口、变量导出、admin 实验局与材料管理。

## 1. 技术基线

- 框架：NestJS
- 数据库：PostgreSQL
- ORM：Prisma

## 2. 主要职责

- 手机号准入校验
- 先按进入顺序完成配对，再在组内随机分配 A / B
- 正式模式在配对事务内原子领取 A0-A8 九条件平衡区组槽位，并保存实验局、条件与线上质量参数快照
- 维护 session、阶段切换、工作段 / 休息段推进
- 测试轮A/B独立时钟：Admin分别设置、默认各5分钟，创建Session时快照；各自到点自动提交且不影响另一方。测试轮无材料交互、无B反馈、无提前提交；个人计时导出见《数据库文件夹手册》2026-10-10节
- 维护 A 的 5 分钟窗口、A 信息解锁、B 查看 A 信息行为记录、反馈发送瞬间的 A/B 公司上下文
- 草稿保存、冻结快照、恢复链路
- 任务1 / 任务2 AI 调用与消息日志；A0/A7/A8 前端不展示 AI，后端同时拒绝请求
- 实验事件审计、B 查看 A 原始材料的公司级可见区间、变量记录与服务器导出任务
- admin 配置、材料管理、题库自动导入、数据导出 zip

## 3. 关键目录

- `src/auth/`
  - 登录与准入校验
- `src/experiment/`
  - 实验条件、实验局区组分配、主运行时、阶段引擎、任务推进、SSE
- `src/ai/`
  - AI 聊天接口与历史记录
- `src/admin/`
  - admin 接口、材料系统、题库导入
- `src/recording/`
  - 实验审计事件、服务器导出、附件与导出存储
- `src/prisma/`
  - Prisma 模块与数据库服务
- `prisma/`
  - schema、migration、seed

## 4. 关键文件

- `src/main.ts`
  - 应用启动、静态材料暴露、body limit
- `src/app.module.ts`
  - 后端模块总入口
- `src/experiment/experiment.controller.ts`
  - 实验主接口入口
- `src/experiment/experiment.service.ts`
  - 运行时主逻辑
- `src/ai/ai.service.ts`
  - AI provider 兼容层
- `src/admin/admin.service.ts`
  - admin 主逻辑
- `src/admin/materials.ts`
  - 材料处理与题库扫描逻辑
- `src/recording/export.service.ts`
  - 生成 session / participant 树状导出包
- `src/recording/experiment-audit.service.ts`
  - 统一记录关键实验事件
- `src/recording/storage.service.ts`
  - 本地导出、附件存储与 zip 创建
- `prisma/schema.prisma`
  - 数据模型真相源

## 5. 运行方式

在项目根目录执行：

```powershell
corepack pnpm --filter server start:dev
corepack pnpm --filter server build
```

默认本地地址：

- `http://localhost:3001`

健康检查：

- `GET /health`

## 6. 常用接口

- `POST /auth/login`
- `GET /experiment/session/:code`
- `GET /experiment/session/:code/runtime`
- `GET /experiment/session/:code/events`
- `GET /experiment/session/:code/practice-quiz`
- `POST /experiment/session/:code/practice-quiz`
- `POST /experiment/session/:code/ready-practice`
- `POST /experiment/session/:code/ready-formal`
- `POST /experiment/session/:code/complete-practice`
- `POST /experiment/session/:code/progress`
- `GET /experiment/session/:code/tasks`
- `POST /experiment/session/:code/tasks/:taskId/draft`
- `GET /experiment/session/:code/tasks/:taskId/snapshots`
- `POST /experiment/session/:code/tasks/:taskId/restore-latest`
- `POST /experiment/session/:code/tasks/:taskId/a-submit`
- `POST /experiment/session/:code/tasks/:taskId/view-a-info`
- `POST /experiment/session/:code/tasks/:taskId/b-complete`
- `GET /admin/sessions`
- `POST /admin/export-jobs`
- `GET /admin/export-jobs/:id`
- `GET /admin/export-jobs/:id/download`
- `GET /admin/export`（兼容入口）
- `GET /admin/experiment-config`
- `POST /admin/experiment-config`
- `GET/POST /admin/ai-settings`
- `POST /admin/ai-settings/probe`：鉴权后按已保存档位发出一次计费测试，不写入实验数据
- `POST /ai/first-visible`：按会话、被试、请求标识仅首次写入浏览器时间
- `GET/POST /admin/experiment-runs`
- `POST /admin/experiment-runs/:id/activate`
- `POST /admin/experiment-runs/:id/close`
- `DELETE /admin/experiment-runs/:id`

## 7. 环境变量

主要使用：

- `DATABASE_URL`
- `SERVER_PORT`
- `OPENAI_BASE_URL`
- `OPENAI_API_KEY`
- `OPENAI_MODEL`
- `STORAGE_ROOT`
- `ADMIN_PASSWORD`

说明：

- 新配对使用 `AiSettings.default` + 非密钥 `AiProfile` 版本，`src/ai/flash.ts` 显式传递思考参数；缺密钥报错，不回退到其他供应商或模拟回答。
- 切换前已配对的无版本旧局使用 `AiSettings.before-flash-20261215`；上面的 `OPENAI_*` 只供旧路径兼容。详见[验收说明](../../02_specs/06_resilience/DEEPSEEK_20261215.md)。
- 本地未配置 `STORAGE_ROOT` 时使用项目 storage；生产固定使用 `STORAGE_ROOT=/app/storage`，由 Docker volume `multi-cooperation_server_storage` 持久化材料运行时副本、AI 图片附件和导出包

## 8. 当前协作约定

- 后端要以 `02_specs/00_overview/*` 和 `02_specs/02_backend/*` 为准
- 不恢复旧的手动角色分配逻辑
- 不把旧版 B 独立等待页重新做回状态机节点
- 高影响改动先做最小验证，再继续扩散
- 变量导出结构以 `02_specs/04_pre_deploy/数据库文件夹手册.md` 为准

## 9. 一句话说明

2026-10-28补丁已生产部署：草稿GET/POST增加revision/expectedRevision/mutationId，在任务锁内防旧保存覆盖；AI总时限环境变量`AI_REQUEST_TIMEOUT_MS`默认180000、允许10000–600000，覆盖body读取并支持客户端取消；`ServerLiveness`持久探针及平台中断事件用于恢复审计，不改变实验时钟。迁移与真实隔离数据库/HTTP/恢复验收已完成；集中配对改为入场事务锁及同事务审计写入。生产Nginx对AI关闭缓冲并使用11分钟代理等待，JSON/SSE/NDJSON启用低等级gzip。完整容量边界及结果见`../../02_specs/06_resilience/RESILIENCE_20261028.md`和`../../02_specs/06_resilience/CAPACITY_20261028.md`。

这个服务本质上是实验调度引擎 + 数据采集层 + 服务器导出层 + admin 后台服务，不只是一个普通 API 壳子。
