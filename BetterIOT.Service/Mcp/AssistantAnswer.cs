using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json;

namespace BetterIOT.Service.Mcp
{
    /// <summary>
    /// 把 MCP 工具的返回结果写成一段中文或英文回答（内置助手的「本地方式」用）。
    /// 这里不调用大模型：结论完全来自工具真实返回，因此同样的问题在同一台网关上会得到同样的回答。
    /// lang 以 en 开头（大小写不敏感）走英文模板，否则走中文模板。
    /// </summary>
    public static class AssistantAnswer
    {
        const int ListCap = 8;

        public static string Build(string tool, McpResult r, Dictionary<string, JsonElement> args, string lang = "zh")
        {
            if (r == null)
            {
                return Lang(lang, "没有这个工具：" + tool, "No such tool: " + tool);
            }
            if (r.ok == false)
            {
                return Lang(lang,
                    "这个操作没有完成：" + (string.IsNullOrEmpty(r.message) ? "工具返回失败" : r.message),
                    "This operation did not complete: " + (string.IsNullOrEmpty(r.message) ? "the tool returned a failure" : r.message));
            }

            JsonDocument doc = null;
            try
            {
                doc = JsonDocument.Parse(JsonSerializer.Serialize(r.data));
            }
            catch
            {
                return Lang(lang,
                    string.IsNullOrEmpty(r.message) ? "已完成。" : r.message,
                    string.IsNullOrEmpty(r.message) ? "Done." : r.message);
            }

            JsonElement d = doc.RootElement;
            StringBuilder sb = new StringBuilder();
            switch (tool)
            {
                case "system.status": SystemStatus(d, sb, lang); break;
                case "system.info": SystemInfo(d, sb, lang); break;
                case "system.config": SystemConfig(d, sb, lang); break;
                case "cache.stats": CacheStats(d, sb, lang); break;
                case "device.list": DeviceList(d, sb, args, lang); break;
                case "device.get": DeviceGet(d, sb, lang); break;
                case "device.points": DevicePoints(d, sb, lang); break;
                case "point.search": PointSearch(d, sb, lang); break;
                case "drive.list": DriveList(d, sb, lang); break;
                case "data.recent": DataRecent(d, sb, lang); break;
                case "data.summary": DataSummary(d, sb, lang); break;
                case "events.list": EventsList(d, sb, lang); break;
                case "mcp.status": McpStatus(d, sb, lang); break;
                case "assistant.route": Route(d, sb, lang); break;
                case "device.start": DeviceSwitch(d, sb, "启动", "Started", lang); break;
                case "device.stop": DeviceSwitch(d, sb, "停止", "Stopped", lang); break;
                case "device.restart": DeviceSwitch(d, sb, "重启", "Restarted", lang); break;
                case "device.cycle.set": CycleSet(d, sb, lang); break;
                case "device.create": DeviceChanged(d, sb, "已添加设备", "Device added", lang); break;
                case "device.update": DeviceChanged(d, sb, "已修改设备配置", "Device configuration updated", lang); break;
                case "device.delete": Deleted(d, sb, lang); break;
                case "point.add": PointChanged(d, sb, "已新增点位", "Data point added", lang); break;
                case "point.update": PointChanged(d, sb, "已修改点位", "Data point updated", lang); break;
                case "point.remove": PointChanged(d, sb, "已删除点位", "Data point deleted", lang); break;
                case "cache.clear": CacheClear(d, sb, lang); break;
                case "config.update":
                case "mqtt.set":
                case "influx.set":
                case "udp.set":
                case "web.set": ConfigChanged(d, sb, r.message, lang); break;
                case "mcp.start": McpSwitch(d, sb, "启动", "Started", lang); break;
                case "mcp.stop": McpSwitch(d, sb, "停止", "Stopped", lang); break;
                default: sb.Append(Lang(lang,
                    string.IsNullOrEmpty(r.message) ? "已完成。" : r.message,
                    string.IsNullOrEmpty(r.message) ? "Done." : r.message)); break;
            }
            return sb.ToString().Trim();
        }

