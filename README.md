# BetterIOT 边缘网关 Web 配置端

工业数据采集边缘网关 BetterIOT 的 Web 配置端与配套服务。用于查看采集链路的运行状态、维护设备与点位配置、核对本地缓存与上报情况，并可以通过内置的 MCP 服务与 AI 助手直接用自然语言查询或修改这台网关。界面支持中文 / English 双语切换。

- 主服务：.NET 8（`BetterIOT.Service`），同时提供 Web 接口、静态页面托管、MCP 服务与内置助手
- 前端：Vue 3 + Vite（`Front`），Hash 路由，无 UI 组件库依赖
- 数据：SQLite（`Data/iot.db`）缓存采集数据，`DriveConfig/*.json` 存放设备配置，`Config.json` 存放主服务参数

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [操作手册](docs/操作手册.md) | 7 个页面的逐项操作说明、字段含义、校验规则、典型流程与常见问题（含 16 张界面截图） |
| [部署说明](docs/部署说明.md) | 主服务与 Web 配置端的部署、端口、鉴权、开机自启、数据备份与恢复 |
| [MCP 评测报告](Front/tests/mcp/MCP-REPORT.md) | MCP 工具目录与意图路由的双语评测结果（中文 60000 条 + 英文 60000 条） |
| [测试报告](Front/tests/TEST-REPORT.md) | 50000 条测试计划的执行结果与用例明细 |

## 目录结构

```
BetterIOT/
├── BetterIOT.Service/          主服务（Web API + 静态托管 + MCP 服务 + 内置助手 + 采集状态与数据服务）
│   ├── Mcp/                    MCP 服务、工具目录、意图路由、工具执行、调用日志、助手本地回答
│   ├── Core/                   采集状态、数据缓存、MQTT / InfluxDB / UDP 发现、驱动进程管理
│   ├── Config/                 Config.json、设备配置类、LLM 配置（LlmProfile）
│   ├── LocalDB/                SQLite 数据访问
│   └── Web/                    HTTP 接口（/api/*）、事件缓冲、服务日志入库
├── BetterIOT.Common/           驱动侧与主服务共用的配置类与工具
├── Drive/                      各协议驱动（西门子 / 三菱 / 欧姆龙 / ModBusRTU / DLT645 / OPC UA / Haas CNC 等）
├── Front/                      Web 配置端
│   ├── src/i18n/               中英双语（语言状态、tr(zh,en) 双文案、Accept-Language）
│   ├── src/views/              总览 / 设备管理 / 点位配置 / 驱动与协议库 / 系统参数 / 数据与告警 / MCP 配置
│   ├── src/components/         图表、抽屉、确认框、事件时间线、内置 AI 助手悬浮面板
│   └── tests/                  测试计划、测试计划生成器、MCP 语料与评测器
├── dist/                       部署目录（主服务程序 + 前端静态文件 + Config.json + DriveConfig）
└── docs/                       文档与界面截图
```

## 主要功能

- **总览**：采集链路健康度、KPI 卡片、近 10 分钟上报速率图、未上报积压、驱动运行状态表、最近事件
- **设备管理**：设备列表与筛选、新增 / 编辑 / 删除设备、按协议动态生成连接参数表单、启停驱动、删除前检查本地数据
- **点位配置**：按协议切换点位表结构（Results / Commands / Tags / Nodes）、行内编辑、新增与删除、保存前校验、整份配置写回 `DriveConfig/{编号}.json`
- **驱动与协议库**：按品牌分组的 `DriveList.json` 清单，可直接以某个协议新建设备
- **系统参数**：MQTT 上报、InfluxDB 存储、UDP 设备发现、Web 接口与 API Key 的编辑与保存
- **数据与告警**：本地缓存数据查询（设备 / 关键字 / 未上报过滤、分页）、异常与事件时间线、驱动退避与重启统计
- **MCP 配置**：MCP 服务的启停与状态、接入参数（端口 / 路径 / 令牌 / 是否允许外部访问）、32 个工具的目录与参数说明、连通性自检、调用日志与保留天数；以及多套大模型（LLM）配置与内置 AI 助手
- **内置 AI 助手**：右下角悬浮对话面板，可拖动、可缩放。既可以让大模型带工具回答，也可以在不配模型时用「意图路由 + 直接调用工具 + 模板回答」的备用方式，两条路径用的是同一批工具与同一份配置
- **中英双语**：侧栏与顶栏的「中文 / EN」切换，默认跟随浏览器语言并记住选择；界面文案、页面标题、MCP 工具目录、助手回答、校验提示与语料评测全部双语

