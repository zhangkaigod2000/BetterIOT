using Microsoft.AspNetCore.Http;
using System;
using System.Collections.Generic;

namespace BetterIOT.Service.Mcp
{
    /// <summary>
    /// MCP 工具定义
    /// </summary>
    public sealed class McpToolDef
    {
        public string name { get; set; }
        public string title { get; set; }
        public string description { get; set; }
        public string titleEn { get; set; }        // 英文标题
        public string descriptionEn { get; set; }  // 英文说明
        /// <summary>read = 只读取数据；write = 会改变网关的配置或运行状态</summary>
        public string kind { get; set; }
        public string group { get; set; }
        public string groupEn { get; set; }
        public Dictionary<string, object> inputSchema { get; set; }
    }

    /// <summary>
    /// BetterIOT 的 MCP 工具目录。
    ///
    /// 分成两类：
    /// - read：读取网关当前的真实状态（设备、点位、驱动库、采集数据、缓存积压、运行事件、主配置）；
    /// - write：直接操作软件（启停设备驱动、增删改设备与点位、改采集周期、改 MQTT/InfluxDB/UDP/Web 参数、
    ///   清理本地缓存、启停 MCP 自身）。
    /// 命名统一为「域.动作」，参数一律 snake_case，与 Web 配置端的 /api/* 一一对应，
    /// 因此任何一个工具都能用 HTTP 接口复现和验证。
    ///
    /// 目录本身是中英双语的：All 保留两份文本，界面与 MCP 服务通过 Localized(lang) 取用单语言版本。
    /// </summary>
    public static class McpCatalog
    {
        static Dictionary<string, object> Prop(string type, string desc, string descEn, List<string> enums = null, object def = null)
        {
            Dictionary<string, object> p = new Dictionary<string, object>
            {
                ["type"] = type,
                ["description"] = desc,
                ["descriptionEn"] = descEn
            };
            if (enums != null)
            {
                p["enum"] = enums;
            }
            if (def != null)
            {
                p["default"] = def;
            }
            return p;
        }

        static Dictionary<string, object> Obj(string desc, string descEn, Dictionary<string, object> props)
        {
            return new Dictionary<string, object>
            {
                ["type"] = "object",
                ["description"] = desc,
                ["descriptionEn"] = descEn,
                ["properties"] = props,
                ["additionalProperties"] = true
            };
        }

        static Dictionary<string, object> Arr(string desc, string descEn, Dictionary<string, object> items)
        {
            return new Dictionary<string, object>
            {
                ["type"] = "array",
                ["description"] = desc,
                ["descriptionEn"] = descEn,
                ["items"] = items
            };
        }

        static Dictionary<string, object> Schema(Dictionary<string, object> props, params string[] required)
        {
            Dictionary<string, object> s = new Dictionary<string, object>
            {
                ["type"] = "object",
                ["properties"] = props,
                ["additionalProperties"] = false
            };
            if (required != null && required.Length > 0)
            {
                s["required"] = new List<string>(required);
            }
            return s;
        }

        static McpToolDef Tool(string name, string title, string titleEn, string group, string kind, string description, string descriptionEn, Dictionary<string, object> schema)
        {
            return new McpToolDef { name = name, title = title, titleEn = titleEn, group = group, groupEn = GroupEn(group), kind = kind, description = description, descriptionEn = descriptionEn, inputSchema = schema };
        }

        /// <summary>工具分组的英文名（分组只有这几个固定取值，集中翻译一处即可）</summary>
        static string GroupEn(string group)
        {
            switch (group)
            {
                case "状态": return "Status";
                case "设备": return "Devices";
                case "点位": return "Data Points";
                case "驱动": return "Drivers";
                case "数据": return "Data";
                case "配置": return "Configuration";
                case "MCP": return "MCP";
                default: return group;
            }
        }

        /// <summary>lang 是否英文（en / en-US / en-GB 都算）</summary>
        public static bool IsEn(string lang)
        {
            return lang != null && lang.Trim().ToLowerInvariant().StartsWith("en");
        }