        //================ 只读工具 ==================
        static void SystemStatus(JsonElement d, StringBuilder sb, string lang)
        {
            long running = N(d, "runningCount");
            sb.Append(Lang(lang,
                running > 0 ? "网关现在在运行：" : "网关现在没有在采集：",
                running > 0 ? "The gateway is running: " : "The gateway is not collecting: "));
            sb.Append(Lang(lang,
                $"共 {N(d, "deviceCount")} 台设备，{running} 个驱动在采集",
                $"{N(d, "deviceCount")} devices configured, {running} drivers are collecting"));
            List<string> drives = StrList(d, "runningDrives");
            if (drives.Count > 0)
            {
                sb.Append(Lang(lang, "（" + Join(drives, lang) + "）", " (" + Join(drives, lang) + ")"));
            }
            sb.Append(Lang(lang,
                $"\n上报链路：MQTT {OnOff(d, "mqttEnable", lang)}，InfluxDB {OnOff(d, "influxEnable", lang)}，UDP 设备发现 {OnOff(d, "udpEnable", lang)}（端口 {N(d, "udpPort")}）",
                $"\nReporting links: MQTT {OnOff(d, "mqttEnable", lang)}, InfluxDB {OnOff(d, "influxEnable", lang)}, UDP device discovery {OnOff(d, "udpEnable", lang)} (port {N(d, "udpPort")})"));
            sb.Append(Lang(lang,
                $"\n本地缓存 {N(d, "cachedRows")} 行，其中 {N(d, "pendingRows")} 行还没上报。",
                $"\nLocal cache holds {N(d, "cachedRows")} rows, {N(d, "pendingRows")} of them are still unsent."));
        }

