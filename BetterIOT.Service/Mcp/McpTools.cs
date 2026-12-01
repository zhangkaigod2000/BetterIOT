using BetterIOT.Common.Base;
using BetterIOT.Service.Config;
using BetterIOT.Service.Core;
using BetterIOT.Service.LocalDB;
using BetterIOT.Service.Web;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;

namespace BetterIOT.Service.Mcp
{
    public sealed class McpResult
    {
        public bool ok { get; private set; } = true;
        public object data { get; private set; }
        public string message { get; private set; } = "";

        public static McpResult Ok(object data, string message = "")
        {
            return new McpResult { data = data, message = message };
        }

        public static McpResult Err(string message, object data = null)
        {
            return new McpResult { ok = false, message = message, data = data };
        }
    }

    /// <summary>
    /// MCP 工具的实现：全部走与 Web 配置端相同的代码路径（ConfigApi / DriveStatusService / IotDb），
    /// 因此工具的结果可以直接用 HTTP 接口复现，也能被测试逐条验证。
    /// </summary>
    public sealed class McpTools
    {
        static readonly JsonSerializerOptions JsonRead = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        static readonly JsonSerializerOptions JsonWrite = new JsonSerializerOptions { WriteIndented = true };
        static readonly string[] PointKeys = { "Tags", "Results", "Commands", "Nodes" };

        private readonly McpContext ctx;

        public McpTools(McpContext ctx)
        {
            this.ctx = ctx;
        }

        /// <summary>
        /// 按 ctx.lang 选择面向用户的文本：中文分支与既有输出逐字一致，英文分支用于 Web 配置端与 MCP 客户端。
        /// </summary>
        string T(string zh, string en)
        {
            return McpCatalog.IsEn(ctx == null ? "" : ctx.lang) ? en : zh;
        }