## 文档配图（界面实拍）

> 以下截图取自本地实例（14 台演示设备、真实本地缓存数据），与 `docs/操作手册.md` 中的编号一致。

总览与设备：

| 总览 | 设备列表 | 新增设备 | 校验错误 | 删除确认 |
| --- | --- | --- | --- | --- |
| ![总览页](docs/images/01-overview.png) | ![设备列表](docs/images/02-devices.png) | ![新增设备抽屉](docs/images/03-device-new.png) | ![校验错误提示](docs/images/04-device-invalid.png) | ![删除确认](docs/images/05-device-delete.png) |

点位、驱动与系统参数：

| 点位配置 | 新增点位行 | 驱动与协议库 | 系统参数 | 数据与告警 |
| --- | --- | --- | --- | --- |
| ![点位配置](docs/images/06-points.png) | ![新增点位行](docs/images/07-point-edit.png) | ![驱动与协议库](docs/images/08-drives.png) | ![系统参数](docs/images/09-settings.png) | ![数据与告警](docs/images/10-data.png) |

MCP 服务、大模型配置与内置助手：

| MCP 服务状态 | 工具目录（中文） | 大模型（LLM）配置 | 助手（中文 · 本地问答） | 助手（英文 · 英文回答） | 工具目录（English） |
| --- | --- | --- | --- | --- | --- |
| ![MCP 服务状态](docs/images/11-mcp-service.png) | ![MCP 工具目录](docs/images/12-mcp-tools.png) | ![LLM 多套配置](docs/images/13-llm-profiles.png) | ![内置助手中文](docs/images/14-assistant-zh.png) | ![内置助手英文](docs/images/15-assistant-en.png) | ![英文工具目录](docs/images/16-mcp-tools-en.png) |

## 数据链路

```
驱动进程（Drive/*）
  → 上报到主服务 /api/data（POST）
  → IOTDataService 写入本地 SQLite（Data/iot.db，表 iot_data，unsent 标记）
  → MqttService 订阅总线并上报 MQTT，成功后标记已上报
  → InfluxService 可选写入 InfluxDB
  → MCP 工具 / 内置助手 读取同一份状态与数据（与 Web 接口等价）
```

主服务同时负责驱动进程的生命周期：按设备的 `DriveType` 拉起 `Drive/{DriveType}/bin/.../DriveStart.exe`，每个设备一个独立进程，退出后按退避策略重启。

## 关键实现

| 位置 | 作用 |
| --- | --- |
| [BetterIOT.Service/Program.cs](BetterIOT.Service/Program.cs) | 服务装配、API Key 鉴权中间件、静态站点托管、事件缓冲 `Events` |
| [BetterIOT.Service/Web/ConfigApi.cs](BetterIOT.Service/Web/ConfigApi.cs) | 全部 `/api/*` 接口；`BuildDevice` 按 `DriveType` 选择配置类，未收录的协议回退到基类 |
| [BetterIOT.Service/Web/McpApi.cs](BetterIOT.Service/Web/McpApi.cs) | 主服务上的 MCP 控制端点：状态、启停、工具目录、连通性自检、调用日志、意图路由 |
| [BetterIOT.Service/Web/AssistantApi.cs](BetterIOT.Service/Web/AssistantApi.cs) | 内置助手：状态、LLM 多套配置保存与连通测试、大模型流式对话（SSE + 工具调用）、本地问答备用路径 |
| [BetterIOT.Service/Mcp/McpServerHostedService.cs](BetterIOT.Service/Mcp/McpServerHostedService.cs) | 独立端口上的 MCP 服务（JSON-RPC 2.0：`initialize` / `tools/list` / `tools/call` / `ping`）与运行时启停 |
| [BetterIOT.Service/Mcp/McpCatalog.cs](BetterIOT.Service/Mcp/McpCatalog.cs) | 32 个工具的中英双语定义与 `inputSchema`；`Localized(lang)` 按请求语言输出单语言副本 |
| [BetterIOT.Service/Mcp/McpRouter.cs](BetterIOT.Service/Mcp/McpRouter.cs) | 确定性意图路由：中文规则与英文规则两套（归一化、词元、规则打分、参数抽取），按提问语言分流 |
| [BetterIOT.Service/Mcp/McpTools.cs](BetterIOT.Service/Mcp/McpTools.cs) | 工具执行：读状态与数据、写配置、增删改设备与点位、启停驱动、清缓存 |
| [BetterIOT.Service/Mcp/AssistantAnswer.cs](BetterIOT.Service/Mcp/AssistantAnswer.cs) | 备用路径的模板化回答（32 个工具中英两份） |
| [BetterIOT.Service/Core/DriveStatusService.cs](BetterIOT.Service/Core/DriveStatusService.cs) | 驱动进程管理、心跳、退避与重启统计 |
| [BetterIOT.Service/Core/IOTDataService.cs](BetterIOT.Service/Core/IOTDataService.cs) | 本地缓存、未上报统计、按设备清理 |
| [Front/src/App.vue](Front/src/App.vue) | 页面骨架、服务状态栏、侧栏与顶栏的语言切换 |
| [Front/src/i18n/locale.js](Front/src/i18n/locale.js) | 语言状态、`tr(zh, en)` 双文案、浏览器语言探测、`Accept-Language` |
| [Front/src/domain/pointSchema.js](Front/src/domain/pointSchema.js) | 各协议的点位表结构与校验规则（列定义随语言取值） |
| [Front/src/components/AssistantWidget.vue](Front/src/components/AssistantWidget.vue) | 助手悬浮球与对话面板（可拖动 / 可缩放、模型与备用两种模式） |