        static void SystemInfo(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"这套网关共配置 {N(d, "deviceCount")} 台设备、{N(d, "pointTotal")} 个采集点位，支持 {N(d, "driveTotal")} 种驱动协议。当前在采集 {N(d, "runningCount")} 台。",
                $"This gateway is configured with {N(d, "deviceCount")} devices and {N(d, "pointTotal")} data points, and supports {N(d, "driveTotal")} driver protocols. {N(d, "runningCount")} are collecting right now."));
            List<string> lines = Arr(d, "devices").Select(x => Lang(lang,
                "  " + S(x, "code", "DriveCode") + " · " + S(x, "drive_type", "DriveType")
                + " · " + N(x, "points", "pointCount") + " 个点位 · " + (B(x, "running") ? "运行中" : "已停止"),
                "  " + S(x, "code", "DriveCode") + " · " + S(x, "drive_type", "DriveType")
                + " · " + N(x, "points", "pointCount") + " data points · " + (B(x, "running") ? "running" : "stopped"))).ToList();
            sb.Append("\n").Append(Lines(lines, lang));
        }

        static void SystemConfig(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"MQTT 上报 {OnOff(d, "MQTTEnable", lang)}：服务器 {S(d, "MQTTerver")}:{N(d, "MQTTPort")}，Topic {S(d, "Topic_IOTDATA")}，ClientId {S(d, "ClientId")}，用户名 {S(d, "MQTTUsr")}，密码{SetWord(d, "MQTTPswSet", lang)}",
                $"MQTT reporting {OnOff(d, "MQTTEnable", lang)}: server {S(d, "MQTTerver")}:{N(d, "MQTTPort")}, topic {S(d, "Topic_IOTDATA")}, client id {S(d, "ClientId")}, user {S(d, "MQTTUsr")}, password {SetWord(d, "MQTTPswSet", lang)}"));
            sb.Append(Lang(lang,
                $"\nInfluxDB {OnOff(d, "InfluxEnable", lang)}：{S(d, "InfluxUrl")}，org {S(d, "InfluxOrg")}，bucket {S(d, "InfluxBucket")}，令牌{SetWord(d, "InfluxTokenSet", lang)}",
                $"\nInfluxDB {OnOff(d, "InfluxEnable", lang)}: {S(d, "InfluxUrl")}, org {S(d, "InfluxOrg")}, bucket {S(d, "InfluxBucket")}, token {SetWord(d, "InfluxTokenSet", lang)}"));
            sb.Append(Lang(lang,
                $"\nUDP 设备发现 {OnOff(d, "UdpEnable", lang)}，监听端口 {N(d, "UdpListenPort")}",
                $"\nUDP device discovery {OnOff(d, "UdpEnable", lang)}, listening port {N(d, "UdpListenPort")}"));
            sb.Append(Lang(lang,
                $"\nWeb 配置端 {S(d, "WebUrl")}，访问密钥{SetWord(d, "WebApiKeySet", lang)}",
                $"\nWeb configuration endpoint {S(d, "WebUrl")}, access key {SetWord(d, "WebApiKeySet", lang)}"));
            sb.Append(Lang(lang,
                $"\nMCP 服务 {OnOff(d, "McpEnable", lang)}，端口 {N(d, "McpPort")}，路径 {S(d, "McpPath")}，令牌{SetWord(d, "McpTokenSet", lang)}",
                $"\nMCP service {OnOff(d, "McpEnable", lang)}, port {N(d, "McpPort")}, path {S(d, "McpPath")}, token {SetWord(d, "McpTokenSet", lang)}"));
        }

        static void CacheStats(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"本地缓存 {N(d, "cachedRows")} 行：未上报 {N(d, "pendingRows")} 行，已上报 {N(d, "sendedRows")} 行。",
                $"Local cache holds {N(d, "cachedRows")} rows: {N(d, "pendingRows")} unsent, {N(d, "sendedRows")} already reported."));
            List<string> lines = Arr(d, "byDrive").Select(x => Lang(lang,
                "  " + S(x, "DriveCode", "driveCode") + "：" + N(x, "Rows")
                + " 行（未上报 " + N(x, "Unsent") + "，最后一条 " + Time(x, "LastTime") + "）",
                "  " + S(x, "DriveCode", "driveCode") + ": " + N(x, "Rows")
                + " rows (unsent " + N(x, "Unsent") + ", last one at " + Time(x, "LastTime") + ")")).ToList();
            sb.Append("\n").Append(Lines(lines, lang));
        }

        static void DeviceList(JsonElement d, StringBuilder sb, Dictionary<string, JsonElement> args, string lang)
        {
            List<JsonElement> devices = Arr(d, "devices");
            Func<JsonElement, string> line = x => Lang(lang,
                "  " + S(x, "code") + " · " + S(x, "drive_type") + " · " + S(x, "remark")
                + " · 周期 " + N(x, "cycle_time") + "ms · " + N(x, "points") + " 个点位 · " + (B(x, "running") ? "运行中" : "已停止"),
                "  " + S(x, "code") + " · " + S(x, "drive_type") + " · " + S(x, "remark")
                + " · cycle " + N(x, "cycle_time") + " ms · " + N(x, "points") + " data points · " + (B(x, "running") ? "running" : "stopped"));

            //问的是某一台设备时，先把这台说清楚，再给其余的清单
            string want = ArgsCode(args);
            if (string.IsNullOrEmpty(want) == false)
            {
                JsonElement hit = devices.FirstOrDefault(x => string.Equals(S(x, "code"), want, StringComparison.OrdinalIgnoreCase));
                if (hit.ValueKind == JsonValueKind.Object)
                {
                    sb.Append(Lang(lang,
                        $"{want} 现在{(B(hit, "running") ? "在采集" : "已停止")}：协议 {S(hit, "drive_type")}，备注 {S(hit, "remark")}，周期 {N(hit, "cycle_time")}ms，{N(hit, "points")} 个点位。",
                        $"{want} is {(B(hit, "running") ? "collecting" : "stopped")}: protocol {S(hit, "drive_type")}, remark {S(hit, "remark")}, cycle time {N(hit, "cycle_time")} ms, {N(hit, "points")} data points."));
                    List<string> rest = devices.Where(x => !string.Equals(S(x, "code"), want, StringComparison.OrdinalIgnoreCase)).Select(line).ToList();
                    sb.Append(Lang(lang, $"\n其余 {rest.Count} 台：\n", $"\nThe other {rest.Count} devices:\n")).Append(Lines(rest, lang));
                    return;
                }
            }
            sb.Append(Lang(lang, $"配置里共 {N(d, "total")} 台设备：\n", $"The configuration contains {N(d, "total")} devices:\n"));
            sb.Append(Lines(devices.Select(line).ToList(), lang));
        }

        static string ArgsCode(Dictionary<string, JsonElement> args)
        {
            if (args != null && args.TryGetValue("code", out JsonElement v) && v.ValueKind == JsonValueKind.String)
            {
                return v.GetString();
            }
            return "";
        }

        static void DeviceGet(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"{S(d, "DriveCode")}：协议 {S(d, "DriveType")}，备注 {S(d, "ReMark")}，采集周期 {N(d, "CycleTime")}ms，{(B(d, "running") ? "当前在采集" : "当前已停止")}，共 {N(d, "pointCount")} 个点位。",
                $"{S(d, "DriveCode")}: protocol {S(d, "DriveType")}, remark {S(d, "ReMark")}, cycle time {N(d, "CycleTime")} ms, {(B(d, "running") ? "currently collecting" : "currently stopped")}, {N(d, "pointCount")} data points in total."));
            List<string> points = Arr(d, "Tags").Select(x => PointLine(x, lang)).ToList();
            if (points.Count > 0)
            {
                sb.Append("\n").Append(Lines(points, lang));
            }
        }

        static void DevicePoints(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"{S(d, "code")} 共 {N(d, "total")} 个点位：\n",
                $"{S(d, "code")} has {N(d, "total")} data points:\n"));
            sb.Append(Lines(Arr(d, "points").Select(x => PointLine(x, lang)).ToList(), lang));
        }

        static void PointSearch(JsonElement d, StringBuilder sb, string lang)
        {
            string cond = S(d, "keyword");
            string unit = S(d, "unit");
            string how = string.IsNullOrEmpty(cond) == false
                ? Lang(lang, "名称或地址含「" + cond + "」", "name or address contains \"" + cond + "\"")
                : Lang(lang, "单位是 " + unit, "unit is " + unit);
            List<JsonElement> points = Arr(d, "points");
            sb.Append(Lang(lang,
                $"按{how}找到 {N(d, "total")} 个点位：\n",
                $"Found {N(d, "total")} data points where {how}:\n"));
            sb.Append(Lines(points.Select(x => Lang(lang,
                "  " + S(x, "code") + "." + S(x, "address") + " · " + S(x, "name") + " · 单位 " + S(x, "unit"),
                "  " + S(x, "code") + "." + S(x, "address") + " · " + S(x, "name") + " · unit " + S(x, "unit"))).ToList(), lang));
        }

        static void DriveList(JsonElement d, StringBuilder sb, string lang)
        {
            List<JsonElement> drives = Arr(d, "drives");
            sb.Append(Lang(lang, $"支持 {N(d, "total")} 种驱动协议：\n", $"{N(d, "total")} driver protocols are supported:\n"));
            sb.Append(Lines(drives.Take(ListCap).Select(x => "  " + S(x, "drive_type") + " · " + S(x, "name") + " · " + S(x, "brand")).ToList(), lang));
            if (drives.Count > ListCap)
            {
                sb.Append(Lang(lang, $"  …其余 {drives.Count - ListCap} 个未列出。", $"  …{drives.Count - ListCap} more are not listed."));
            }
        }

        static void DataRecent(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"最近 {N(d, "total")} 条采集数据（本地共 {N(d, "cachedRows")} 行，未上报 {N(d, "pendingRows")} 行）：\n",
                $"The latest {N(d, "total")} collected records (local cache {N(d, "cachedRows")} rows, {N(d, "pendingRows")} unsent):\n"));
            sb.Append(Lines(Arr(d, "rows").Select(x => Lang(lang,
                "  " + Time(x, "time") + " · " + S(x, "driveCode") + " · "
                + S(x, "dataName") + "(" + S(x, "dataCode") + ") = " + S(x, "dataValue") + " " + S(x, "unit")
                + (B(x, "sended") ? " · 已上报" : " · 未上报"),
                "  " + Time(x, "time") + " · " + S(x, "driveCode") + " · "
                + S(x, "dataName") + "(" + S(x, "dataCode") + ") = " + S(x, "dataValue") + " " + S(x, "unit")
                + (B(x, "sended") ? " · reported" : " · unsent"))).ToList(), lang));
        }

        static void DataSummary(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"本地库共 {N(d, "cachedRows")} 行，其中 {N(d, "pendingRows")} 行未上报。",
                $"The local database holds {N(d, "cachedRows")} rows, {N(d, "pendingRows")} of them unsent."));
            List<string> lines = Arr(d, "byDrive").Select(x => Lang(lang,
                "  " + S(x, "DriveCode", "driveCode") + "：" + N(x, "Rows")
                + " 行（未上报 " + N(x, "Unsent") + "，最后一条 " + Time(x, "LastTime") + "）",
                "  " + S(x, "DriveCode", "driveCode") + ": " + N(x, "Rows")
                + " rows (unsent " + N(x, "Unsent") + ", last one at " + Time(x, "LastTime") + ")")).ToList();
            if (lines.Count == 0)
            {
                sb.Append(Lang(lang, "\n现在本地库里还没有采集数据。", "\nThere is no collected data in the local database yet."));
            }
            else
            {
                sb.Append("\n").Append(Lines(lines, lang));
            }
        }

        static void EventsList(JsonElement d, StringBuilder sb, string lang)
        {
            List<JsonElement> events = Arr(d, "events");
            if (events.Count == 0)
            {
                sb.Append(Lang(lang, "现在没有记录到事件，系统没有异常。", "No events have been recorded and the system shows no anomalies."));
                return;
            }
            sb.Append(Lang(lang,
                $"共 {N(d, "total")} 条事件（最近 {events.Count} 条）：\n",
                $"{N(d, "total")} events recorded (showing the latest {events.Count}):\n"));
            sb.Append(Lines(events.Select(x => Lang(lang,
                "  " + Time(x, "time") + " [" + S(x, "level") + "] " + S(x, "source") + "：" + S(x, "text"),
                "  " + Time(x, "time") + " [" + S(x, "level") + "] " + S(x, "source") + ": " + S(x, "text"))).ToList(), lang));
        }

        static void McpStatus(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"{(B(d, "running") ? "MCP 服务在运行" : "MCP 服务已停止")}：端口 {N(d, "port")}，路径 {S(d, "path")}，共 {N(d, "tools")} 个工具（只读 {N(d, "readTools")} / 可写 {N(d, "writeTools")}）{(B(d, "tokenRequired") ? "，需要令牌" : "，不需要令牌")}",
                $"The MCP service is {(B(d, "running") ? "running" : "stopped")}: port {N(d, "port")}, path {S(d, "path")}, {N(d, "tools")} tools in total ({N(d, "readTools")} read-only / {N(d, "writeTools")} writable){(B(d, "tokenRequired") ? ", token required" : ", no token required")}"));
            sb.Append(Lang(lang,
                $"\n调用日志保留 {N(d, "logDays")} 天，目录 {S(d, "logDir")}，当前 {Arr(d, "logFiles").Count} 个日志文件。",
                $"\nCall logs are kept for {N(d, "logDays")} days in {S(d, "logDir")}; {Arr(d, "logFiles").Count} log files at the moment."));
            if (string.IsNullOrEmpty(S(d, "error")) == false)
            {
                sb.Append(Lang(lang, "\n最近一次启动错误：", "\nLast start error: ")).Append(S(d, "error"));
            }
        }

        static void Route(JsonElement d, StringBuilder sb, string lang)
        {
            List<JsonElement> cs = Arr(d, "candidates");
            if (cs.Count == 0)
            {
                sb.Append(Lang(lang,
                    "这句话我没能对应到具体操作，可以换个说法，比如直接说设备编号和要做的动作。",
                    "I could not match that request to a specific operation. Please rephrase it, for example by naming the device code and the action you want."));
                return;
            }
            sb.Append(Lang(lang,
                $"这句话最接近的意图是：{S(cs[0], "title")}（{S(cs[0], "tool")}）",
                $"The closest intent for that request is: {S(cs[0], "title")} ({S(cs[0], "tool")})"));
            if (cs.Count > 1)
            {
                sb.Append(Lang(lang, "；其它可能：", "; other possibilities: "))
                  .Append(Join(cs.Skip(1).Select(c => S(c, "tool") + "(" + N(c, "score") + ")").ToList(), lang));
            }
            sb.Append(Lang(lang, "。", "."));
        }

        //================ 写操作 ==================
        static void DeviceSwitch(JsonElement d, StringBuilder sb, string action, string actionEn, string lang)
        {
            sb.Append(Lang(lang,
                $"已{action} {S(d, "code")}：当前{(B(d, "running") ? "在采集" : "已停止")}",
                $"{actionEn} {S(d, "code")}: currently {(B(d, "running") ? "collecting" : "stopped")}"));
            JsonElement dev = d.TryGetProperty("device", out JsonElement x) ? x : default;
            if (dev.ValueKind == JsonValueKind.Object)
            {
                sb.Append(Lang(lang,
                    $"（协议 {S(dev, "DriveType")}，周期 {N(dev, "CycleTime")}ms）",
                    $" (protocol {S(dev, "DriveType")}, cycle time {N(dev, "CycleTime")} ms)"));
            }
            sb.Append(Lang(lang, "。", "."));
        }

        static void CycleSet(JsonElement d, StringBuilder sb, string lang)
        {
            //工具返回的是保存后的设备对象，周期要从 device 里读，不要读入参
            JsonElement dev = d.TryGetProperty("device", out JsonElement x) ? x : default;
            long cycle = dev.ValueKind == JsonValueKind.Object ? N(dev, "CycleTime", "cycle_time") : N(d, "cycle_time");
            sb.Append(Lang(lang,
                $"已把 {S(d, "code")} 的采集周期改成 {cycle} 毫秒",
                $"Cycle time for {S(d, "code")} is now {cycle} ms"));
            if (dev.ValueKind == JsonValueKind.Object)
            {
                sb.Append(Lang(lang,
                    $"，驱动已按新周期重启（协议 {S(dev, "DriveType", "drive_type")}）",
                    $"; the driver was restarted with the new cycle (protocol {S(dev, "DriveType", "drive_type")})"));
            }
            sb.Append(Lang(lang, "。", "."));
        }

        static void DeviceChanged(JsonElement d, StringBuilder sb, string head, string headEn, string lang)
        {
            JsonElement dev = d.TryGetProperty("device", out JsonElement x) ? x : default;
            sb.Append(Lang(lang, head + "：" + S(d, "code"), headEn + ": " + S(d, "code")));
            if (dev.ValueKind == JsonValueKind.Object)
            {
                string remark = S(dev, "ReMark", "remark");
                sb.Append(Lang(lang,
                    $"（协议 {S(dev, "DriveType", "drive_type")}，周期 {N(dev, "CycleTime", "cycle_time")}ms{(string.IsNullOrEmpty(remark) == false ? "，备注 " + remark : "")}）",
                    $" (protocol {S(dev, "DriveType", "drive_type")}, cycle time {N(dev, "CycleTime", "cycle_time")} ms{(string.IsNullOrEmpty(remark) == false ? ", remark " + remark : "")})"));
            }
            sb.Append(Lang(lang, "。", "."));
        }

        static void Deleted(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"已删除设备 {S(d, "code")}，它的配置与驱动进程都已移除。",
                $"Device {S(d, "code")} was deleted; its configuration and driver process have been removed."));
        }

        static void PointChanged(JsonElement d, StringBuilder sb, string head, string headEn, string lang)
        {
            sb.Append(Lang(lang,
                head + "：" + S(d, "code") + "." + S(d, "address"),
                headEn + ": " + S(d, "code") + "." + S(d, "address")));
            JsonElement p = d.TryGetProperty("point", out JsonElement x) ? x : default;
            if (p.ValueKind == JsonValueKind.Object)
            {
                sb.Append(Lang(lang, "（" + PointLine(p, lang) + "）", " (" + PointLine(p, lang) + ")"));
            }
            if (d.TryGetProperty("total", out JsonElement t) && t.ValueKind == JsonValueKind.Number)
            {
                sb.Append(Lang(lang, $"，该设备现在共 {t.GetInt32()} 个点位", $"; this device now has {t.GetInt32()} data points"));
            }
            sb.Append(Lang(lang, "。", "."));
        }

        static void CacheClear(JsonElement d, StringBuilder sb, string lang)
        {
            sb.Append(Lang(lang,
                $"已清理 {N(d, "deleted")} 行缓存（范围 {S(d, "scope")}）：清理前 {N(d, "cachedRowsBefore")} 行 / 未上报 {N(d, "pendingRowsBefore")} 行，清理后 {N(d, "cachedRowsAfter")} 行 / 未上报 {N(d, "pendingRowsAfter")} 行。",
                $"Cleared {N(d, "deleted")} cached rows (scope {S(d, "scope")}): before {N(d, "cachedRowsBefore")} rows / {N(d, "pendingRowsBefore")} unsent, after {N(d, "cachedRowsAfter")} rows / {N(d, "pendingRowsAfter")} unsent."));
        }

        static void ConfigChanged(JsonElement d, StringBuilder sb, string message, string lang)
        {
            sb.Append(Lang(lang,
                string.IsNullOrEmpty(message) ? "配置已保存。" : message,
                string.IsNullOrEmpty(message) ? "Configuration saved." : message));
            JsonElement note = d.TryGetProperty("note", out JsonElement x) ? x : default;
            if (note.ValueKind == JsonValueKind.String)
            {
                string text = note.GetString();
                if (string.IsNullOrEmpty(text) == false)
                {
                    sb.Append("\n").Append(text);
                }
            }
            JsonElement cfg = d.TryGetProperty("config", out JsonElement c) ? c : default;
            if (cfg.ValueKind == JsonValueKind.Object)
            {
                sb.Append(Lang(lang,
                    $"\n当前主配置：MQTT {BoolWord(cfg, "MQTTEnable", lang)}（{S(cfg, "MQTTerver")}:{N(cfg, "MQTTPort")}，Topic {S(cfg, "Topic_IOTDATA")}）"
                    + $"，InfluxDB {BoolWord(cfg, "InfluxEnable", lang)}"
                    + $"，UDP 发现 {BoolWord(cfg, "UdpEnable", lang)}（端口 {N(cfg, "UdpListenPort")}）"
                    + $"，MCP {BoolWord(cfg, "McpEnable", lang)}（端口 {N(cfg, "McpPort")}）",
                    $"\nCurrent main configuration: MQTT {BoolWord(cfg, "MQTTEnable", lang)} ({S(cfg, "MQTTerver")}:{N(cfg, "MQTTPort")}, topic {S(cfg, "Topic_IOTDATA")})"
                    + $", InfluxDB {BoolWord(cfg, "InfluxEnable", lang)}"
                    + $", UDP discovery {BoolWord(cfg, "UdpEnable", lang)} (port {N(cfg, "UdpListenPort")})"
                    + $", MCP {BoolWord(cfg, "McpEnable", lang)} (port {N(cfg, "McpPort")})"));
            }
        }

        static void McpSwitch(JsonElement d, StringBuilder sb, string action, string actionEn, string lang)
        {
            sb.Append(Lang(lang, "已" + action + " MCP 服务", actionEn + " the MCP service"));
            JsonElement st = d.TryGetProperty("status", out JsonElement x) ? x : default;
            if (st.ValueKind == JsonValueKind.Object)
            {
                sb.Append(Lang(lang,
                    $"：{(B(st, "running") ? "现在在运行" : "现在已停止")}，端口 {N(st, "port")}，工具 {N(st, "tools")} 个",
                    $": now {(B(st, "running") ? "running" : "stopped")}, port {N(st, "port")}, {N(st, "tools")} tools"));
            }
            sb.Append(Lang(lang, "。主服务和采集不受影响。", ". The main service and data collection are unaffected."));
        }

        //================ 取值辅助 ==================
        static string PointLine(JsonElement p, string lang)
        {
            string name = S(p, "Name", "name");
            string address = S(p, "Address", "address", "Addr", "DataAddress", "DB");
            string unit = S(p, "Unit", "unit");
            StringBuilder sb = new StringBuilder("  ");
            if (string.IsNullOrEmpty(address) == false)
            {
                sb.Append(address);
            }
            if (string.IsNullOrEmpty(name) == false)
            {
                sb.Append(" · ").Append(name);
            }
            if (string.IsNullOrEmpty(unit) == false)
            {
                sb.Append(Lang(lang, " · 单位 ", " · unit ")).Append(unit);
            }
            string startR = S(p, "StartR");
            if (string.IsNullOrEmpty(startR) == false)
            {
                sb.Append(Lang(lang,
                    " · 起始寄存器 " + startR + " 读 " + N(p, "ReadLen") + " 个",
                    " · start register " + startR + ", read " + N(p, "ReadLen") + " values"));
            }
            return sb.ToString();
        }

        static List<JsonElement> Arr(JsonElement d, string key)
        {
            if (d.ValueKind == JsonValueKind.Object && d.TryGetProperty(key, out JsonElement el) && el.ValueKind == JsonValueKind.Array)
            {
                return el.EnumerateArray().ToList();
            }
            return new List<JsonElement>();
        }

        static List<string> StrList(JsonElement d, string key)
        {
            return Arr(d, key).Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()).ToList();
        }

        static string S(JsonElement d, params string[] keys)
        {
            if (d.ValueKind != JsonValueKind.Object)
            {
                return "";
            }
            foreach (string key in keys)
            {
                if (d.TryGetProperty(key, out JsonElement el))
                {
                    if (el.ValueKind == JsonValueKind.String)
                    {
                        return el.GetString() ?? "";
                    }
                    if (el.ValueKind == JsonValueKind.Number)
                    {
                        return el.ToString();
                    }
                }
            }
            return "";
        }

        static long N(JsonElement d, params string[] keys)
        {
            if (d.ValueKind != JsonValueKind.Object)
            {
                return 0;
            }
            foreach (string key in keys)
            {
                if (d.TryGetProperty(key, out JsonElement el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out long v))
                {
                    return v;
                }
            }
            return 0;
        }

        static bool B(JsonElement d, string key)
        {
            return d.ValueKind == JsonValueKind.Object && d.TryGetProperty(key, out JsonElement el) && el.ValueKind == JsonValueKind.True;
        }

        static string BoolWord(JsonElement d, string key, string lang)
        {
            return Lang(lang, B(d, key) ? "已开启" : "已关闭", B(d, key) ? "enabled" : "disabled");
        }

        static string OnOff(JsonElement d, string key, string lang)
        {
            return Lang(lang, B(d, key) ? "开着" : "没开", B(d, key) ? "on" : "off");
        }

        static string SetWord(JsonElement d, string key, string lang)
        {
            return Lang(lang, B(d, key) ? "已设置" : "未设置", B(d, key) ? "set" : "not set");
        }

        static string Time(JsonElement d, string key)
        {
            string raw = S(d, key);
            if (DateTime.TryParse(raw, out DateTime t))
            {
                return t.ToString("MM-dd HH:mm:ss");
            }
            return raw;
        }

        static string Lines(List<string> lines, string lang)
        {
            if (lines.Count == 0)
            {
                return Lang(lang, "  （没有条目）", "  (no entries)");
            }
            if (lines.Count <= ListCap)
            {
                return string.Join("\n", lines);
            }
            return string.Join("\n", lines.Take(ListCap)) + Lang(lang,
                "\n  …其余 " + (lines.Count - ListCap) + " 条未列出。",
                "\n  …" + (lines.Count - ListCap) + " more entries are not listed.");
        }

        static string Join(List<string> items, string lang)
        {
            return string.Join(Lang(lang, "、", ", "), items);
        }

        //================ 语言选择 ==================
        static string Lang(string lang, string zh, string en)
        {
            return IsEn(lang) ? en : zh;
        }

        static bool IsEn(string lang)
        {
            return lang != null && lang.Trim().ToLowerInvariant().StartsWith("en");
        }
    }
}
