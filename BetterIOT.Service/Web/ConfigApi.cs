using BetterIOT.Common.Base;
using BetterIOT.Service.Config;
using BetterIOT.Service.Core;
using BetterIOT.Service.Mcp;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;

namespace BetterIOT.Service.Web
{
    /// <summary>
    /// 设备配置项（Web 配置管理端使用的视图模型）
    /// </summary>
    public class DeviceInfo
    {
        public string DriveCode { get; set; }
        public string DriveType { get; set; }
        public string ReMark { get; set; }
        public int CycleTime { get; set; }
        public bool Running { get; set; }
        public DateTime? LastSeen { get; set; }
    }

    /// <summary>
    /// Web 配置管理端：读写 Config.json、维护 DriveConfig/*.json、启停设备驱动、查看运行状态。
    /// 对应 README 中"协议集成完毕后开发 web 设置部分"的规划。
    /// </summary>
    public static class ConfigApi
    {
        static readonly JsonSerializerOptions JsonRead = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        static readonly JsonSerializerOptions JsonWrite = new JsonSerializerOptions { WriteIndented = true };

        /// <summary>
        /// 配置类接口的请求体上限，避免一个异常大的请求把服务内存吃掉
        /// </summary>
        const long MaxBodyBytes = 64 * 1024;

        /// <summary>
        /// 设备编号规则（与 Web 配置端 src/domain/pointSchema.js 的 validateDeviceForm 相同）
        /// </summary>
        static readonly System.Text.RegularExpressions.Regex CodePattern =
            new System.Text.RegularExpressions.Regex("^[A-Za-z0-9_-]+$", System.Text.RegularExpressions.RegexOptions.Compiled);

        /// <summary>
        /// 各协议驱动的点位集合字段。PUT 设备配置时用于判断「请求是否漏掉了点位」。
        /// </summary>
        static readonly string[] PointKeys = { "Tags", "Results", "Commands", "Nodes" };

        /// <summary>按请求语言返回文案：lang 以 en 开头返回英文，否则返回中文（中文分支与既有输出逐字一致）</summary>
        static string T(string lang, string zh, string en)
        {
            return McpCatalog.IsEn(lang) ? en : zh;
        }

        internal static string DriveConfigDir => AppDomain.CurrentDomain.BaseDirectory + "/DriveConfig/";

