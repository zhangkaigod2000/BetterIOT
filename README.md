# BetterIOT

面向工业现场的设备数据采集系统，运行在边缘计算设备上（ARM / x86，Windows / Ubuntu）。
采集程序用 C#（.NET 8）编写，通过 MQTT 对外通讯，可写入 InfluxDB 等时序库，并用 Grafana 做看板。

- **一个设备一个驱动进程**：单个设备断线、协议异常只会重启该设备的驱动，不影响其它设备。
- **断网续传**：采集数据先落本地缓存 `iot.db`（LiteDB），MQTT 恢复后按序补发。
- **内置 Web 配置端**：主服务自带 Vue 3 配置界面与 REST 接口，现场不需要额外组态软件。
- **45 个协议驱动 / 12 个品牌**：西门子、三菱、欧姆龙、基恩士、松下、LSIS、永宏、富士、AllenBradley、Haas CNC、ModBusRTU、DLT645、GB/T 26875.3 城市消防、OPC UA。

文档索引：

| 文档 | 内容 |
| --- | --- |
| [部署说明](docs/部署说明.md) | 环境要求、构建装配、目录结构、Config.json 参数、InfluxDB/MQTT 准备、Windows 服务与 systemd、端口与防火墙、升级备份、故障排查 |
| [操作手册](docs/操作手册.md) | Web 配置端 6 个页面的逐项操作说明（含软件截图）、字段规则、典型配置流程、常见问题 |
| [测试报告](Front/tests/TEST-REPORT.md) | 50000 条测试计划的执行结果与统计 |

---

## 界面预览

打开主服务监听地址即为配置端（默认 `http://127.0.0.1:5080/`）。

![总览](docs/images/01-overview.png)

六个页面：总览、设备管理、点位配置、驱动与协议库、系统参数、数据与告警。详见 [操作手册](docs/操作手册.md)。

---

## 数据链路

```mermaid
flowchart LR
  PLC[现场设备<br/>PLC / 仪表 / CNC / 电表] -->|S7 / MC / FINS / ModBus / DLT645 ...| DRV[驱动进程<br/>每设备一个]
  DRV -->|"NetMQ tcp://127.0.0.1:1200<br/>topic: data/output"| BUS[BusService<br/>内部总线 1200/1201]
  BUS --> CACHE[LiteDB 本地缓存<br/>iot.db]
  BUS --> WEB[Web 配置端<br/>/api/* + Vue 3]
  CACHE -->|每轮最多 500 行 / QoS2| MQTT[MQTT Broker<br/>Topic_IOTDATA]
  MQTT -->|订阅同一主题| INFLUX[InfluxService]
  INFLUX --> TSDB[(InfluxDB<br/>measurement: iotdata)]
  TSDB --> GRAFANA[Grafana 看板]
  HOST[上位机 / 中心平台] -->|"UDP 广播发现<br/>UdpListenPort 5097"| WEB
```

关键实现（源码位置）：

| 环节 | 实现 | 说明 |
| --- | --- | --- |
| 驱动拉起与守护 | [DriveStatusService.cs](BetterIOT.Service/Core/DriveStatusService.cs) | `dotnet <驱动目录>/<DriveStartFile> <设备配置绝对路径>`；心跳 1s 一次；异常退出按 1→2→4→8→16→30 秒退避重启 |
| 内部总线 | [BusService.cs](BetterIOT.Service/Core/BusService.cs) | NetMQ Proxy，1200 收 / 1201 发；topic：`data/output`、`cmd/input`、`config/change`、`ctrl/start`、`ctrl/stop` |
| 本地缓存 | [IotDb.cs](BetterIOT.Service/LocalDB/IotDb.cs) | 固定为程序目录下 `iot.db`，全进程单例；超过 200000 行时按时间丢弃最旧的未上报行 |
| MQTT 上报 | [MqttService.cs](BetterIOT.Service/Core/MqttService.cs) | 每轮取 500 行未上报数据，QoS2 发送，**只有发送成功才标记已上报**；间隔 1s |
| 时序库落库 | [InfluxService.cs](BetterIOT.Service/Core/InfluxService.cs) | 订阅同一 MQTT 主题，异步批写 `measurement=iotdata`，有界队列 200，失败不阻塞采集 |
| 网络发现 | [Udp_Discovery.cs](BetterIOT.Service/Core/Udp_Discovery.cs) | 收到 `服务器IP:端口:客户端IP` 时回复客户端 IP，供上位机批量纳管 |
| Web 接口 | [ConfigApi.cs](BetterIOT.Service/Web/ConfigApi.cs) | Minimal API，读写 Config.json / DriveConfig，启停驱动，查询状态、数据与事件 |
| 前端 | [Front/](Front/) | Vue 3 + vue-router（hash 路由）+ Vite，无 UI 框架依赖 |

---

## 支持的采集协议

`DriveList.json` 共 45 项驱动，按品牌分布（完整清单可在配置端「驱动与协议库」页查看，或 `GET /api/drives`）：