## Web 接口一览

所有接口都在主服务上，路径前缀 `/api`。带 `*` 的接口在配置了 `WebApiKey` 时需要请求头 `X-API-Key`。

### 状态与数据

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/status` * | 主服务与驱动状态、MQTT / InfluxDB / UDP 开关、缓存统计 |
| GET | `/api/devices` * | 设备配置与运行状态合并结果 |
| GET | `/api/devices/{code}` * | 单台设备的完整配置（含点位） |
| GET | `/api/points` * | 全部设备的点位汇总 |
| GET | `/api/data` * | 本地缓存数据，支持 `code` / `search` / `unsent` / `limit` |
| POST | `/api/data` | 驱动上报入口 |
| GET | `/api/cache/stats` * | 本地缓存积压统计 |
| GET | `/api/events` * | 异常与事件列表 |
| GET | `/api/drives` * | 驱动与协议库清单 |

### 配置写入

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PUT | `/api/config` * | 保存主服务参数（MQTT / InfluxDB / UDP / Web） |
| PUT | `/api/devices/{code}` * | 保存设备配置（含点位），保存后自动重启该驱动 |
| DELETE | `/api/devices/{code}` * | 删除设备配置并停止驱动 |
| POST | `/api/devices/{code}/start` * | 启动驱动 |
| POST | `/api/devices/{code}/stop` * | 停止驱动 |
| POST | `/api/devices/{code}/points` * | 新增点位 |
| PUT | `/api/devices/{code}/points/{index}` * | 修改指定点位 |
| DELETE | `/api/devices/{code}/points/{index}` * | 删除指定点位 |
| POST | `/api/cache/clear` * | 清理本地缓存（全部 / 指定设备 / 已上报） |

### MCP 服务

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/mcp/status` * | MCP 运行状态、端口、路径、工具数量、是否需要令牌 |
| GET | `/api/mcp/tools` * | 工具目录（按请求语言返回中文或英文） |
| POST | `/api/mcp/control` * | 启动 / 停止 MCP，修改端口、路径、令牌、外部访问、日志保留天数 |
| POST | `/api/mcp/test` * | 真的向 MCP 发一次 `tools/list` 自检，返回状态码、延迟与工具数 |
| GET | `/api/mcp/logs` * | 读取 MCP 调用日志（按天一个文件，可设保留天数） |
| POST | `/api/mcp/route` * | 单条提问的意图路由结果（top-k 候选与抽取的参数） |
| POST | `/api/mcp/route/batch` * | 批量意图路由，供语料评测使用 |

MCP 本体在独立端口（默认 `5081`，路径 `/mcp`），协议为 JSON-RPC 2.0，方法与主服务接口等价，可用 HTTP 复现。