        internal static string SafeCode(string code)
        {
            if (string.IsNullOrWhiteSpace(code))
            {
                return null;
            }
            //与 Web 配置端的编号规则保持一致：只允许字母数字、下划线、连字符。
            //否则 "BAD CODE"、"A B" 这类带空格的编号会走到「文件不存在」的 404，
            //而不是明确告诉调用方编号不合法。
            if (!CodePattern.IsMatch(code))
            {
                return null;
            }
            if (code != Path.GetFileNameWithoutExtension(code) || code.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            {
                return null;
            }
            return code;
        }

        internal static string ConfigFile(string code) => DriveConfigDir + code + ".json";

        /// <summary>
        /// 请求中没有出现点位集合字段（Tags / Results / Commands / Nodes）时，把原配置里的点位补回来。
        ///
        /// PUT /api/devices/{code} 按请求原文覆盖配置文件，这是各协议字段差异太大带来的必要行为；
        /// 但脚本或上位机常常只想改一个连接参数（例如只提交 IP 与 CycleTime），
        /// 那样会把已经配好的点位全部清空，设备表现为「点位数=0」、不再产生任何数据。
        ///
        /// 只在 DriveType 未变时保护：换了协议，旧协议的点位结构对新驱动没有意义。
        /// 返回被沿用的字段名，供接口响应与运行事件说明发生了什么。
        /// </summary>
        static List<string> PreservePointCollections(string code, string driveType, Dictionary<string, JsonElement> props, string lang)
        {
            List<string> preserved = new List<string>();
            string file = ConfigFile(code);
            if (File.Exists(file) == false)
            {
                return preserved;
            }

            JsonDocument old;
            try
            {
                old = JsonDocument.Parse(File.ReadAllText(file));
            }
            catch (Exception ex)
            {
                Program.Events.Add("warn", "ConfigApi", code, T(lang, "读取原设备配置失败，未做点位保护：", "Failed to read the original device configuration, no data point protection applied: ") + ex.Message);
                return preserved;
            }

            using (old)
            {
                if (old.RootElement.ValueKind != JsonValueKind.Object)
                {
                    return preserved;
                }
                if (old.RootElement.TryGetProperty("DriveType", out JsonElement oldType) == false
                    || oldType.ValueKind != JsonValueKind.String
                    || oldType.GetString() != driveType)
                {
                    return preserved;
                }

                foreach (string key in PointKeys)
                {
                    if (props.ContainsKey(key))
                    {
                        continue;
                    }
                    foreach (JsonProperty p in old.RootElement.EnumerateObject())
                    {
                        if (string.Equals(p.Name, key, StringComparison.OrdinalIgnoreCase) == false
                            || p.Value.ValueKind != JsonValueKind.Array)
                        {
                            continue;
                        }
                        props[key] = p.Value.Clone();
                        preserved.Add(key);
                        break;
                    }
                }
            }
            return preserved;
        }

        public static void MapBetterIotApi(this WebApplication app)
        {
            //安全：限制请求体大小；配置了 WebApiKey 时校验 X-API-Key
            app.Use(async (ctx, next) =>
            {
                if (ctx.Request.Path.StartsWithSegments("/api"))
                {
                    var bodyLimit = ctx.Features.Get<IHttpMaxRequestBodySizeFeature>();
                    if (bodyLimit != null && bodyLimit.IsReadOnly == false)
                    {
                        //语料评测会一次提交几百条问题，路由批量接口单独放宽上限
                        bodyLimit.MaxRequestBodySize = ctx.Request.Path.StartsWithSegments("/api/mcp/route") ? 8 * 1024 * 1024 : MaxBodyBytes;
                    }

                    string key = Program.configInfo.WebApiKey;
                    if (string.IsNullOrEmpty(key) == false)
                    {
                        string given = ctx.Request.Headers["X-API-Key"].ToString();
                        if (string.Equals(given, key, StringComparison.Ordinal) == false)
                        {
                            ctx.Response.StatusCode = 401;
                            await ctx.Response.WriteAsync("{\"error\":\"" + T(McpCatalog.RequestLang(ctx), "缺少或错误的 X-API-Key", "Missing or invalid X-API-Key") + "\"}");
                            return;
                        }
                    }
                }
                await next();
            });

            //---- 主配置 ----
            app.MapGet("/api/config", () => Results.Json(Program.configInfo));

            app.MapPut("/api/config", async (HttpContext ctx) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                string body = await new StreamReader(ctx.Request.Body).ReadToEndAsync();
                ConfigSaveResult r = SaveConfig(body, lang);
                if (r.Error != null)
                {
                    return Results.Json(new { error = r.Error }, statusCode: 400);
                }
                return Results.Json(new { ok = true, config = r.Config, note = r.Note });
            });

            //---- 驱动清单（只读，来自 DriveList.json）----
            app.MapGet("/api/drives", () =>
            {
                IEnumerable<DriveListConfig> list = DriveListConfig.ReadConfig();
                if (list == null)
                {
                    return Results.Json(new List<DriveListConfig>());
                }
                return Results.Json(list.OrderBy(n => n.DriveBrand).ThenBy(n => n.DriveName));
            });

            //---- 设备配置 ----
            app.MapGet("/api/devices", (DriveStatusService status) => Results.Json(ListDevices(RunningCodes(status))));

            app.MapGet("/api/devices/{code}", (string code, HttpContext ctx) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = T(lang, "设备编号不合法", "Invalid device code") }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = T(lang, "设备配置不存在", "Device configuration not found") }, statusCode: 404);
                }
                return Results.Content(File.ReadAllText(ConfigFile(safe)), "application/json; charset=utf-8");
            });

            app.MapPut("/api/devices/{code}", async (string code, HttpContext ctx, DriveStatusService status) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = T(lang, "设备编号不合法", "Invalid device code") }, statusCode: 400);
                }

                string body = await new StreamReader(ctx.Request.Body).ReadToEndAsync();
                DeviceSaveResult r = SaveDevice(safe, body, status, lang);
                if (r.Error != null)
                {
                    return Results.Json(new { error = r.Error }, statusCode: r.Status);
                }
                return Results.Json(new { ok = true, started = r.Started, preserved = r.Preserved, device = r.Device },
                    statusCode: r.Status);
            });

            app.MapDelete("/api/devices/{code}", (string code, HttpContext ctx, DriveStatusService status) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = T(lang, "设备编号不合法", "Invalid device code") }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = T(lang, "设备配置不存在", "Device configuration not found") }, statusCode: 404);
                }
                status.StopDevice(safe);
                File.Delete(ConfigFile(safe));
                lock (Program.DriveOnlineInfo)
                {
                    Program.DriveOnlineInfo.Remove(safe);
                }
                Program.Events.Add("warn", "ConfigApi", safe, T(lang, "设备配置已删除，驱动进程已停止（DELETE /api/devices/", "Device configuration deleted, driver process stopped (DELETE /api/devices/") + safe + T(lang, "）", ")"));
                return Results.Json(new { ok = true });
            });

            //---- 驱动启停（走 DriveStatusService，与总线 ctrl/start、ctrl/stop 同一入口）----
            app.MapPost("/api/devices/{code}/start", (string code, HttpContext ctx, DriveStatusService status) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = T(lang, "设备编号不合法", "Invalid device code") }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = T(lang, "设备配置不存在", "Device configuration not found") }, statusCode: 404);
                }
                bool started = status.StartDevice(safe);
                var running = RunningCodes(status);
                return Results.Json(new { ok = started, started, device = started ? BuildDevice(safe, running) : null },
                    statusCode: started ? 200 : 409);
            });

            app.MapPost("/api/devices/{code}/stop", (string code, HttpContext ctx, DriveStatusService status) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = T(lang, "设备编号不合法", "Invalid device code") }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = T(lang, "设备配置不存在", "Device configuration not found") }, statusCode: 404);
                }
                bool stopped = status.StopDevice(safe);
                return Results.Json(new { ok = stopped, stopped }, statusCode: stopped ? 200 : 409);
            });

            //---- 运行状态 ----
            app.MapGet("/api/status", (DriveStatusService status, LocalDB.IotDb iotDb) =>
            {
                //先取进程快照（processLock），再取在线表（DriveOnlineInfo 锁），顺序与心跳线程一致，避免交叉加锁
                List<string> running = status.GetRunningDrives();
                Dictionary<string, DateTime> online;
                lock (Program.DriveOnlineInfo)
                {
                    online = new Dictionary<string, DateTime>(Program.DriveOnlineInfo);
                }

                //本地缓存积压：断网或 MQTT 变慢时可以在这里直接看出来
                long cached = 0;
                long pending = 0;
                lock (LocalDB.IotDb.SyncRoot)
                {
                    cached = iotDb.CountAll();
                    pending = iotDb.CountUnsent();
                }

                return Results.Json(new
                {
                    serverTime = DateTime.Now,
                    mqttEnable = Program.configInfo.MQTTEnable,
                    influxEnable = Program.configInfo.InfluxEnable,
                    udpEnable = Program.configInfo.UdpEnable,
                    udpPort = Program.configInfo.UdpListenPort,
                    runningDrives = running,
                    online,
                    cachedRows = cached,
                    pendingRows = pending
                });
            });

            //---- 最近采集的数据（来自本地缓存 iot.db）----
            app.MapGet("/api/data", (HttpContext ctx, LocalDB.IotDb iotDb) =>
            {
                int limit = ReadInt(ctx.Request.Query["limit"], 50, 500);
                string code = ctx.Request.Query["code"].ToString();
                string search = ctx.Request.Query["search"].ToString();
                bool? unsent = ReadBool(ctx.Request.Query["unsent"]);

                var rows = new List<BetterIOT.Common.IOTData>();
                long cached = 0;
                long pending = 0;
                lock (LocalDB.IotDb.SyncRoot)
                {
                    rows = iotDb.Recent(limit, code, search, unsent);
                    cached = iotDb.CountAll();
                    pending = iotDb.CountUnsent();
                }

                return Results.Json(new
                {
                    serverTime = DateTime.Now,
                    limit,
                    code,
                    search,
                    unsent,
                    total = rows.Count,
                    cachedRows = cached,
                    pendingRows = pending,
                    rows
                });
            });

            //---- 运行事件（驱动退出与重启退避、MQTT / InfluxDB 状态、配置变更）----
            app.MapGet("/api/events", (HttpContext ctx) =>
            {
                int limit = ReadInt(ctx.Request.Query["limit"], 50, ServiceEventStore.Capacity);
                string level = ctx.Request.Query["level"].ToString();
                var items = Program.Events.List(level, limit);
                return Results.Json(new
                {
                    serverTime = DateTime.Now,
                    total = items.Count,
                    capacity = ServiceEventStore.Capacity,
                    events = items
                });
            });

            //---- 配置页面 ----
            //存在 Vue 前端构建产物（wwwroot/index.html）时 / 必须交给单页应用，
            //否则 MapGet("/") 会先命中，浏览器打开 5080 看到的是内置回退页而不是配置端。
            app.MapGet("/legacy", () => Results.Content(ConfigApiHtml.Page, "text/html; charset=utf-8"));
            if (File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wwwroot", "index.html")) == false)
            {
                app.MapGet("/", () => Results.Content(ConfigApiHtml.Page, "text/html; charset=utf-8"));
            }
        }

        /// <summary>
        /// 主配置保存（PUT /api/config 与 MCP 工具 config.update / mqtt.set 等共用同一份实现）。
        /// 在现有配置上合并请求里出现的字段：只提交一个参数（例如只改 WebUrl）时，
        /// 直接反序列化整个 ConfigInfo 会把 MQTT / InfluxDB / UDP 的全部参数清成默认值。
        /// </summary>
        public static ConfigSaveResult SaveConfig(string json, string lang = "zh")
        {
            JsonDocument doc;
            try
            {
                doc = JsonDocument.Parse(json);
            }
            catch (Exception ex)
            {
                return ConfigSaveResult.Fail(T(lang, "配置格式错误: ", "Invalid configuration format: ") + ex.Message);
            }
            using (doc)
            {
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                {
                    return ConfigSaveResult.Fail(T(lang, "配置必须是一个 JSON 对象", "The configuration must be a JSON object"));
                }

                ConfigInfo data;
                try
                {
                    data = JsonSerializer.Deserialize<ConfigInfo>(MergeConfig(Program.configInfo, doc.RootElement), JsonRead);
                }
                catch (Exception ex)
                {
                    return ConfigSaveResult.Fail(T(lang, "配置格式错误: ", "Invalid configuration format: ") + ex.Message);
                }
                if (data == null)
                {
                    return ConfigSaveResult.Fail(T(lang, "配置为空", "The configuration is empty"));
                }
                if (data.UdpListenPort < 0 || data.UdpListenPort > 65535)
                {
                    return ConfigSaveResult.Fail(T(lang, "UdpListenPort 必须在 0-65535 之间", "UdpListenPort must be between 0 and 65535"));
                }
                if (data.McpPort < 1024 || data.McpPort > 65535)
                {
                    return ConfigSaveResult.Fail(T(lang, "McpPort 必须在 1024-65535 之间", "McpPort must be between 1024 and 65535"));
                }
                if (data.McpLogDays < McpCallLog.MinDays || data.McpLogDays > McpCallLog.MaxDays)
                {
                    return ConfigSaveResult.Fail(T(lang, "McpLogDays 必须在 " + McpCallLog.MinDays + "-" + McpCallLog.MaxDays + " 之间", "McpLogDays must be between " + McpCallLog.MinDays + " and " + McpCallLog.MaxDays));
                }
                if (string.IsNullOrWhiteSpace(data.WebUrl))
                {
                    data.WebUrl = Program.configInfo.WebUrl;
                }
                if (string.IsNullOrWhiteSpace(data.McpPath))
                {
                    data.McpPath = "/mcp";
                }
                if (data.McpPath.StartsWith("/") == false)
                {
                    data.McpPath = "/" + data.McpPath;
                }
                data.McpPath = data.McpPath.TrimEnd('/');
                if (string.IsNullOrEmpty(data.McpPath))
                {
                    data.McpPath = "/mcp";
                }

                ConfigInfo.WriteConfigData(data);
                //内存中的配置同步更新，后续读取立即生效
                Program.configInfo = data;

                Program.Events.Add("info", "ConfigApi", "", T(lang, "主配置已保存（PUT /api/config），MQTT / InfluxDB / UDP 参数需重启服务后生效", "Main configuration saved (PUT /api/config); MQTT / InfluxDB / UDP parameters take effect after the service is restarted"));

                return ConfigSaveResult.Success(data, T(lang, "MQTT / InfluxDB / UDP 等运行参数需重启服务后生效", "MQTT / InfluxDB / UDP runtime parameters take effect after the service is restarted"));
            }
        }

        /// <summary>
        /// 设备配置保存（PUT /api/devices/{code} 与 MCP 工具 device.create / device.update 共用）。
        /// </summary>
        public static DeviceSaveResult SaveDevice(string code, string json, DriveStatusService status, string lang = "zh")
        {
            JsonDocument doc;
            try
            {
                doc = JsonDocument.Parse(json);
            }
            catch (Exception ex)
            {
                return DeviceSaveResult.Fail(400, T(lang, "配置格式错误: ", "Invalid configuration format: ") + ex.Message);
            }
            using (doc)
            {
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                {
                    return DeviceSaveResult.Fail(400, T(lang, "配置必须是一个 JSON 对象", "The configuration must be a JSON object"));
                }

                //按属性名原样保留请求内容：各协议驱动的连接参数与点位结构互不相同
                //（S7Net 的 Results、ModbusRTU 的 Commands、DLT645 的 Commands、模拟驱动的 Tags），
                //只按 ConfigBase 反序列化会把它们全部丢掉，导致 Web 端保存后配置被清空。
                Dictionary<string, JsonElement> props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
                foreach (JsonProperty p in doc.RootElement.EnumerateObject())
                {
                    props[p.Name] = p.Value.Clone();
                }

                string driveType = null;
                if (props.TryGetValue("DriveType", out JsonElement typeEl) && typeEl.ValueKind == JsonValueKind.String)
                {
                    driveType = typeEl.GetString();
                }
                if (string.IsNullOrWhiteSpace(driveType))
                {
                    return DeviceSaveResult.Fail(400, T(lang, "配置缺少 DriveType", "The configuration is missing DriveType"));
                }

                IEnumerable<DriveListConfig> drives = DriveListConfig.ReadConfig();
                if (drives == null || drives.Any(n => n.DriveType == driveType) == false)
                {
                    return DeviceSaveResult.Fail(400, T(lang, "DriveType 不在 DriveList.json 中: ", "DriveType is not defined in DriveList.json: ") + driveType);
                }

                //设备编号以路径为准，保证配置文件名与 DriveCode 一致
                props.Remove("DriveCode");
                props["DriveCode"] = ParseElement(JsonSerializer.Serialize(code));
                props.Remove("DriveType");
                props["DriveType"] = ParseElement(JsonSerializer.Serialize(driveType));

                //保护：请求里没有出现任何点位集合字段时，沿用原配置里的点位。
                //PUT 是按请求原文覆盖配置文件的，脚本类调用只提交连接参数就会把已配好的点位全部丢掉，
                //表现为设备「点位数=0」、不再产生数据。Web 配置端总是提交完整模型，因此不受影响。
                //DriveType 变化时不做保护（不同协议的点位结构不通用）。
                List<string> preserved = PreservePointCollections(code, driveType, props, lang);

                int cycle = 0;
                if (props.TryGetValue("CycleTime", out JsonElement cycleEl))
                {
                    if (cycleEl.ValueKind == JsonValueKind.Number && cycleEl.TryGetInt32(out int parsed))
                    {
                        cycle = parsed;
                    }
                }
                if (cycle < 100)
                {
                    cycle = 1000;
                }
                props.Remove("CycleTime");
                props["CycleTime"] = ParseElement(JsonSerializer.Serialize(cycle));

                //基础字段必须能按 ConfigBase 解析，驱动进程读取的是同一份文件
                ConfigBase check = JsonSerializer.Deserialize<ConfigBase>(JsonSerializer.Serialize(props), JsonRead);
                if (check == null)
                {
                    return DeviceSaveResult.Fail(400, T(lang, "配置无法按设备驱动基类解析", "The configuration cannot be parsed as a device driver base configuration"));
                }

                if (Directory.Exists(DriveConfigDir) == false)
                {
                    Directory.CreateDirectory(DriveConfigDir);
                }
                File.WriteAllText(ConfigFile(code), JsonSerializer.Serialize(props, JsonWrite));

                //配置变更后重启该设备的驱动，使新配置立即生效
                status.StopDevice(code);
                bool started = status.StartDevice(code);

                if (preserved.Count > 0)
                {
                    Program.Events.Add("warn", "ConfigApi", code,
                        T(lang, "请求中未包含点位集合，已沿用原配置的 " + string.Join("/", preserved) + "（保存设备配置）", "The request contained no data point collection; reused " + string.Join("/", preserved) + " from the original configuration (saving device configuration)"));
                }
                Program.Events.Add("info", "ConfigApi", code, T(lang, "设备配置已保存，驱动自动重启（" + code + "）", "Device configuration saved, driver restarted automatically (" + code + ")"));

                return DeviceSaveResult.Success(started, preserved, BuildDevice(code, RunningCodes(status)));
            }
        }

        static JsonElement ParseElement(string json)
        {
            return JsonDocument.Parse(json).RootElement.Clone();
        }

        /// <summary>
        /// 把请求里出现的字段合并到当前配置上，返回可直接反序列化为 ConfigInfo 的 JSON。
        /// 键名按大小写不敏感匹配，避免前端发送 camelCase（Web 端读到的就是 camelCase）时产生重复字段。
        /// </summary>
        static string MergeConfig(ConfigInfo current, JsonElement patch)
        {
            Dictionary<string, JsonElement> props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            using (JsonDocument cur = JsonDocument.Parse(JsonSerializer.Serialize(current)))
            {
                foreach (JsonProperty p in cur.RootElement.EnumerateObject())
                {
                    props[p.Name] = p.Value.Clone();
                }
            }
            foreach (JsonProperty p in patch.EnumerateObject())
            {
                string existing = props.Keys.FirstOrDefault(k => string.Equals(k, p.Name, StringComparison.Ordinal))
                    ?? props.Keys.FirstOrDefault(k => string.Equals(k, p.Name, StringComparison.OrdinalIgnoreCase));
                if (existing != null)
                {
                    props.Remove(existing);
                }
                props[p.Name] = p.Value.Clone();
            }
            return JsonSerializer.Serialize(props);
        }

        static int ReadInt(Microsoft.Extensions.Primitives.StringValues value, int def, int max)
        {
            if (int.TryParse(value.ToString(), out int v) == false)
            {
                return def;
            }
            if (v < 1)
            {
                return 1;
            }
            return v > max ? max : v;
        }

        static bool? ReadBool(Microsoft.Extensions.Primitives.StringValues value)
        {
            string text = value.ToString();
            if (string.IsNullOrEmpty(text))
            {
                return null;
            }
            if (text == "1" || string.Equals(text, "true", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            if (text == "0" || string.Equals(text, "false", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            return null;
        }

        internal static HashSet<string> RunningCodes(DriveStatusService status)
        {
            return new HashSet<string>(status.GetRunningDrives());
        }

        internal static List<DeviceInfo> ListDevices(HashSet<string> running)
        {
            List<DeviceInfo> list = new List<DeviceInfo>();
            if (Directory.Exists(DriveConfigDir) == false)
            {
                return list;
            }
            foreach (string file in Directory.GetFiles(DriveConfigDir, "*.json"))
            {
                string code = Path.GetFileNameWithoutExtension(file);
                DeviceInfo info = BuildDevice(code, running);
                if (info != null)
                {
                    list.Add(info);
                }
            }
            return list.OrderBy(n => n.DriveCode).ToList();
        }

        /// <summary>
        /// 运行状态以 DriveStatusService 实际持有的驱动进程为准，
        /// DriveOnlineInfo 只用于展示最后一次心跳时间。
        /// </summary>
        internal static DeviceInfo BuildDevice(string code, HashSet<string> running)
        {
            try
            {
                ConfigBase cfg = ConfigBase.ReadConfig<ConfigBase>(ConfigFile(code));
                if (cfg == null)
                {
                    return null;
                }
                DateTime? lastSeen;
                lock (Program.DriveOnlineInfo)
                {
                    lastSeen = Program.DriveOnlineInfo.TryGetValue(code, out DateTime t) ? t : (DateTime?)null;
                }
                return new DeviceInfo
                {
                    DriveCode = cfg.DriveCode ?? code,
                    DriveType = cfg.DriveType,
                    ReMark = cfg.ReMark,
                    CycleTime = cfg.CycleTime,
                    Running = running.Contains(code),
                    LastSeen = lastSeen
                };
            }
            catch
            {
                return null;
            }
        }
    }

    /// <summary>
    /// 主配置保存结果（Web 端与 MCP 工具共用）
    /// </summary>
    public sealed class ConfigSaveResult
    {
        public string Error { get; private set; }
        public ConfigInfo Config { get; private set; }
        public string Note { get; private set; }

        public static ConfigSaveResult Fail(string error)
        {
            return new ConfigSaveResult { Error = error };
        }

        public static ConfigSaveResult Success(ConfigInfo config, string note)
        {
            return new ConfigSaveResult { Config = config, Note = note };
        }
    }

    /// <summary>
    /// 设备配置保存结果（Web 端与 MCP 工具共用）
    /// </summary>
    public sealed class DeviceSaveResult
    {
        public int Status { get; private set; } = 200;
        public string Error { get; private set; }
        public bool Started { get; private set; }
        public List<string> Preserved { get; private set; } = new List<string>();
        public DeviceInfo Device { get; private set; }

        public static DeviceSaveResult Fail(int status, string error)
        {
            return new DeviceSaveResult { Status = status, Error = error };
        }

        public static DeviceSaveResult Success(bool started, List<string> preserved, DeviceInfo device)
        {
            return new DeviceSaveResult { Started = started, Preserved = preserved, Device = device };
        }
    }
}