| 品牌 | 驱动数 | 代表协议 |
| --- | ---: | --- |
| Mitsubishi(三菱) | 13 | MELSEC MC 协议（二进制/ASCII）、MelsecR、A1E、Fx Links、UDP 变体 |
| Omron(欧姆龙) | 5 | FINS TCP / UDP / HostLink / HostLinkOverTCP、CipNet |
| Siemens(西门子) | 6 | S7Net（S1200/S1500/S200/S200Smart/S300/S400）、FetchWrite、MPI、PPI、PPIOverTcp、OPC UA |
| Keyence(基恩士) | 4 | MC_3E 二进制 / ASCII、Nano ASCII / SerialOverTcp |
| Panasonic(松下) | 3 | MC_3E 二进制、Mewtocol、MewtocolOverTcp |
| LSIS | 3 | XGBC net / netOverTcp、XGBFastEnet |
| AllenBradley | 2 | LogixTcp、MicroCip |
| FATEK(永宏) | 2 | ProgramOverTcp、ProgramPort |
| Fuji(富士) | 2 | SPB、SPBOverTcp |
| Haas(哈斯) | 1 | CNC 串口采集 |
| Other | 3 | ModBusRTU、DLT645（2007）、GBxfxy（GB/T 26875.3 城市消防报警传输） |
| Internal | 1 | `TestSimulator` 模拟驱动，用于验证完整链路 |

部分协议基于 [dathlin/HslCommunication](https://github.com/dathlin/HslCommunication) 实现。协议清单持续补充中。

---

## 快速开始

```powershell
# 0) 环境：.NET 8 SDK；构建前端需要 Node.js 18+
dotnet --version

# 1) 构建前端（Vue 3）
cd Front
npm install
npm run build
cd ..

# 2) 构建并装配运行目录 dist\（主服务 + 45 个驱动 + 配置 + wwwroot）
powershell -File .\deploy.ps1

# 3) 启动主服务
dotnet .\dist\BetterIOT.Service.dll
```

浏览器打开 <http://127.0.0.1:5080/> 即为配置端。

只想验证链路是否通，用仓库自带的模拟设备 `SIM001`（`TestSimulator` 驱动，不需要真实 PLC）：

```powershell
# 启动后看数据是否在流动
curl.exe "http://127.0.0.1:5080/api/status"
curl.exe "http://127.0.0.1:5080/api/data?limit=5"
```

完整部署步骤（含 MQTT / InfluxDB 准备、Linux 部署、开机自启、备份升级）见 [部署说明](docs/部署说明.md)。

---

## 运行期目录

`deploy.ps1` 装配出的 `dist\` 就是可独立拷贝到网关设备的运行目录：

```
dist\
  BetterIOT.Service.dll          主服务（含 Web 配置端）
  Config.json                    MQTT / InfluxDB / UDP 发现 / Web 参数
  DriveList.json                 DriveType -> 驱动目录 + 启动文件 + 配置类
  DriveConfig\<设备编号>.json     一个设备一个 json，文件名即 DriveCode
  Drive\<DrivePath>\*.dll        各协议驱动，由主服务按设备逐个拉起
  wwwroot\                       Vue 前端构建产物（存在时 / 返回配置端）
  iot.db                         本地缓存库（首次运行自动创建）
```

---

## Web 接口一览

所有 `/api/*` 请求：设置了 `WebApiKey` 时必须带 `X-API-Key`；请求体上限 64 KB。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/` | 配置端（存在 `wwwroot/index.html` 时返回 Vue 单页应用） |
| `GET` | `/legacy` | 内置回退配置页（无前端构建产物时 `/` 即为该页） |
| `GET` `PUT` | `/api/config` | 读取 / 保存 `Config.json`；`PUT` 按字段合并，只提交部分参数不会清空其它参数 |
| `GET` | `/api/drives` | 只读列出 `DriveList.json` 全部驱动（按品牌、驱动名排序） |
| `GET` | `/api/devices` | 设备列表（含 `Running` 与最后心跳时间） |
| `GET` | `/api/devices/{code}` | 单个设备配置原文（`DriveConfig/{code}.json`） |
| `PUT` | `/api/devices/{code}` | 新增或修改设备配置，保存后自动重启该设备的驱动 |
| `DELETE` | `/api/devices/{code}` | 删除配置并停止驱动（已采集的缓存数据不删除） |
| `POST` | `/api/devices/{code}/start` `/stop` | 启停指定设备的驱动进程；无可操作进程时返回 409 |
| `GET` | `/api/status` | 服务开关、运行中的驱动、心跳时间、缓存行数与待上报行数 |
| `GET` | `/api/data` | 最近采集的数据行；参数 `limit`(≤500) `code` `search` `unsent` |
| `GET` | `/api/events` | 运行事件（驱动退出与重启、MQTT/InfluxDB 状态、配置变更）；参数 `level=info|warn|error` `limit` |

设备编号规则：仅允许字母、数字、下划线、连字符（`^[A-Za-z0-9_-]+$`），且必须与 `DriveConfig` 文件名一致。

---

## 开发与测试

```powershell
# 前端独立开发（/api 代理到 127.0.0.1:5080）
cd Front; npm run dev          # http://127.0.0.1:5173

# 生成 50000 条测试计划（含测试目标与测试路径，页面操作占 52%）
npm run plan                   # 输出 Front/tests/plans/test-plan.json|csv|md

# 全量执行（需先启动 dist\BetterIOT.Service.dll，API 类测试打真实后端）
npm test                       # vitest：unit 22500 + ui 26000 + api 1500

# 汇总报告
npm run report                 # 输出 Front/tests/TEST-REPORT.md
```

最近一次执行结果：**50000 条计划全部执行，50000 通过，0 失败**，详见 [测试报告](Front/tests/TEST-REPORT.md)。

---

## 应用场景

![应用场景](微信图片_20200609132812.png)

边缘终端是先期开发的重点。数据上报到服务端后，由 MQTT 服务器监听全部数据，可写入 InfluxDB、TDengine 等时序库，使用 Grafana 快速布置看板。
中期将建立中心管理平台，对已接入的终端做统一的配置下发与管理，并在数据可视化上做所见即所得的定制界面。

疑问和意向联系邮箱：betteriot@126.com