        /// <summary>
        /// 从 HTTP 请求里取语言：优先 ?lang= 参数，其次 Accept-Language 头（按 q 权重取最偏好的一项），
        /// 都没有则中文（保持既有 MCP 客户端的默认行为）。
        /// </summary>
        public static string RequestLang(HttpContext ctx)
        {
            if (ctx == null)
            {
                return "zh";
            }
            string query = ctx.Request.Query["lang"].ToString();
            if (string.IsNullOrWhiteSpace(query) == false)
            {
                return IsEn(query) ? "en" : "zh";
            }
            string header = ctx.Request.Headers["Accept-Language"].ToString();
            if (string.IsNullOrWhiteSpace(header))
            {
                return "zh";
            }
            string best = "";
            double bestQ = -1d;
            foreach (string part in header.Split(','))
            {
                string code = part.Trim();
                double q = 1d;
                int idx = code.IndexOf(";q=", StringComparison.OrdinalIgnoreCase);
                if (idx >= 0)
                {
                    if (double.TryParse(code.Substring(idx + 3), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out double parsed))
                    {
                        q = parsed;
                    }
                    code = code.Substring(0, idx).Trim();
                }
                if (code.Length == 0 || q <= bestQ)
                {
                    continue;
                }
                if (IsEn(code))
                {
                    best = "en";
                    bestQ = q;
                }
                else if (code.ToLowerInvariant().StartsWith("zh"))
                {
                    best = "zh";
                    bestQ = q;
                }
            }
            return best == "" ? "zh" : best;
        }

        public static readonly List<McpToolDef> All = Build();

        public static McpToolDef Find(string name)
        {
            return All.Find(n => n.name == name);
        }

        /// <summary>按语言返回一份工具目录：lang 以 en 开头返回英文，否则返回中文；返回的 schema 里只保留当前语言的 description。</summary>
        public static List<McpToolDef> Localized(string lang)
        {
            bool en = IsEn(lang);
            List<McpToolDef> list = new List<McpToolDef>();
            foreach (McpToolDef t in All)
            {
                list.Add(new McpToolDef
                {
                    name = t.name,
                    title = en ? t.titleEn : t.title,
                    titleEn = t.titleEn,
                    description = en ? t.descriptionEn : t.description,
                    descriptionEn = t.descriptionEn,
                    kind = t.kind,
                    group = en ? t.groupEn : t.group,
                    groupEn = t.groupEn,
                    inputSchema = LocalizeDict(t.inputSchema, en)
                });
            }
            return list;
        }

        static Dictionary<string, object> LocalizeDict(Dictionary<string, object> d, bool en)
        {
            Dictionary<string, object> r = new Dictionary<string, object>();
            if (d == null)
            {
                return r;
            }
            foreach (KeyValuePair<string, object> kv in d)
            {
                if (kv.Key == "descriptionEn")
                {
                    continue;
                }
                if (kv.Key == "description")
                {
                    object enText = d.ContainsKey("descriptionEn") ? d["descriptionEn"] : null;
                    r["description"] = en && enText != null ? enText : kv.Value;
                    continue;
                }
                r[kv.Key] = LocalizeValue(kv.Value, en);
            }
            return r;
        }

        static object LocalizeValue(object value, bool en)
        {
            Dictionary<string, object> dict = value as Dictionary<string, object>;
            if (dict != null)
            {
                return LocalizeDict(dict, en);
            }
            List<object> items = value as List<object>;
            if (items != null)
            {
                List<object> r = new List<object>();
                foreach (object v in items)
                {
                    r.Add(LocalizeValue(v, en));
                }
                return r;
            }
            return value;
        }