        //================ 参数读取 ==================
        static string Str(Dictionary<string, JsonElement> a, string key)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v))
            {
                if (v.ValueKind == JsonValueKind.String)
                {
                    return v.GetString();
                }
                if (v.ValueKind == JsonValueKind.Number)
                {
                    return v.ToString();
                }
            }
            return null;
        }

        static int Int(Dictionary<string, JsonElement> a, string key, int def, int min, int max)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v))
            {
                if (v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out int n))
                {
                    return Math.Min(Math.Max(n, min), max);
                }
                if (v.ValueKind == JsonValueKind.String && int.TryParse(v.GetString(), out int p))
                {
                    return Math.Min(Math.Max(p, min), max);
                }
            }
            return def;
        }

        static bool? Bool(Dictionary<string, JsonElement> a, string key)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v))
            {
                if (v.ValueKind == JsonValueKind.True)
                {
                    return true;
                }
                if (v.ValueKind == JsonValueKind.False)
                {
                    return false;
                }
                if (v.ValueKind == JsonValueKind.String)
                {
                    string s = (v.GetString() ?? "").Trim();
                    if (s == "1" || s.Equals("true", StringComparison.OrdinalIgnoreCase) || s == "是" || s == "开" || s == "启用")
                    {
                        return true;
                    }
                    if (s == "0" || s.Equals("false", StringComparison.OrdinalIgnoreCase) || s == "否" || s == "关" || s == "停用")
                    {
                        return false;
                    }
                }
            }
            return null;
        }

        static Dictionary<string, JsonElement> Obj(Dictionary<string, JsonElement> a, string key)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v) && v.ValueKind == JsonValueKind.Object)
            {
                return ToProps(v);
            }
            return null;
        }

        static List<JsonElement> Arr(Dictionary<string, JsonElement> a, string key)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v) && v.ValueKind == JsonValueKind.Array)
            {
                return v.EnumerateArray().ToList();
            }
            return null;
        }

        static Dictionary<string, JsonElement> ToProps(JsonElement obj)
        {
            Dictionary<string, JsonElement> props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            foreach (JsonProperty p in obj.EnumerateObject())
            {
                props[p.Name] = p.Value.Clone();
            }
            return props;
        }

        static JsonElement Parse(string json)
        {
            return JsonDocument.Parse(json).RootElement.Clone();
        }

        //================ 设备配置文件 ==================
        static Dictionary<string, JsonElement> ReadDeviceProps(string code)
        {
            string file = ConfigApi.ConfigFile(code);
            if (File.Exists(file) == false)
            {
                return null;
            }
            try
            {
                using (JsonDocument doc = JsonDocument.Parse(File.ReadAllText(file)))
                {
                    if (doc.RootElement.ValueKind != JsonValueKind.Object)
                    {
                        return null;
                    }
                    return ToProps(doc.RootElement);
                }
            }
            catch
            {
                return null;
            }
        }

        static string FindKey(Dictionary<string, JsonElement> props, string key)
        {
            return props.Keys.FirstOrDefault(k => string.Equals(k, key, StringComparison.OrdinalIgnoreCase));
        }

        /// <summary>
        /// 把设备配置里的点位摊平成统一结构，同时记录它来自哪个集合、在哪一条。
        /// </summary>
        static List<PointRef> Flatten(Dictionary<string, JsonElement> props)
        {
            List<PointRef> list = new List<PointRef>();
            foreach (string key in PointKeys)
            {
                string actual = FindKey(props, key);
                if (actual == null)
                {
                    continue;
                }
                JsonElement el = props[actual];
                if (el.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }
                int index = 0;
                foreach (JsonElement item in el.EnumerateArray())
                {
                    if (item.ValueKind == JsonValueKind.Object)
                    {
                        list.Add(new PointRef { Collection = actual, Index = index, Data = ToProps(item) });
                        if (string.Equals(actual, "Commands", StringComparison.OrdinalIgnoreCase))
                        {
                            //Modbus / DLT645 的点位挂在命令的 Results 下面
                            string resultsKey = FindKey(ToProps(item), "Results");
                            if (resultsKey != null
                                && item.TryGetProperty(resultsKey, out JsonElement rs)
                                && rs.ValueKind == JsonValueKind.Array)
                            {
                                int sub = 0;
                                foreach (JsonElement r in rs.EnumerateArray())
                                {
                                    if (r.ValueKind == JsonValueKind.Object)
                                    {
                                        Dictionary<string, JsonElement> merged = ToProps(item);
                                        merged.Remove(resultsKey);
                                        foreach (KeyValuePair<string, JsonElement> kv in ToProps(r))
                                        {
                                            merged[kv.Key] = kv.Value;
                                        }
                                        list.Add(new PointRef { Collection = actual, Index = index, SubIndex = sub, SubKey = resultsKey, Data = merged });
                                    }
                                    sub++;
                                }
                            }
                        }
                    }
                    index++;
                }
            }
            return list;
        }

        static string PointAddress(Dictionary<string, JsonElement> d)
        {
            foreach (string k in new[] { "Address", "DataAddress", "Addr", "DB" })
            {
                string actual = FindKey(d, k);
                if (actual != null && d[actual].ValueKind == JsonValueKind.String)
                {
                    return d[actual].GetString();
                }
            }
            return "";
        }

        static string PointName(Dictionary<string, JsonElement> d)
        {
            string actual = FindKey(d, "Name");
            if (actual != null && d[actual].ValueKind == JsonValueKind.String)
            {
                return d[actual].GetString();
            }
            return "";
        }

        static object PointView(PointRef p)
        {
            Dictionary<string, object> v = new Dictionary<string, object>();
            foreach (KeyValuePair<string, JsonElement> kv in p.Data)
            {
                if (kv.Key.Equals("Results", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                v[kv.Key] = Describe(kv.Value);
            }
            v["_collection"] = p.Collection;
            v["_index"] = p.Index;
            if (p.SubIndex >= 0)
            {
                v["_subIndex"] = p.SubIndex;
            }
            return v;
        }

        static object Describe(JsonElement el)
        {
            switch (el.ValueKind)
            {
                case JsonValueKind.String: return el.GetString();
                case JsonValueKind.Number: return el.TryGetInt32(out int i) ? (object)i : el.GetDouble();
                case JsonValueKind.True: return true;
                case JsonValueKind.False: return false;
                case JsonValueKind.Null: return null;
                case JsonValueKind.Array: return el.EnumerateArray().Select(Describe).ToList();
                case JsonValueKind.Object: return ToProps(el).ToDictionary(kv => kv.Key, kv => Describe(kv.Value));
                default: return el.GetRawText();
            }
        }

        sealed class PointRef
        {
            public string Collection;
            public int Index;
            public int SubIndex = -1;
            public string SubKey;
            public Dictionary<string, JsonElement> Data;
        }

        /// <summary>
        /// 统计设备配置里的采集点位条数（与 device.points / point.search 返回的条数同一口径）：
        /// Modbus 的点位挂在命令的 Results 下面，命令本身不是一条点位，只数它的 Results；
        /// DLT645 这类把点位直接写在命令里的，才把命令本身算作点位。
        /// </summary>
        static int CountPoints(Dictionary<string, JsonElement> props)
        {
            return Flatten(props).Count(p => p.SubIndex >= 0 || FindKey(p.Data, "Results") == null);
        }

        static List<string> KnownDeviceCodes()
        {
            List<string> list = new List<string>();
            if (Directory.Exists(ConfigApi.DriveConfigDir) == false)
            {
                return list;
            }
            foreach (string file in Directory.GetFiles(ConfigApi.DriveConfigDir, "*.json"))
            {
                list.Add(Path.GetFileNameWithoutExtension(file));
            }
            list.Sort();
            return list;
        }

        //================ 主入口 ==================
        public McpResult Call(string name, Dictionary<string, JsonElement> args)
        {
            switch (name)
            {
                case "system.status": return SystemStatus();
                case "system.info": return SystemInfo();
                case "system.config": return SystemConfig();
                case "cache.stats": return CacheStats();
                case "device.list": return DeviceList(args);
                case "device.get": return DeviceGet(args);
                case "device.points": return DevicePoints(args);
                case "point.search": return PointSearch(args);
                case "drive.list": return DriveList(args);
                case "data.recent": return DataRecent(args);
                case "data.summary": return DataSummary(args);
                case "events.list": return EventsList(args);
                case "mcp.status": return McpStatus();
                case "assistant.route": return AssistantRoute(args);
                case "device.start": return DeviceStart(args);
                case "device.stop": return DeviceStop(args);
                case "device.restart": return DeviceRestart(args);
                case "device.create": return DeviceCreate(args);
                case "device.update": return DeviceUpdate(args);
                case "device.delete": return DeviceDelete(args);
                case "device.cycle.set": return DeviceCycleSet(args);
                case "point.add": return PointAdd(args);
                case "point.update": return PointUpdate(args);
                case "point.remove": return PointRemove(args);
                case "config.update": return ConfigUpdate(args);
                case "mqtt.set": return MqttSet(args);
                case "influx.set": return InfluxSet(args);
                case "udp.set": return UdpSet(args);
                case "web.set": return WebSet(args);
                case "cache.clear": return CacheClear(args);
                case "mcp.start": return McpStart(args);
                case "mcp.stop": return McpStop();
                default: return McpResult.Err(T("未知工具: " + name, "Unknown tool: " + name));
            }
        }

        //================ 只读工具 ==================
        HashSet<string> Running()
        {
            return new HashSet<string>(ctx.Status.GetRunningDrives());
        }

        McpResult SystemStatus()
        {
            List<string> running = ctx.Status.GetRunningDrives();
            Dictionary<string, DateTime> online;
            lock (Program.DriveOnlineInfo)
            {
                online = new Dictionary<string, DateTime>(Program.DriveOnlineInfo);
            }
            long cached;
            long pending;
            lock (IotDb.SyncRoot)
            {
                cached = ctx.Db.CountAll();
                pending = ctx.Db.CountUnsent();
            }
            ConfigInfo c = Program.configInfo;
            return McpResult.Ok(new
            {
                serverTime = DateTime.Now,
                mqttEnable = c.MQTTEnable,
                influxEnable = c.InfluxEnable,
                udpEnable = c.UdpEnable,
                udpPort = c.UdpListenPort,
                mcpEnable = c.McpEnable,
                webUrl = c.WebUrl,
                runningDrives = running,
                runningCount = running.Count,
                online,
                cachedRows = cached,
                pendingRows = pending,
                deviceCount = KnownDeviceCodes().Count,
                eventCount = Program.Events.Count()
            });
        }

        McpResult SystemInfo()
        {
            HashSet<string> running = Running();
            List<object> devices = new List<object>();
            List<Dictionary<string, object>> rows = new List<Dictionary<string, object>>();
            int points = 0;
            int runningCount = 0;
            foreach (string code in KnownDeviceCodes())
            {
                Dictionary<string, JsonElement> props = ReadDeviceProps(code);
                if (props == null)
                {
                    continue;
                }
                int count = CountPoints(props);
                points += count;
                string driveType = props.TryGetValue("DriveType", out JsonElement t) && t.ValueKind == JsonValueKind.String ? t.GetString() : "";
                string remark = props.TryGetValue("ReMark", out JsonElement r) && r.ValueKind == JsonValueKind.String ? r.GetString() : "";
                int cycle = props.TryGetValue("CycleTime", out JsonElement c) && c.ValueKind == JsonValueKind.Number && c.TryGetInt32(out int cv) ? cv : 0;
                bool isRunning = running.Contains(code);
                if (isRunning)
                {
                    runningCount++;
                }
                rows.Add(new Dictionary<string, object>
                {
                    ["code"] = code,
                    ["drive_type"] = driveType,
                    ["remark"] = remark,
                    ["cycle_time"] = cycle,
                    ["points"] = count,
                    ["running"] = isRunning
                });
            }
            IEnumerable<DriveListConfig> drives = DriveListConfig.ReadConfig();
            List<string> types = drives == null ? new List<string>() : drives.Select(n => n.DriveType).Distinct().ToList();
            return McpResult.Ok(new
            {
                serverTime = DateTime.Now,
                deviceCount = rows.Count,
                runningCount,
                pointTotal = points,
                driveTotal = drives == null ? 0 : drives.Count(),
                driveTypes = types,
                devices = rows
            });
        }

        static bool IsSet(string v)
        {
            return string.IsNullOrEmpty(v) == false;
        }

        McpResult SystemConfig()
        {
            ConfigInfo c = Program.configInfo;
            return McpResult.Ok(new
            {
                MQTTEnable = c.MQTTEnable,
                ClientId = c.ClientId,
                MQTTerver = c.MQTTerver,
                MQTTPort = c.MQTTPort,
                MQTTUsr = c.MQTTUsr,
                MQTTPswSet = IsSet(c.MQTTPsw),
                Topic_IOTDATA = c.Topic_IOTDATA,
                InfluxEnable = c.InfluxEnable,
                InfluxUrl = c.InfluxUrl,
                InfluxTokenSet = IsSet(c.InfluxToken),
                InfluxOrg = c.InfluxOrg,
                InfluxBucket = c.InfluxBucket,
                UdpEnable = c.UdpEnable,
                UdpListenPort = c.UdpListenPort,
                WebUrl = c.WebUrl,
                WebApiKeySet = IsSet(c.WebApiKey),
                McpEnable = c.McpEnable,
                McpPort = c.McpPort,
                McpPath = c.McpPath,
                McpTokenSet = IsSet(c.McpToken)
            });
        }

        McpResult CacheStats()
        {
            long cached;
            long pending;
            List<IotDb.DriveStat> stats;
            lock (IotDb.SyncRoot)
            {
                cached = ctx.Db.CountAll();
                pending = ctx.Db.CountUnsent();
                stats = ctx.Db.StatsByDrive();
            }
            return McpResult.Ok(new
            {
                serverTime = DateTime.Now,
                cachedRows = cached,
                pendingRows = pending,
                sendedRows = cached - pending,
                byDrive = stats
            });
        }

        McpResult DeviceList(Dictionary<string, JsonElement> args)
        {
            string driveType = Str(args, "drive_type");
            bool runningOnly = Bool(args, "running_only") == true;
            HashSet<string> running = Running();
            List<object> list = new List<object>();
            foreach (string code in KnownDeviceCodes())
            {
                Dictionary<string, JsonElement> props = ReadDeviceProps(code);
                if (props == null)
                {
                    continue;
                }
                string type = props.TryGetValue("DriveType", out JsonElement t) && t.ValueKind == JsonValueKind.String ? t.GetString() : "";
                if (string.IsNullOrEmpty(driveType) == false && string.Equals(type, driveType, StringComparison.OrdinalIgnoreCase) == false)
                {
                    continue;
                }
                bool isRunning = running.Contains(code);
                if (runningOnly && isRunning == false)
                {
                    continue;
                }
                string remark = props.TryGetValue("ReMark", out JsonElement r) && r.ValueKind == JsonValueKind.String ? r.GetString() : "";
                int cycle = props.TryGetValue("CycleTime", out JsonElement c) && c.ValueKind == JsonValueKind.Number && c.TryGetInt32(out int cv) ? cv : 0;
                DateTime? lastSeen;
                lock (Program.DriveOnlineInfo)
                {
                    lastSeen = Program.DriveOnlineInfo.TryGetValue(code, out DateTime tm) ? tm : (DateTime?)null;
                }
                list.Add(new { code, drive_type = type, remark, cycle_time = cycle, points = CountPoints(props), running = isRunning, last_seen = lastSeen });
            }
            return McpResult.Ok(new { total = list.Count, devices = list });
        }

        McpResult DeviceGet(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            Dictionary<string, JsonElement> props = ReadDeviceProps(code);
            if (props == null)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            HashSet<string> running = Running();
            Dictionary<string, object> outp = new Dictionary<string, object>();
            foreach (KeyValuePair<string, JsonElement> kv in props)
            {
                outp[kv.Key] = Describe(kv.Value);
            }
            outp["running"] = running.Contains(code);
            outp["pointCount"] = CountPoints(props);
            return McpResult.Ok(outp);
        }

        McpResult DevicePoints(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            Dictionary<string, JsonElement> props = ReadDeviceProps(code);
            if (props == null)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            List<object> points = Flatten(props)
                .Where(p => p.SubIndex >= 0 || FindKey(p.Data, "Results") == null)
                .Select(PointView).ToList();
            return McpResult.Ok(new { code, total = points.Count, points });
        }

        McpResult PointSearch(Dictionary<string, JsonElement> args)
        {
            string keyword = Str(args, "keyword");
            string unit = Str(args, "unit");
            string only = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (string.IsNullOrEmpty(keyword) && string.IsNullOrEmpty(unit))
            {
                return McpResult.Err(T("需要 keyword 或 unit 至少一个条件", "Provide at least one of keyword or unit"));
            }
            List<object> hits = new List<object>();
            foreach (string code in KnownDeviceCodes())
            {
                if (only != null && code != only)
                {
                    continue;
                }
                Dictionary<string, JsonElement> props = ReadDeviceProps(code);
                if (props == null)
                {
                    continue;
                }
                foreach (PointRef p in Flatten(props))
                {
                    if (p.SubIndex < 0 && FindKey(p.Data, "Results") != null)
                    {
                        continue;
                    }
                    string name = PointName(p.Data);
                    string address = PointAddress(p.Data);
                    string punit = "";
                    string unitKey = FindKey(p.Data, "Unit");
                    if (unitKey != null && p.Data[unitKey].ValueKind == JsonValueKind.String)
                    {
                        punit = p.Data[unitKey].GetString();
                    }
                    if (string.IsNullOrEmpty(keyword) == false)
                    {
                        bool match = name.IndexOf(keyword, StringComparison.OrdinalIgnoreCase) >= 0
                            || address.IndexOf(keyword, StringComparison.OrdinalIgnoreCase) >= 0;
                        if (match == false)
                        {
                            continue;
                        }
                    }
                    if (string.IsNullOrEmpty(unit) == false && string.Equals(punit, unit, StringComparison.OrdinalIgnoreCase) == false)
                    {
                        continue;
                    }
                    hits.Add(new { code, name, address, unit = punit, collection = p.Collection, index = p.Index, sub_index = p.SubIndex });
                }
            }
            return McpResult.Ok(new { total = hits.Count, keyword, unit, points = hits });
        }

        McpResult DriveList(Dictionary<string, JsonElement> args)
        {
            string keyword = Str(args, "keyword");
            string brand = Str(args, "brand");
            IEnumerable<DriveListConfig> drives = DriveListConfig.ReadConfig();
            if (drives == null)
            {
                return McpResult.Err(T("DriveList.json 不存在或为空", "DriveList.json is missing or empty"));
            }
            List<object> list = new List<object>();
            foreach (DriveListConfig d in drives.OrderBy(n => n.DriveBrand).ThenBy(n => n.DriveName))
            {
                if (string.IsNullOrEmpty(brand) == false && (d.DriveBrand ?? "").IndexOf(brand, StringComparison.OrdinalIgnoreCase) < 0)
                {
                    continue;
                }
                if (string.IsNullOrEmpty(keyword) == false)
                {
                    string all = (d.DriveBrand ?? "") + " " + (d.DriveName ?? "") + " " + (d.DriveType ?? "") + " " + (d.Remark ?? "");
                    if (all.IndexOf(keyword, StringComparison.OrdinalIgnoreCase) < 0)
                    {
                        continue;
                    }
                }
                list.Add(new { brand = d.DriveBrand, name = d.DriveName, drive_type = d.DriveType, version = d.Version, remark = d.Remark });
            }
            return McpResult.Ok(new { total = list.Count, drives = list });
        }

        McpResult DataRecent(Dictionary<string, JsonElement> args)
        {
            int limit = Int(args, "limit", 20, 1, 500);
            string code = Str(args, "code") ?? "";
            string search = Str(args, "search") ?? "";
            bool? unsent = Bool(args, "unsent");
            List<BetterIOT.Common.IOTData> rows;
            long cached;
            long pending;
            lock (IotDb.SyncRoot)
            {
                rows = ctx.Db.Recent(limit, code, search, unsent);
                cached = ctx.Db.CountAll();
                pending = ctx.Db.CountUnsent();
            }
            return McpResult.Ok(new
            {
                serverTime = DateTime.Now,
                limit,
                code,
                search,
                unsent,
                total = rows.Count,
                cachedRows = cached,
                pendingRows = pending,
                rows = rows.Select(r => new
                {
                    driveCode = r.DriveCode,
                    driveType = r.DriveType,
                    dataName = r.DataName,
                    dataCode = r.DataCode,
                    dataValue = r.DataValue,
                    unit = r.Unit,
                    time = r.GTime,
                    sended = r.Sended
                }).ToList()
            });
        }

        McpResult DataSummary(Dictionary<string, JsonElement> args)
        {
            string only = Str(args, "code");
            List<IotDb.DriveStat> stats;
            long cached;
            long pending;
            lock (IotDb.SyncRoot)
            {
                stats = ctx.Db.StatsByDrive();
                cached = ctx.Db.CountAll();
                pending = ctx.Db.CountUnsent();
            }
            if (string.IsNullOrEmpty(only) == false)
            {
                stats = stats.Where(s => string.Equals(s.DriveCode, only, StringComparison.OrdinalIgnoreCase)).ToList();
            }
            return McpResult.Ok(new
            {
                serverTime = DateTime.Now,
                cachedRows = cached,
                pendingRows = pending,
                total = stats.Count,
                byDrive = stats
            });
        }

        McpResult EventsList(Dictionary<string, JsonElement> args)
        {
            int limit = Int(args, "limit", 50, 1, ServiceEventStore.Capacity);
            string level = Str(args, "level");
            if (string.IsNullOrEmpty(level) || level == "all")
            {
                level = "";
            }
            var items = Program.Events.List(level, limit);
            return McpResult.Ok(new
            {
                serverTime = DateTime.Now,
                total = items.Count,
                capacity = ServiceEventStore.Capacity,
                level,
                events = items.Select(e => new { time = e.Time, level = e.Level, source = e.Source, code = e.Code, text = e.Text }).ToList()
            });
        }

        McpResult McpStatus()
        {
            McpStatusView s = ctx.Runtime.Snapshot();
            return McpResult.Ok(new
            {
                enabled = s.enabled,
                running = s.running,
                port = s.port,
                path = s.path,
                url = s.url,
                tools = McpCatalog.All.Count,
                readTools = McpCatalog.All.Count(n => n.kind == "read"),
                writeTools = McpCatalog.All.Count(n => n.kind == "write"),
                tokenRequired = s.tokenRequired,
                startedAt = s.startedAt,
                error = s.error,
                updatedAt = s.updatedAt,
                logDays = McpCallLog.RetentionDays(),
                logDir = McpCallLog.Dir(),
                logFiles = McpCallLog.Files(),
                recentCalls = McpCallLog.Read(20, "", false)
            });
        }

        McpResult AssistantRoute(Dictionary<string, JsonElement> args)
        {
            string question = Str(args, "question");
            if (string.IsNullOrWhiteSpace(question))
            {
                return McpResult.Err(T("需要 question 参数", "The question parameter is required"));
            }
            int topK = Int(args, "top_k", 3, 1, 10);
            return McpResult.Ok(McpRouter.Route(question, topK));
        }

        //================ 写：设备驱动 ==================
        McpResult DeviceStart(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            if (File.Exists(ConfigApi.ConfigFile(code)) == false)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            bool started = ctx.Status.StartDevice(code);
            Program.Events.Add("info", "MCP", code, T("通过 MCP 工具 device.start 启动驱动", "Driver started through the MCP tool device.start"));
            return started
                ? McpResult.Ok(new { code, running = true, device = ConfigApi.BuildDevice(code, Running()) }, T("驱动已启动", "Driver started"))
                : McpResult.Err(T("驱动启动失败（进程未能启动，请检查 DriveType 与驱动目录）", "The driver failed to start (the process did not launch; check the DriveType and the driver directory)"));
        }

        McpResult DeviceStop(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            if (File.Exists(ConfigApi.ConfigFile(code)) == false)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            bool stopped = ctx.Status.StopDevice(code);
            Program.Events.Add("warn", "MCP", code, T("通过 MCP 工具 device.stop 停止驱动", "Driver stopped through the MCP tool device.stop"));
            return stopped
                ? McpResult.Ok(new { code, running = false }, T("驱动已停止", "Driver stopped"))
                : McpResult.Err(T("该设备当前没有运行中的驱动进程", "This device has no running driver process"), new { code, running = false });
        }

        McpResult DeviceRestart(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            if (File.Exists(ConfigApi.ConfigFile(code)) == false)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            ctx.Status.StopDevice(code);
            bool started = ctx.Status.StartDevice(code);
            Program.Events.Add("info", "MCP", code, T("通过 MCP 工具 device.restart 重启驱动", "Driver restarted through the MCP tool device.restart"));
            return started
                ? McpResult.Ok(new { code, running = true, device = ConfigApi.BuildDevice(code, Running()) }, T("驱动已重启", "Driver restarted"))
                : McpResult.Err(T("驱动重启失败", "The driver failed to restart"));
        }

        McpResult DeviceCreate(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法（只允许字母、数字、下划线、连字符）", "Invalid device code (only letters, digits, underscore and hyphen are allowed)"));
            }
            if (File.Exists(ConfigApi.ConfigFile(code)))
            {
                return McpResult.Err(T("设备已存在: " + code + "，修改请用 device.update", "Device already exists: " + code + ". Use device.update to change it"));
            }
            Dictionary<string, JsonElement> props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            string driveType = Str(args, "drive_type");
            if (string.IsNullOrWhiteSpace(driveType))
            {
                return McpResult.Err(T("需要 drive_type", "The drive_type parameter is required"));
            }
            props["DriveType"] = Parse(JsonSerializer.Serialize(driveType));
            string remark = Str(args, "remark");
            props["ReMark"] = Parse(JsonSerializer.Serialize(remark ?? ""));
            props["CycleTime"] = Parse(JsonSerializer.Serialize(Int(args, "cycle_time", 1000, 100, 3600000)));
            List<JsonElement> points = Arr(args, "points");
            if (points != null && points.Count > 0)
            {
                ApplyPoints(props, driveType, points);
            }
            DeviceSaveResult r = ConfigApi.SaveDevice(code, JsonSerializer.Serialize(props), ctx.Status, ctx.lang);
            return SaveDeviceResult(code, r);
        }

        McpResult DeviceUpdate(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            Dictionary<string, JsonElement> props = ReadDeviceProps(code);
            if (props == null)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            Dictionary<string, JsonElement> patch = Obj(args, "patch");
            if (patch == null || patch.Count == 0)
            {
                return McpResult.Err(T("需要 patch 参数（要修改的字段）", "The patch parameter is required (the fields to change)"));
            }
            foreach (KeyValuePair<string, JsonElement> kv in patch)
            {
                string actual = FindKey(props, kv.Key);
                if (actual != null)
                {
                    props.Remove(actual);
                }
                props[kv.Key] = kv.Value.Clone();
            }
            DeviceSaveResult r = ConfigApi.SaveDevice(code, JsonSerializer.Serialize(props), ctx.Status, ctx.lang);
            return SaveDeviceResult(code, r);
        }

        McpResult DeviceCycleSet(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            Dictionary<string, JsonElement> props = ReadDeviceProps(code);
            if (props == null)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            int cycle = Int(args, "cycle_time", 0, 0, 3600000);
            if (cycle < 100)
            {
                return McpResult.Err(T("需要 cycle_time（毫秒，最小 100）", "cycle_time is required (milliseconds, minimum 100)"));
            }
            string actual = FindKey(props, "CycleTime");
            if (actual != null)
            {
                props.Remove(actual);
            }
            props["CycleTime"] = Parse(JsonSerializer.Serialize(cycle));
            DeviceSaveResult r = ConfigApi.SaveDevice(code, JsonSerializer.Serialize(props), ctx.Status, ctx.lang);
            return SaveDeviceResult(code, r);
        }

        McpResult DeviceDelete(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            if (File.Exists(ConfigApi.ConfigFile(code)) == false)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            ctx.Status.StopDevice(code);
            File.Delete(ConfigApi.ConfigFile(code));
            lock (Program.DriveOnlineInfo)
            {
                Program.DriveOnlineInfo.Remove(code);
            }
            Program.Events.Add("warn", "MCP", code, T("通过 MCP 工具 device.delete 删除设备配置并停止驱动", "Device configuration deleted and driver stopped through the MCP tool device.delete"));
            return McpResult.Ok(new { code, deleted = true }, T("设备已删除", "Device deleted"));
        }

        McpResult SaveDeviceResult(string code, DeviceSaveResult r)
        {
            if (r.Error != null)
            {
                return McpResult.Err(r.Error);
            }
            return McpResult.Ok(new
            {
                code,
                started = r.Started,
                preserved = r.Preserved,
                running = r.Started,
                device = r.Device
            }, r.Preserved.Count > 0
                ? T("配置已保存（未提交的点位已沿用原配置）", "Configuration saved (the data points that were not submitted are kept from the previous configuration)")
                : T("配置已保存，驱动已按新配置重启", "Configuration saved; the driver restarted with the new configuration"));
        }

        /// <summary>
        /// 按协议把统一的点位描述写进对应集合字段。
        /// </summary>
        static void ApplyPoints(Dictionary<string, JsonElement> props, string driveType, List<JsonElement> points)
        {
            bool simulator = driveType.IndexOf("Simulator", StringComparison.OrdinalIgnoreCase) >= 0;
            bool commandStyle = driveType.IndexOf("ModBus", StringComparison.OrdinalIgnoreCase) >= 0
                || driveType.IndexOf("DLT645", StringComparison.OrdinalIgnoreCase) >= 0;
            List<Dictionary<string, object>> items = new List<Dictionary<string, object>>();
            foreach (JsonElement p in points)
            {
                if (p.ValueKind != JsonValueKind.Object)
                {
                    continue;
                }
                items.Add(ToPointObject(ToProps(p), simulator, commandStyle));
            }
            string key = simulator ? "Tags" : (commandStyle ? "Commands" : "Results");
            props.Remove(key);
            props[key] = Parse(JsonSerializer.Serialize(items));
        }

        static Dictionary<string, object> ToPointObject(Dictionary<string, JsonElement> p, bool simulator, bool commandStyle)
        {
            //只写设备配置里真实存在的字段名：工具入参用 snake_case，配置文件用 PascalCase，
            //把入参原样落进配置会让同一个点位出现 address / Address 两个键。
            Dictionary<string, object> o = new Dictionary<string, object>();
            o["Name"] = PointStr(p, "name", "");
            o["Address"] = PointStr(p, "address", "");
            o["Unit"] = PointStr(p, "unit", "");
            if (simulator)
            {
                o["Min"] = PointVal(p, 0, "min");
                o["Max"] = PointVal(p, 100, "max");
                o["Decimals"] = PointVal(p, 2, "decimals");
            }
            else if (commandStyle)
            {
                o["Addr"] = PointStr(p, "addr", "0x01");
                o["StartR"] = PointStr(p, "start_r", "40001");
                o["ReadLen"] = PointVal(p, 1, "read_len");
            }
            else
            {
                o["DB"] = PointStr(p, "db", "DB1");
                o["Start"] = PointStr(p, "start", "0");
                o["Len"] = PointVal(p, 4, "len");
                o["DataType"] = PointStr(p, "data_type", "FLOAT");
                o["Format"] = PointStr(p, "format", "");
            }
            return o;
        }

        static string PointStr(Dictionary<string, JsonElement> p, string key, string fallback)
        {
            string k = FindKey(p, key);
            if (k == null || p[k].ValueKind != JsonValueKind.String)
            {
                return fallback;
            }
            return p[k].GetString();
        }

        static object PointVal(Dictionary<string, JsonElement> p, object fallback, string key)
        {
            string k = FindKey(p, key);
            return k == null ? fallback : Describe(p[k]);
        }

        //================ 写：点位 ==================
        McpResult PointAdd(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            Dictionary<string, JsonElement> props = ReadDeviceProps(code);
            if (props == null)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            Dictionary<string, JsonElement> point = Obj(args, "point");
            if (point == null)
            {
                return McpResult.Err(T("需要 point 参数", "The point parameter is required"));
            }
            string address = PointAddress(point);
            if (string.IsNullOrWhiteSpace(address))
            {
                return McpResult.Err(T("点位缺少 address", "The data point has no address"));
            }
            string driveType = props.TryGetValue("DriveType", out JsonElement t) && t.ValueKind == JsonValueKind.String ? t.GetString() : "";
            if (Flatten(props).Any(p => string.Equals(PointAddress(p.Data), address, StringComparison.OrdinalIgnoreCase)))
            {
                return McpResult.Err(T("该设备已存在地址为 " + address + " 的点位", "This device already has a data point with the address " + address));
            }
            string collection = PointKeys.FirstOrDefault(k => FindKey(props, k) != null);
            if (collection == null)
            {
                collection = driveType.IndexOf("Simulator", StringComparison.OrdinalIgnoreCase) >= 0 ? "Tags"
                    : (driveType.IndexOf("ModBus", StringComparison.OrdinalIgnoreCase) >= 0 || driveType.IndexOf("DLT645", StringComparison.OrdinalIgnoreCase) >= 0 ? "Commands" : "Results");
            }
            string actual = FindKey(props, collection) ?? collection;
            List<Dictionary<string, object>> items = new List<Dictionary<string, object>>();
            if (props[actual].ValueKind == JsonValueKind.Array)
            {
                foreach (JsonElement item in props[actual].EnumerateArray())
                {
                    items.Add(ToProps(item).ToDictionary(kv => kv.Key, kv => Describe(kv.Value)));
                }
            }
            items.Add(ToPointObject(point,
                driveType.IndexOf("Simulator", StringComparison.OrdinalIgnoreCase) >= 0,
                string.Equals(collection, "Commands", StringComparison.OrdinalIgnoreCase)));
            props.Remove(actual);
            props[actual] = Parse(JsonSerializer.Serialize(items));
            DeviceSaveResult r = ConfigApi.SaveDevice(code, JsonSerializer.Serialize(props), ctx.Status, ctx.lang);
            if (r.Error != null)
            {
                return McpResult.Err(r.Error);
            }
            Program.Events.Add("info", "MCP", code, T("通过 MCP 工具 point.add 新增点位 " + address, "Data point " + address + " added through the MCP tool point.add"));
            return McpResult.Ok(new { code, address, points = CountPoints(props) }, T("点位已新增", "Data point added"));
        }

        McpResult PointUpdate(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            Dictionary<string, JsonElement> props = ReadDeviceProps(code);
            if (props == null)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            string address = Str(args, "address");
            Dictionary<string, JsonElement> changes = Obj(args, "changes");
            if (string.IsNullOrWhiteSpace(address))
            {
                return McpResult.Err(T("需要 address", "The address parameter is required"));
            }
            if (changes == null || changes.Count == 0)
            {
                return McpResult.Err(T("需要 changes 参数", "The changes parameter is required"));
            }
            PointRef target = Flatten(props).FirstOrDefault(p => string.Equals(PointAddress(p.Data), address, StringComparison.OrdinalIgnoreCase));
            if (target == null)
            {
                return McpResult.Err(T("点位不存在: " + address, "Data point not found: " + address));
            }
            if (!ApplyPointChange(props, target, changes))
            {
                return McpResult.Err(T("点位修改失败", "The data point could not be changed"));
            }
            DeviceSaveResult r = ConfigApi.SaveDevice(code, JsonSerializer.Serialize(props), ctx.Status, ctx.lang);
            if (r.Error != null)
            {
                return McpResult.Err(r.Error);
            }
            Program.Events.Add("info", "MCP", code, T("通过 MCP 工具 point.update 修改点位 " + address + "（" + string.Join("/", changes.Keys) + "）", "Data point " + address + " changed (" + string.Join("/", changes.Keys) + ") through the MCP tool point.update"));
            return McpResult.Ok(new { code, address, changed = changes.Keys.ToList(), points = CountPoints(props) }, T("点位已修改", "Data point changed"));
        }

        /// <summary>
        /// 把 changes 写回原始集合中的那一条点位（Modbus 需要写进命令的 Results 子项）。
        /// </summary>
        static bool ApplyPointChange(Dictionary<string, JsonElement> props, PointRef target, Dictionary<string, JsonElement> changes)
        {
            string actual = FindKey(props, target.Collection);
            if (actual == null)
            {
                return false;
            }
            List<Dictionary<string, object>> items = props[actual].EnumerateArray()
                .Select(e => ToProps(e).ToDictionary(kv => kv.Key, kv => Describe(kv.Value)))
                .ToList();
            if (target.SubIndex < 0)
            {
                foreach (KeyValuePair<string, JsonElement> kv in changes)
                {
                    string key = items[target.Index].Keys.FirstOrDefault(k => string.Equals(k, kv.Key, StringComparison.OrdinalIgnoreCase)) ?? kv.Key;
                    items[target.Index][key] = Describe(kv.Value);
                }
            }
            else
            {
                string subKey = items[target.Index].Keys.FirstOrDefault(k => string.Equals(k, target.SubKey, StringComparison.OrdinalIgnoreCase));
                if (subKey == null)
                {
                    return false;
                }
                List<Dictionary<string, object>> subs = ((IEnumerable<object>)items[target.Index][subKey])
                    .Select(o => o is JsonElement je ? ToProps(je).ToDictionary(kv => kv.Key, kv => Describe(kv.Value)) : (Dictionary<string, object>)o)
                    .ToList();
                foreach (KeyValuePair<string, JsonElement> kv in changes)
                {
                    string key = subs[target.SubIndex].Keys.FirstOrDefault(k => string.Equals(k, kv.Key, StringComparison.OrdinalIgnoreCase)) ?? kv.Key;
                    subs[target.SubIndex][key] = Describe(kv.Value);
                }
                items[target.Index][subKey] = subs;
            }
            props.Remove(actual);
            props[actual] = Parse(JsonSerializer.Serialize(items));
            return true;
        }

        McpResult PointRemove(Dictionary<string, JsonElement> args)
        {
            string code = ConfigApi.SafeCode(Str(args, "code") ?? "");
            if (code == null)
            {
                return McpResult.Err(T("设备编号不合法", "Invalid device code"));
            }
            Dictionary<string, JsonElement> props = ReadDeviceProps(code);
            if (props == null)
            {
                return McpResult.Err(T("设备配置不存在: " + code, "Device configuration not found: " + code));
            }
            string address = Str(args, "address");
            if (string.IsNullOrWhiteSpace(address))
            {
                return McpResult.Err(T("需要 address", "The address parameter is required"));
            }
            PointRef target = Flatten(props).FirstOrDefault(p => string.Equals(PointAddress(p.Data), address, StringComparison.OrdinalIgnoreCase));
            if (target == null)
            {
                return McpResult.Err(T("点位不存在: " + address, "Data point not found: " + address));
            }
            string actual = FindKey(props, target.Collection);
            List<Dictionary<string, object>> items = props[actual].EnumerateArray()
                .Select(e => ToProps(e).ToDictionary(kv => kv.Key, kv => Describe(kv.Value)))
                .ToList();
            if (target.SubIndex < 0)
            {
                items.RemoveAt(target.Index);
            }
            else
            {
                string subKey = items[target.Index].Keys.FirstOrDefault(k => string.Equals(k, target.SubKey, StringComparison.OrdinalIgnoreCase));
                if (subKey == null)
                {
                    return McpResult.Err(T("点位修改失败", "The data point could not be changed"));
                }
                List<Dictionary<string, object>> subs = ((IEnumerable<object>)items[target.Index][subKey])
                    .Select(o => o is JsonElement je ? ToProps(je).ToDictionary(kv => kv.Key, kv => Describe(kv.Value)) : (Dictionary<string, object>)o)
                    .ToList();
                subs.RemoveAt(target.SubIndex);
                if (subs.Count == 0)
                {
                    items.RemoveAt(target.Index);
                }
                else
                {
                    items[target.Index][subKey] = subs;
                }
            }
            props.Remove(actual);
            props[actual] = Parse(JsonSerializer.Serialize(items));
            DeviceSaveResult r = ConfigApi.SaveDevice(code, JsonSerializer.Serialize(props), ctx.Status, ctx.lang);
            if (r.Error != null)
            {
                return McpResult.Err(r.Error);
            }
            Program.Events.Add("warn", "MCP", code, T("通过 MCP 工具 point.remove 删除点位 " + address, "Data point " + address + " deleted through the MCP tool point.remove"));
            return McpResult.Ok(new { code, address, removed = true, points = CountPoints(props) }, T("点位已删除", "Data point deleted"));
        }

        //================ 写：主配置 ==================
        McpResult ConfigUpdate(Dictionary<string, JsonElement> args)
        {
            Dictionary<string, JsonElement> patch = Obj(args, "patch");
            if (patch == null || patch.Count == 0)
            {
                return McpResult.Err(T("需要 patch 参数", "The patch parameter is required"));
            }
            return ApplyConfigPatch(patch);
        }

        McpResult ApplyConfigPatch(Dictionary<string, JsonElement> patch)
        {
            ConfigSaveResult r = ConfigApi.SaveConfig(JsonSerializer.Serialize(patch), ctx.lang);
            if (r.Error != null)
            {
                return McpResult.Err(r.Error);
            }
            ctx.Runtime.RequestReload();
            return McpResult.Ok(new { config = r.Config, note = r.Note }, T("配置已保存", "Configuration saved"));
        }

        static void Put(Dictionary<string, JsonElement> patch, string key, JsonElement value)
        {
            if (value.ValueKind != JsonValueKind.Null)
            {
                patch[key] = value.Clone();
            }
        }

        McpResult MqttSet(Dictionary<string, JsonElement> args)
        {
            Dictionary<string, JsonElement> patch = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            bool? enable = Bool(args, "enable");
            if (enable.HasValue)
            {
                patch["MQTTEnable"] = Parse(JsonSerializer.Serialize(enable.Value));
            }
            if (Str(args, "server") != null)
            {
                patch["MQTTerver"] = Parse(JsonSerializer.Serialize(Str(args, "server")));
            }
            if (args != null && args.TryGetValue("port", out JsonElement port))
            {
                patch["MQTTPort"] = port.Clone();
            }
            if (Str(args, "user") != null)
            {
                patch["MQTTUsr"] = Parse(JsonSerializer.Serialize(Str(args, "user")));
            }
            if (Str(args, "password") != null)
            {
                patch["MQTTPsw"] = Parse(JsonSerializer.Serialize(Str(args, "password")));
            }
            if (Str(args, "client_id") != null)
            {
                patch["ClientId"] = Parse(JsonSerializer.Serialize(Str(args, "client_id")));
            }
            if (Str(args, "topic") != null)
            {
                patch["Topic_IOTDATA"] = Parse(JsonSerializer.Serialize(Str(args, "topic")));
            }
            if (patch.Count == 0)
            {
                return McpResult.Err(T("没有需要修改的 MQTT 参数", "There are no MQTT parameters to change"));
            }
            return ApplyConfigPatch(patch);
        }

        McpResult InfluxSet(Dictionary<string, JsonElement> args)
        {
            Dictionary<string, JsonElement> patch = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            bool? enable = Bool(args, "enable");
            if (enable.HasValue)
            {
                patch["InfluxEnable"] = Parse(JsonSerializer.Serialize(enable.Value));
            }
            if (Str(args, "url") != null)
            {
                patch["InfluxUrl"] = Parse(JsonSerializer.Serialize(Str(args, "url")));
            }
            if (Str(args, "token") != null)
            {
                patch["InfluxToken"] = Parse(JsonSerializer.Serialize(Str(args, "token")));
            }
            if (Str(args, "org") != null)
            {
                patch["InfluxOrg"] = Parse(JsonSerializer.Serialize(Str(args, "org")));
            }
            if (Str(args, "bucket") != null)
            {
                patch["InfluxBucket"] = Parse(JsonSerializer.Serialize(Str(args, "bucket")));
            }
            if (patch.Count == 0)
            {
                return McpResult.Err(T("没有需要修改的 InfluxDB 参数", "There are no InfluxDB parameters to change"));
            }
            return ApplyConfigPatch(patch);
        }

        McpResult UdpSet(Dictionary<string, JsonElement> args)
        {
            Dictionary<string, JsonElement> patch = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            bool? enable = Bool(args, "enable");
            if (enable.HasValue)
            {
                patch["UdpEnable"] = Parse(JsonSerializer.Serialize(enable.Value));
            }
            if (args != null && args.TryGetValue("port", out JsonElement port) && port.ValueKind == JsonValueKind.Number)
            {
                patch["UdpListenPort"] = port.Clone();
            }
            if (patch.Count == 0)
            {
                return McpResult.Err(T("没有需要修改的 UDP 参数", "There are no UDP parameters to change"));
            }
            return ApplyConfigPatch(patch);
        }

        McpResult WebSet(Dictionary<string, JsonElement> args)
        {
            Dictionary<string, JsonElement> patch = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            if (Str(args, "url") != null)
            {
                patch["WebUrl"] = Parse(JsonSerializer.Serialize(Str(args, "url")));
            }
            if (Str(args, "api_key") != null)
            {
                patch["WebApiKey"] = Parse(JsonSerializer.Serialize(Str(args, "api_key")));
            }
            if (Bool(args, "clear_api_key") == true)
            {
                patch["WebApiKey"] = Parse(JsonSerializer.Serialize(""));
            }
            if (patch.Count == 0)
            {
                return McpResult.Err(T("没有需要修改的 Web 参数", "There are no Web parameters to change"));
            }
            return ApplyConfigPatch(patch);
        }

        McpResult CacheClear(Dictionary<string, JsonElement> args)
        {
            string scope = Str(args, "scope") ?? "sended";
            long beforeAll;
            long beforePending;
            int deleted;
            lock (IotDb.SyncRoot)
            {
                beforeAll = ctx.Db.CountAll();
                beforePending = ctx.Db.CountUnsent();
                if (scope == "oldest_unsent")
                {
                    deleted = ctx.Db.DeleteOldestUnsent(Int(args, "count", 100, 1, 5000));
                }
                else
                {
                    deleted = ctx.Db.DeleteSended();
                }
            }
            Program.Events.Add("info", "MCP", "", T("通过 MCP 工具 cache.clear 清理缓存 " + scope + "，删除 " + deleted + " 条", "Cache cleared (" + scope + ") through the MCP tool cache.clear, " + deleted + " rows deleted"));
            return McpResult.Ok(new
            {
                scope,
                deleted,
                cachedRowsBefore = beforeAll,
                pendingRowsBefore = beforePending,
                cachedRowsAfter = beforeAll - deleted,
                pendingRowsAfter = beforePending - (scope == "oldest_unsent" ? deleted : 0)
            }, T("缓存已清理", "Cache cleared"));
        }

        //================ 写：MCP 自身 ==================
        McpResult McpStart(Dictionary<string, JsonElement> args)
        {
            Dictionary<string, JsonElement> patch = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            patch["McpEnable"] = Parse(JsonSerializer.Serialize(true));
            if (args != null && args.TryGetValue("port", out JsonElement port) && port.ValueKind == JsonValueKind.Number)
            {
                patch["McpPort"] = port.Clone();
            }
            if (Str(args, "path") != null)
            {
                patch["McpPath"] = Parse(JsonSerializer.Serialize(Str(args, "path")));
            }
            if (Str(args, "token") != null)
            {
                patch["McpToken"] = Parse(JsonSerializer.Serialize(Str(args, "token")));
            }
            ConfigSaveResult r = ConfigApi.SaveConfig(JsonSerializer.Serialize(patch), ctx.lang);
            if (r.Error != null)
            {
                return McpResult.Err(r.Error);
            }
            ctx.Runtime.RequestReload();
            return McpResult.Ok(new { config = r.Config, status = ctx.Runtime.Snapshot() }, T("MCP 已请求启动，稍后生效", "MCP start requested; it takes effect shortly"));
        }

        McpResult McpStop()
        {
            Dictionary<string, JsonElement> patch = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            patch["McpEnable"] = Parse(JsonSerializer.Serialize(false));
            ConfigSaveResult r = ConfigApi.SaveConfig(JsonSerializer.Serialize(patch), ctx.lang);
            if (r.Error != null)
            {
                return McpResult.Err(r.Error);
            }
            ctx.Runtime.RequestReload();
            return McpResult.Ok(new { config = r.Config, status = ctx.Runtime.Snapshot() }, T("MCP 已请求停止，稍后生效", "MCP stop requested; it takes effect shortly"));
        }
    }
}