### 内置 AI 助手

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/assistant/status` * | 助手是否可用、当前生效的模型、超时、问候语与建议问题（按请求语言） |
| POST | `/api/assistant/llm/save` * | 保存多套 LLM 配置与生效选择，立即生效，不需要重启服务 |
| POST | `/api/assistant/llm/test` * | 测试某套模型连通性，返回延迟或超时/失败原因 |
| POST | `/api/assistant/chat` * | 大模型流式对话（SSE），模型可调用本项目的 MCP 工具，最多 4 轮 |
| POST | `/api/assistant/ask` * | 备用方式：不调用大模型，意图路由 + 直接调用工具 + 模板化回答 |

## 中英双语说明

- 界面语言：默认跟随浏览器（`navigator.language`），可在侧栏「界面语言」或顶栏的「中文 / EN」手动切换，选择保存在浏览器 `localStorage`（键 `betteriot.lang`），并同步 `<html lang>` 与浏览器标签标题。
- 请求语言：前端每个请求都带 `Accept-Language`（`zh-CN` 或 `en-US`）。后端 `McpCatalog.RequestLang` 也支持 `?lang=en` 覆盖。
- 后端按语言返回：MCP 工具目录与 `tools/list`、助手的问候语与建议问题、工具执行结果与校验错误、本地问答的回答文本、运行事件文本。
- 助手回答语言：由提问语言决定 —— SystemPrompt 要求「用用户提问所用的语言回答」；备用路径的模板回答按界面语言。
- 意图路由语言：由提问文本决定 —— 含中日韩字符走中文规则，否则走英文规则，两套规则与参数抽取互不影响。
- 不随界面语言变化的内容：设备备注、台账名称等大模型之外的用户数据；驱动与服务自身的运行日志原文。

## 开发与测试

```powershell
# 主服务
dotnet build BetterIOT.Service/BetterIOT.Service.csproj -c Release
dotnet run --project BetterIOT.Service/BetterIOT.Service.csproj -c Release

# Web 配置端
cd Front
npm install
npm run dev
npm run build

# 生成 / 更新测试计划
node Front/tests/plans/generate-plans.mjs

# 运行全部测试（接口契约 + 界面计划 + 纯函数 + 双语界面检查）
cd Front
npm test
npm run report

# MCP 语料生成与双语评测（需要先运行主服务）
node Front/tests/mcp/generate-questions.mjs
node Front/tests/mcp/validate-mcp.mjs
```

测试覆盖：

| 套件 | 规模 | 说明 |
| --- | --- | --- |
| 接口契约（真实后端） | 1500 条 | 直接请求运行中的主服务，覆盖读写接口与完整生命周期 |
| 界面测试计划 | 48500 条 | 在 jsdom 中挂载真实界面，覆盖渲染、筛选、表单矩阵、抽屉与保存 |
| 纯函数测试 | 350 条 | 格式化、点位表结构、校验规则、配置文件构造 |
| 双语界面检查 | 3 条 | 逐元素对比中/英文界面骨架：中文含汉字的界面骨架在英文下必须无汉字；语言持久化；后端文本按请求语言返回 |
| 合计 | **50000 条测试计划 / 64 个测试用例** | 当前全部通过，明细见 [测试报告](Front/tests/TEST-REPORT.md) |
| MCP 语料评测 | 中文 60000 条 + 英文 60000 条 | Top-1 / Top-3 / Top-5 召回、工具+参数准确率、参数抽取、真实调用回读校验，当前均为 100%，明细见 [MCP 评测报告](Front/tests/mcp/MCP-REPORT.md) |

测试计划由 `Front/tests/plans/generate-plans.mjs` 生成到 `test-plan.json`，`npm test` 会执行这些计划，`npm run report` 生成 `TEST-REPORT.md`。MCP 语料由 `Front/tests/mcp/generate-questions.mjs` 生成（`mcp-questions.json` 中文、`mcp-questions-en.json` 英文），`validate-mcp.mjs` 对运行中的服务做评测并生成 `MCP-REPORT.md`。

## 当前状态

- 主服务与 Web 配置端已在本机跑通，接口与页面均可用。
- MCP 服务默认监听 `5081`，32 个工具（14 读 / 18 写），双语语料评测各项 100%。
- 内置助手已配置多套 LLM（本地 Ollama 与远端模型），支持每套独立的访问超时（5-600 秒），并可在没有模型时走备用路径。
- 界面中英双语已全链路验证：7 个界面、MCP 工具目录、助手问答、校验提示与页面标题。
- 部署方式见 [部署说明](docs/部署说明.md)。