        static List<McpToolDef> Build()
        {
            List<McpToolDef> list = new List<McpToolDef>();

            //================ 只读：网关整体状态 ================
            list.Add(Tool("system.status", "网关运行状态", "Gateway Runtime Status", "状态", "read",
                "查看边缘网关当前的运行状态：正在运行的驱动进程、设备心跳时间、本地缓存与待上报数据条数、MQTT/InfluxDB/UDP 是否启用。回答「现在运行情况怎么样」「采集有没有在跑」类问题用这个工具。",
                "Shows the current runtime state of the edge gateway: running driver processes, device heartbeat times, local cache and unsent row counts, and whether MQTT/InfluxDB/UDP are enabled. Use this tool for questions such as \"how is it running now\" or \"is collection running\".",
                Schema(new Dictionary<string, object>())));

            list.Add(Tool("system.info", "项目与设备概览", "Project & Device Overview", "状态", "read",
                "查看这套采集项目的整体概况：设备数量、运行中的设备数量、采集点位总数、可用驱动/协议库数量、每台设备的点位数。回答「这个项目有多少设备」「一共配了多少点位」类问题用这个工具。",
                "Shows the overview of this collection project: device count, running device count, total number of data points, available driver/protocol libraries, and the data point count of each device. Use this tool for questions such as \"how many devices does this project have\" or \"how many points are configured in total\".",
                Schema(new Dictionary<string, object>())));

            list.Add(Tool("system.config", "主配置参数", "Main Configuration Parameters", "状态", "read",
                "读取 Config.json 的主配置：MQTT 服务器与端口、Topic、InfluxDB 地址/组织/桶、UDP 发现端口、Web 监听地址、API Key 与 MCP 参数。密码与 token 只返回是否已设置，不返回明文。",
                "Reads the main configuration of Config.json: MQTT server and port, topic, InfluxDB URL/organization/bucket, UDP discovery port, Web listen address, API key and MCP parameters. Passwords and tokens only report whether they are set, never in plain text.",
                Schema(new Dictionary<string, object>())));

            list.Add(Tool("cache.stats", "本地缓存积压", "Local Cache Backlog", "状态", "read",
                "查看本地缓存库（iot.db）的积压情况：缓存总条数、未上报条数、已上报条数，以及按设备统计的缓存行数。回答「数据有没有积压」「断网攒了多少数据」类问题用这个工具。",
                "Shows the backlog of the local cache database (iot.db): total cached rows, unsent rows, sent rows, and cached rows grouped by device. Use this tool for questions such as \"is data backing up\" or \"how much data was stored while offline\".",
                Schema(new Dictionary<string, object>())));

            //================ 只读：设备与点位 ================
            list.Add(Tool("device.list", "设备清单", "Device List", "设备", "read",
                "列出 DriveConfig 中配置的全部设备驱动：编号、协议类型、备注、采集周期、是否在运行、最后心跳。可按协议类型或只看运行中的设备过滤。",
                "Lists all device drivers configured in DriveConfig: code, protocol type, remark, cycle time, whether it is running, last heartbeat. Can be filtered by protocol type or limited to running devices.",
                Schema(new Dictionary<string, object>
                {
                    ["drive_type"] = Prop("string", "按协议类型过滤，例如 Siemens_PLC_S7Net、ModBusTCP", "Filter by protocol type, e.g. Siemens_PLC_S7Net, ModBusTCP"),
                    ["running_only"] = Prop("boolean", "true 时只返回正在运行的设备", "When true, only running devices are returned", null, false)
                })));

            list.Add(Tool("device.get", "单个设备完整配置", "Full Configuration of One Device", "设备", "read",
                "读取一台设备的完整配置文件（连接参数 + 全部点位）。回答「SIM001 是怎么配的」「这台设备的 IP/端口/串口参数是多少」类问题用这个工具。",
                "Reads the complete configuration file of a single device (connection parameters plus all data points). Use this tool for questions such as \"how is SIM001 configured\" or \"what are this device's IP/port/serial parameters\".",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号（DriveCode），例如 SIM001", "Device code (DriveCode), e.g. SIM001")
                }, "code")));

