# 02_specs

> 第十三次会议｜本地已实现并完成隔离库全流程验收，尚未部署生产（待新版测试题与正式后问卷合入后统一上线）。范围与限制见 docs/plans/2026-12-31-meeting13-overhaul/implementation.md。

第十三次会议方案、代码及验收证据见 docs/plans/2026-12-31-meeting13-overhaul/implementation.md。新局按版本冻结处理条件；旧局保持历史任务、计分和导出口径。


2026-12-16 更新：[研究逻辑、人工计分与预实验复核](03_execution/1213研究逻辑与验收.md) · [数据库文件夹手册：B 计时、表单、财务边界与双档 AI](04_pre_deploy/数据库文件夹手册.md)。

2026-12-15：[DeepSeek 双档、速度实测与发布验收](06_resilience/DEEPSEEK_20261215.md)；研究变量与历史兼容见[数据库文件夹手册](04_pre_deploy/数据库文件夹手册.md)首节。

本目录存放项目规格文档，按“总览 / 前端 / 后端 / 执行验收 / 上线前数据 / 服务器上线 / 韧性研究”分层。

2026-10-10当前定稿入口：[1002反馈与测试轮最终方案](03_execution/1002反馈与测试轮最终方案.md)。最终A/B独立测试时钟、无测试交互/反馈、告知与监测解耦，以及Word界面/问卷/AI历史修订均已写入对应模块；字段与导出解释见[数据库文件夹手册](04_pre_deploy/数据库文件夹手册.md)2026-10-10节。

## 目录结构

- `00_overview/`
  - 放项目级总体规格：产品目标、流程、变量、技术栈
- `01_frontend/`
  - 放前端相关规格：总体前端规则、页面布局、交互细则、组件规格
- `02_backend/`
  - 放后端相关规格：服务结构、接口方向、数据与状态相关设计
- `03_execution/`
  - 放执行与验收相关文档：实施计划、人工检查手册等
- `04_pre_deploy/`
  - 放上线前数据、存储、变量记录、导出包阅读等跨模块准备文档
- `05_server_deploy/`
  - 放服务器上线、Docker、域名、HTTPS、备份、运维与部署协作方式相关文档
- `06_resilience/`
  - 放断网、刷新、服务故障等韧性研究与实现记录；当前流程规则仍以 `APP_FLOW.md` 和执行 specs 为准

## 当前文件归类

### 00_overview
- `PRD.md`
- `APP_FLOW.md`
- `VARIABLES.md`
- `TECH_STACK.md`

### 01_frontend
- `FRONTEND_GUIDELINES.md`
- `A_B_WORKBENCH_UI.md`
- `AI_PANEL_SPEC.md`
- `SIDETASK_PANEL_SPEC.md`
- `TUTORIAL_SPEC.md`
- `WORKBENCH_REFINEMENT_MASTER.md`
  - 历史界面收口记录，不作为当前流程真相源

### 02_backend
- `BACKEND_STRUCTURE.md`
- `SIDETASK_REBUILD_SPEC.md`
- `VARIABLE_PERSISTENCE_SPEC.md`
- `admin材料库上传手册.md`

### 03_execution
- `IMPLEMENTATION_PLAN.md`
  - 历史实施计划，不作为当前状态真相源
- `CHECKLIST_MANUAL.md`
- `正式实验前全流程终审_20260906.md`：正式实验前全流程、线上极端情况、数据导出完整性与放行标准
- `实验条件与区组随机方案.md`：当前 A0-A8 九条件与实验局区组随机真相源
- `线上实验质量与行为监测方案.md`：正式工作段全屏、切屏、无效行为、掉线和 A/B 退出真相源
- `问卷流程方案.md`：V3.0 工作段回顾、最终问卷与支付确认
- `段前指导语方案.md`：三个正式工作段前的阅读材料流程
- `实验123计划.md`：已废弃，仅用于理解旧 session

### 04_pre_deploy
- `STORAGE_AND_IMPORT_SPEC.md`
  - 早期存储方案记录；当前生产存储以数据库手册和部署运行手册为准
- `变量记录与服务器导出方案.md`
- `变量实现自检表.md`
- `时间戳变量保存方案.md`
- `数据库文件夹手册.md`

### 05_server_deploy
- `README.md`
- `命令运行清单.md`
- `上线前工作指导.md`
- `部署运行手册.md`
- `HTTPS部署/HTTPS域名接入方案.md`
- `HTTPS部署/Nginx 服务器证书安装.md`：供应商通用参考，不作为本项目部署命令

### 06_resilience
- `RESILIENCE_20261028.md`：当前稳定性补丁、数据/恢复审计与60人容量测试边界；状态明确区分本地实现、数据库验证与生产发布。
- `CAPACITY_20261028.md`：10→30→60人生产负载、真实AI、网络路径、资源采样、数据及导出验收；最终容量结论及不能外推的边界。
- 日期命名的研究与实施记录；仅在处理韧性任务时按需读取

## 后续约定

1. `FRONTEND_GUIDELINES.md` 保持为前端总纲，不继续塞入过细页面实现。
2. 后续新增的 A/B 工作台、AI 面板、任务2区等细化规格，统一放入 `01_frontend/`；内部代码与历史文件可继续沿用 `SideTask` / “副线”命名。
3. 贴近代码实现的说明，优先放到对应 app 内部文档；跨模块共识仍回写到 `02_specs/`。
4. 重要结构调整要同步更新本 README 与 `03_tracking/progress.md`。
5. 变量记录、服务器导出、上线前存储结构等数据相关内容统一放入 `04_pre_deploy/`。
6. 服务器部署、域名 HTTPS、Docker、备份恢复、运维排障等上线运行内容统一放入 `05_server_deploy/`。
7. 新正式 session 只使用 `manual / formal` 两种入口；`ai_upgrade / side_reminder / coop_narrative / seven_condition_block_v1` 仅作历史兼容，不得覆盖 A0-A8 条件与线上质量快照。