            list.Add(Tool("device.points", "设备点位清单", "Device Data Point List", "点位", "read",
                "列出一台设备配置的全部采集点位：名称、地址、单位、数据类型、长度、换算表达式。回答「这台设备有哪些点位」「TEMP01 是什么」类问题用这个工具。",
                "Lists all collection data points configured for a device: name, address, unit, data type, length, conversion expression. Use this tool for questions such as \"what points does this device have\" or \"what is TEMP01\".",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号（DriveCode）", "Device code (DriveCode)")
                }, "code")));

            list.Add(Tool("point.search", "跨设备点位检索", "Cross-Device Data Point Search", "点位", "read",
                "在所有设备的配置里按关键字检索点位（点位名称、地址或单位），返回命中的设备与点位。回答「哪个设备有温度点」「地址 DB1.0 是谁的点位」类问题用这个工具。",
                "Searches data points by keyword (point name, address or unit) across the configuration of all devices and returns the matching devices and points. Use this tool for questions such as \"which device has a temperature point\" or \"whose point is address DB1.0\".",
                Schema(new Dictionary<string, object>
                {
                    ["keyword"] = Prop("string", "点位名称或地址的关键字，例如 温度、TEMP01、DB1", "Keyword of a point name or address, e.g. 温度, TEMP01, DB1"),
                    ["unit"] = Prop("string", "按单位过滤，例如 C、MPa、kWh", "Filter by unit, e.g. C, MPa, kWh"),
                    ["code"] = Prop("string", "限定在某一台设备内检索", "Restrict the search to a single device")
                })));

            list.Add(Tool("drive.list", "驱动与协议库清单", "Driver & Protocol Library List", "驱动", "read",
                "列出 DriveList.json 中可用的驱动/协议库：品牌、名称、DriveType 标识、版本、说明。回答「支持哪些 PLC」「有没有 Modbus 驱动」类问题用这个工具。",
                "Lists the drivers/protocol libraries available in DriveList.json: brand, name, DriveType identifier, version, description. Use this tool for questions such as \"which PLCs are supported\" or \"is there a Modbus driver\".",
                Schema(new Dictionary<string, object>
                {
                    ["keyword"] = Prop("string", "按品牌、名称或 DriveType 过滤，例如 西门子、ModBus", "Filter by brand, name or DriveType, e.g. 西门子, ModBus"),
                    ["brand"] = Prop("string", "按品牌过滤，例如 Siemens、Omron", "Filter by brand, e.g. Siemens, Omron")
                })));

            //================ 只读：采集数据与事件 ================
            list.Add(Tool("data.recent", "最近采集的数据", "Recently Collected Data", "数据", "read",
                "从本地缓存读取最近采集到的数据行（设备编号、点位名、点位地址、数值、单位、时间、是否已上报）。回答「现在温度是多少」「最近采到的数据」「SIM001 的最新值」类问题用这个工具。",
                "Reads the most recently collected data rows from the local cache (device code, point name, point address, value, unit, timestamp, whether reported). Use this tool for questions such as \"what is the temperature now\", \"the latest collected data\" or \"the latest value of SIM001\".",
                Schema(new Dictionary<string, object>
                {
                    ["limit"] = Prop("integer", "返回条数，默认 20，最大 500", "Number of rows to return, default 20, maximum 500", null, 20),
                    ["code"] = Prop("string", "只看某一台设备", "Only look at a single device"),
                    ["search"] = Prop("string", "按点位名称或地址搜索", "Search by point name or address"),
                    ["unsent"] = Prop("boolean", "true 只看未上报的行，false 只看已上报的行，不传为全部", "true = only unsent rows, false = only reported rows, omitted = all")
                })));

            list.Add(Tool("data.summary", "按设备的数据统计", "Data Statistics by Device", "数据", "read",
                "统计每台设备在本地缓存中的数据条数、最新一条数据的时间与数值样例。回答「哪台设备没有数据」「各设备采了多少条」类问题用这个工具。",
                "Counts the cached data rows of each device together with the timestamp and a sample value of its latest row. Use this tool for questions such as \"which device has no data\" or \"how many rows did each device collect\".",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "只统计某一台设备", "Only summarize a single device")
                })));

            list.Add(Tool("events.list", "运行事件与告警", "Runtime Events & Alarms", "数据", "read",
                "读取服务运行事件（驱动进程退出与重启退避、MQTT 重连、InfluxDB 写入失败、配置保存与设备启停）。回答「有没有报错」「为什么驱动退出了」「刚才做了什么操作」类问题用这个工具。",
                "Reads service runtime events (driver process exits and restart backoff, MQTT reconnects, InfluxDB write failures, configuration saves and device start/stop). Use this tool for questions such as \"are there errors\", \"why did the driver exit\" or \"what operation was just performed\".",
                Schema(new Dictionary<string, object>
                {
                    ["level"] = Prop("string", "事件级别过滤", "Filter by event level", new List<string> { "all", "info", "warn", "error" }, "all"),
                    ["limit"] = Prop("integer", "返回条数，默认 50，最大 500", "Number of rows to return, default 50, maximum 500", null, 50)
                })));

            list.Add(Tool("mcp.status", "MCP 服务状态", "MCP Service Status", "MCP", "read",
                "查看 MCP 服务自身的状态：是否启用、是否在监听、端口与路径、可用工具数量、是否需要令牌。回答「MCP 开了没有」「MCP 端口是多少」类问题用这个工具。",
                "Shows the state of the MCP service itself: whether it is enabled and listening, its port and path, the number of available tools, and whether a token is required. Use this tool for questions such as \"is MCP running\" or \"what is the MCP port\".",
                Schema(new Dictionary<string, object>())));

            list.Add(Tool("assistant.route", "意图与工具推荐", "Intent & Tool Routing", "MCP", "read",
                "给一句用户问题，返回应当调用的工具候选（top1 与 top3）、从问题中提取出的参数与判定理由。用于把自然语言请求路由到具体工具。",
                "Given a user question, returns the candidate tools that should be called (top1 and top3), the parameters extracted from the question, and the reasoning. Used to route natural-language requests to concrete tools.",
                Schema(new Dictionary<string, object>
                {
                    ["question"] = Prop("string", "用户的原始问题", "The user's original question"),
                    ["top_k"] = Prop("integer", "返回候选数量，默认 3，最大 10", "Number of candidates to return, default 3, maximum 10", null, 3)
                }, "question")));

            //================ 写操作：设备驱动 ================
            list.Add(Tool("device.start", "启动设备驱动", "Start Device Driver", "设备", "write",
                "启动（或重启）一台设备的采集驱动进程。参数：code。返回是否已启动与该设备当前状态。",
                "Starts (or restarts) the collection driver process of a device. Parameters: code. Returns whether it started and the current state of that device.",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号（DriveCode）", "Device code (DriveCode)")
                }, "code")));

            list.Add(Tool("device.stop", "停止设备驱动", "Stop Device Driver", "设备", "write",
                "停止一台设备的采集驱动进程，停止后不会被心跳自动拉起。参数：code。",
                "Stops the collection driver process of a device; once stopped it is not brought back up by the heartbeat. Parameters: code.",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号（DriveCode）", "Device code (DriveCode)")
                }, "code")));

            list.Add(Tool("device.restart", "重启设备驱动", "Restart Device Driver", "设备", "write",
                "重启一台设备的采集驱动进程（先停止再启动），用于让配置生效或恢复异常退出的驱动。参数：code。",
                "Restarts the collection driver process of a device (stop then start), used to make configuration changes take effect or to recover a driver that exited abnormally. Parameters: code.",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号（DriveCode）", "Device code (DriveCode)")
                }, "code")));

            list.Add(Tool("device.create", "新增设备", "Create Device", "设备", "write",
                "新增一台设备驱动：指定编号、协议类型（必须来自 drive.list）、备注、采集周期与点位。参数：code、drive_type、remark、cycle_time、points（点位数组，字段随协议不同）。",
                "Creates a device driver: code, protocol type (must come from drive.list), remark, cycle time and data points. Parameters: code, drive_type, remark, cycle_time, points (array of data points; the fields depend on the protocol).",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "新设备编号，只允许字母数字、下划线和连字符", "New device code; only letters, digits, underscore and hyphen are allowed"),
                    ["drive_type"] = Prop("string", "协议类型标识，必须存在于 DriveList.json，例如 TestSimulator", "Protocol type identifier that must exist in DriveList.json, e.g. TestSimulator"),
                    ["remark"] = Prop("string", "设备备注/描述", "Device remark / description"),
                    ["cycle_time"] = Prop("integer", "采集周期毫秒，最小 100，默认 1000", "Collection cycle time in milliseconds, minimum 100, default 1000", null, 1000),
                    ["points"] = Prop("array", "点位数组；模拟驱动用 name/address/unit/min/max/decimals，S7 用 name/db/start/len/data_type/format/address/unit，Modbus 用 addr/start_r/read_len/results", "Array of data points; the simulator driver uses name/address/unit/min/max/decimals, S7 uses name/db/start/len/data_type/format/address/unit, Modbus uses addr/start_r/read_len/results", null, null)
                }, "code", "drive_type")));

            list.Add(Tool("device.update", "修改设备配置", "Update Device Configuration", "设备", "write",
                "修改一台设备的连接参数或备注（IP、端口、PLCModel、串口、波特率、CycleTime、ReMark 等），只提交要改的字段，未提交的点位保持不变。参数：code + patch 对象。",
                "Changes the connection parameters or remark of a device (IP, port, PLCModel, serial port, baud rate, CycleTime, ReMark, etc.). Only the submitted fields are changed and unsubmitted data points stay unchanged. Parameters: code + patch object.",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号", "Device code"),
                    ["patch"] = Obj("要修改的字段", "The fields to change", new Dictionary<string, object>
                    {
                        ["IP"] = Prop("string", "设备 IP 地址", "Device IP address"),
                        ["Port"] = Prop("integer", "设备端口", "Device port"),
                        ["ReMark"] = Prop("string", "备注", "Remark"),
                        ["CycleTime"] = Prop("integer", "采集周期毫秒", "Collection cycle time in milliseconds"),
                        ["PLCModel"] = Prop("string", "PLC 型号", "PLC model"),
                        ["PortName"] = Prop("string", "串口名", "Serial port name"),
                        ["BaudRate"] = Prop("integer", "波特率", "Baud rate")
                    })
                }, "code", "patch")));

            list.Add(Tool("device.delete", "删除设备", "Delete Device", "设备", "write",
                "删除一台设备的配置文件并停止它的驱动进程。参数：code。",
                "Deletes a device's configuration file and stops its driver process. Parameters: code.",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号", "Device code")
                }, "code")));

            list.Add(Tool("device.cycle.set", "修改采集周期", "Change Collection Cycle Time", "设备", "write",
                "修改一台设备的采集周期（毫秒），保存后驱动自动重启。参数：code、cycle_time。回答「把 SIM001 的采集周期改成 2000 毫秒」类请求用这个工具。",
                "Changes the collection cycle time (milliseconds) of a device; the driver restarts automatically after saving. Parameters: code, cycle_time. Use this tool for requests such as \"set the cycle time of SIM001 to 2000 ms\".",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号", "Device code"),
                    ["cycle_time"] = Prop("integer", "采集周期毫秒，最小 100", "Collection cycle time in milliseconds, minimum 100")
                }, "code", "cycle_time")));

            //================ 写操作：点位 ================
            list.Add(Tool("point.add", "新增采集点位", "Add Data Point", "点位", "write",
                "给一台设备新增一个采集点位。参数：code + point（name、address、unit，以及协议相关字段：模拟驱动 min/max/decimals；S7 db/start/len/data_type/format；Modbus addr/start_r/read_len）。",
                "Adds a collection data point to a device. Parameters: code + point (name, address, unit, plus protocol-specific fields: simulator driver min/max/decimals; S7 db/start/len/data_type/format; Modbus addr/start_r/read_len).",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号", "Device code"),
                    ["point"] = Obj("点位内容", "The data point content", new Dictionary<string, object>
                    {
                        ["name"] = Prop("string", "点位名称", "Point name"),
                        ["address"] = Prop("string", "点位地址（唯一标识），例如 TEMP02、DB2.0", "Point address (unique identifier), e.g. TEMP02, DB2.0"),
                        ["unit"] = Prop("string", "单位", "Unit"),
                        ["min"] = Prop("number", "模拟驱动取值下限", "Lower value limit for the simulator driver"),
                        ["max"] = Prop("number", "模拟驱动取值上限", "Upper value limit for the simulator driver"),
                        ["decimals"] = Prop("integer", "小数位数", "Number of decimal places"),
                        ["db"] = Prop("string", "S7 数据块", "S7 data block"),
                        ["start"] = Prop("string", "起始偏移", "Starting offset"),
                        ["len"] = Prop("integer", "读取长度", "Read length"),
                        ["data_type"] = Prop("string", "数据类型，例如 FLOAT/INT/SHORT", "Data type, e.g. FLOAT/INT/SHORT"),
                        ["format"] = Prop("string", "格式化，例如 F2", "Output format, e.g. F2")
                    })
                }, "code", "point")));

            list.Add(Tool("point.update", "修改采集点位", "Update Data Point", "点位", "write",
                "按点位地址修改一个已存在点位的属性（名称、单位、量程、数据类型等）。参数：code、address、changes。",
                "Changes the attributes of an existing data point (name, unit, range, data type, etc.) addressed by its point address. Parameters: code, address, changes.",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号", "Device code"),
                    ["address"] = Prop("string", "要修改的点位地址", "Address of the point to change"),
                    ["changes"] = Obj("要修改的字段", "The fields to change", new Dictionary<string, object>())
                }, "code", "address", "changes")));

            list.Add(Tool("point.remove", "删除采集点位", "Delete Data Point", "点位", "write",
                "按点位地址删除一个点位。参数：code、address。",
                "Deletes a data point by its point address. Parameters: code, address.",
                Schema(new Dictionary<string, object>
                {
                    ["code"] = Prop("string", "设备编号", "Device code"),
                    ["address"] = Prop("string", "要删除的点位地址", "Address of the point to delete")
                }, "code", "address")));

            //================ 写操作：主配置 ================
            list.Add(Tool("config.update", "修改主配置", "Update Main Configuration", "配置", "write",
                "修改 Config.json 的任意参数（只提交要改的字段，其余保持不变）。回答「把 MQTT 打开」「改一下上报 Topic」类请求时可用；更具体的场景优先用 mqtt.set / influx.set / udp.set / web.set。",
                "Changes any parameter of Config.json (only the submitted fields are changed, the rest stay unchanged). Usable for requests such as \"turn MQTT on\" or \"change the report topic\"; for more specific scenarios prefer mqtt.set / influx.set / udp.set / web.set.",
                Schema(new Dictionary<string, object>
                {
                    ["patch"] = Obj("要修改的配置字段", "The configuration fields to change", new Dictionary<string, object>())
                }, "patch")));

            list.Add(Tool("mqtt.set", "配置 MQTT 上报", "Configure MQTT Reporting", "配置", "write",
                "开启/关闭 MQTT 上报，或修改 MQTT 服务器地址、端口、账号、密码、ClientId、上报 Topic。参数：enable、server、port、user、password、client_id、topic。",
                "Enables or disables MQTT reporting, or changes the MQTT server address, port, user, password, ClientId and report topic. Parameters: enable, server, port, user, password, client_id, topic.",
                Schema(new Dictionary<string, object>
                {
                    ["enable"] = Prop("boolean", "是否启用 MQTT 上报", "Whether to enable MQTT reporting"),
                    ["server"] = Prop("string", "MQTT 服务器地址", "MQTT server address"),
                    ["port"] = Prop("integer", "MQTT 端口，例如 1883", "MQTT port, e.g. 1883"),
                    ["user"] = Prop("string", "用户名", "User name"),
                    ["password"] = Prop("string", "密码", "Password"),
                    ["client_id"] = Prop("string", "ClientId", "ClientId"),
                    ["topic"] = Prop("string", "上报 Topic", "Report topic")
                })));

            list.Add(Tool("influx.set", "配置 InfluxDB 落库", "Configure InfluxDB Storage", "配置", "write",
                "开启/关闭 InfluxDB 落库，或修改 InfluxDB 地址、token、组织、桶名。参数：enable、url、token、org、bucket。",
                "Enables or disables writing to InfluxDB, or changes the InfluxDB URL, token, organization and bucket. Parameters: enable, url, token, org, bucket.",
                Schema(new Dictionary<string, object>
                {
                    ["enable"] = Prop("boolean", "是否启用 InfluxDB 落库", "Whether to enable InfluxDB storage"),
                    ["url"] = Prop("string", "InfluxDB 地址，例如 http://127.0.0.1:8086", "InfluxDB URL, e.g. http://127.0.0.1:8086"),
                    ["token"] = Prop("string", "InfluxDB API token", "InfluxDB API token"),
                    ["org"] = Prop("string", "组织名", "Organization name"),
                    ["bucket"] = Prop("string", "桶名", "Bucket name")
                })));

            list.Add(Tool("udp.set", "配置 UDP 网络发现", "Configure UDP Network Discovery", "配置", "write",
                "开启/关闭 UDP 网络发现服务，或修改监听端口。参数：enable、port。",
                "Enables or disables the UDP network discovery service, or changes its listen port. Parameters: enable, port.",
                Schema(new Dictionary<string, object>
                {
                    ["enable"] = Prop("boolean", "是否启用 UDP 发现", "Whether to enable UDP discovery"),
                    ["port"] = Prop("integer", "UDP 监听端口，0-65535", "UDP listen port, 0-65535")
                })));

            list.Add(Tool("web.set", "配置 Web 配置端", "Configure Web Console", "配置", "write",
                "修改 Web 配置端监听地址或访问密钥（X-API-Key）。参数：url、api_key、clear_api_key（true 表示取消密钥校验）。",
                "Changes the listen address or access key (X-API-Key) of the Web configuration console. Parameters: url, api_key, clear_api_key (true removes the key check).",
                Schema(new Dictionary<string, object>
                {
                    ["url"] = Prop("string", "监听地址，例如 http://0.0.0.0:5080", "Listen address, e.g. http://0.0.0.0:5080"),
                    ["api_key"] = Prop("string", "访问密钥", "Access key"),
                    ["clear_api_key"] = Prop("boolean", "true 时清空密钥，取消鉴权", "When true the key is cleared and authentication is disabled")
                })));

            list.Add(Tool("cache.clear", "清理本地缓存", "Clear Local Cache", "数据", "write",
                "清理本地缓存库：scope=sended 删除已上报的数据；scope=oldest_unsent 按时间丢弃最旧的未上报数据（需要 count）。回答「清一下已经上报的数据」类请求用这个工具。",
                "Clears the local cache database: scope=sended deletes already reported rows; scope=oldest_unsent discards the oldest unsent rows by time (count is required). Use this tool for requests such as \"clean up the data that has already been reported\".",
                Schema(new Dictionary<string, object>
                {
                    ["scope"] = Prop("string", "清理范围", "Clear scope", new List<string> { "sended", "oldest_unsent" }, "sended"),
                    ["count"] = Prop("integer", "oldest_unsent 时删除的条数，默认 100", "Number of rows to delete for oldest_unsent, default 100", null, 100)
                })));

            //================ 写操作：MCP 自身 ================
            list.Add(Tool("mcp.start", "启动 MCP 服务", "Start MCP Service", "MCP", "write",
                "启动 MCP 服务（可同时修改端口/路径/令牌）。返回启动后的状态与工具数量。回答「把 MCP 打开」类请求用这个工具。",
                "Starts the MCP service (optionally changing the port/path/token). Returns the state after startup and the tool count. Use this tool for requests such as \"turn MCP on\".",
                Schema(new Dictionary<string, object>
                {
                    ["port"] = Prop("integer", "MCP 监听端口，1024-65535，不能与 Web 端口相同", "MCP listen port, 1024-65535, must not be the same as the Web port"),
                    ["path"] = Prop("string", "JSON-RPC 路径，默认 /mcp", "JSON-RPC path, default /mcp"),
                    ["token"] = Prop("string", "访问令牌；不传则保持当前值", "Access token; omitted keeps the current value")
                })));

            list.Add(Tool("mcp.stop", "停止 MCP 服务", "Stop MCP Service", "MCP", "write",
                "停止 MCP 服务并释放端口，主服务与采集驱动不受影响。回答「把 MCP 关掉」类请求用这个工具。",
                "Stops the MCP service and releases its port; the main service and the collection drivers are unaffected. Use this tool for requests such as \"turn MCP off\".",
                Schema(new Dictionary<string, object>())));

            return list;
        }
    }
}
