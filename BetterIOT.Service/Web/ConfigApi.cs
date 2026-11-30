using BetterIOT.Common.Base;
using BetterIOT.Service.Config;
using BetterIOT.Service.Core;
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

        static string DriveConfigDir => AppDomain.CurrentDomain.BaseDirectory + "/DriveConfig/";

        static string SafeCode(string code)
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

        static string ConfigFile(string code) => DriveConfigDir + code + ".json";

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
                        bodyLimit.MaxRequestBodySize = MaxBodyBytes;
                    }

                    string key = Program.configInfo.WebApiKey;
                    if (string.IsNullOrEmpty(key) == false)
                    {
                        string given = ctx.Request.Headers["X-API-Key"].ToString();
                        if (string.Equals(given, key, StringComparison.Ordinal) == false)
                        {
                            ctx.Response.StatusCode = 401;
                            await ctx.Response.WriteAsync("{\"error\":\"缺少或错误的 X-API-Key\"}");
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
                string body = await new StreamReader(ctx.Request.Body).ReadToEndAsync();
                JsonDocument doc;
                try
                {
                    doc = JsonDocument.Parse(body);
                }
                catch (Exception ex)
                {
                    return Results.Json(new { error = "配置格式错误: " + ex.Message }, statusCode: 400);
                }
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                {
                    return Results.Json(new { error = "配置必须是一个 JSON 对象" }, statusCode: 400);
                }

                //在现有配置上合并请求里出现的字段：只提交一个参数（例如只改 WebUrl）时，
                //直接反序列化整个 ConfigInfo 会把 MQTT / InfluxDB / UDP 的全部参数清成默认值。
                ConfigInfo data;
                try
                {
                    data = JsonSerializer.Deserialize<ConfigInfo>(MergeConfig(Program.configInfo, doc.RootElement), JsonRead);
                }
                catch (Exception ex)
                {
                    return Results.Json(new { error = "配置格式错误: " + ex.Message }, statusCode: 400);
                }
                if (data == null)
                {
                    return Results.Json(new { error = "配置为空" }, statusCode: 400);
                }
                if (data.UdpListenPort < 0 || data.UdpListenPort > 65535)
                {
                    return Results.Json(new { error = "UdpListenPort 必须在 0-65535 之间" }, statusCode: 400);
                }
                if (string.IsNullOrWhiteSpace(data.WebUrl))
                {
                    data.WebUrl = Program.configInfo.WebUrl;
                }

                ConfigInfo.WriteConfigData(data);
                //内存中的配置同步更新，后续读取立即生效
                Program.configInfo = data;

                Program.Events.Add("info", "ConfigApi", "", "主配置已保存（PUT /api/config），MQTT / InfluxDB / UDP 参数需重启服务后生效");

                return Results.Json(new { ok = true, config = data, note = "MQTT / InfluxDB / UDP 等运行参数需重启服务后生效" });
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

            app.MapGet("/api/devices/{code}", (string code) =>
            {
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = "设备编号不合法" }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = "设备配置不存在" }, statusCode: 404);
                }
                return Results.Content(File.ReadAllText(ConfigFile(safe)), "application/json; charset=utf-8");
            });

            app.MapPut("/api/devices/{code}", async (string code, HttpContext ctx, DriveStatusService status) =>
            {
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = "设备编号不合法" }, statusCode: 400);
                }

                string body = await new StreamReader(ctx.Request.Body).ReadToEndAsync();

                JsonDocument doc;
                try
                {
                    doc = JsonDocument.Parse(body);
                }
                catch (Exception ex)
                {
                    return Results.Json(new { error = "配置格式错误: " + ex.Message }, statusCode: 400);
                }
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                {
                    return Results.Json(new { error = "配置必须是一个 JSON 对象" }, statusCode: 400);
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
                    return Results.Json(new { error = "配置缺少 DriveType" }, statusCode: 400);
                }

                IEnumerable<DriveListConfig> drives = DriveListConfig.ReadConfig();
                if (drives == null || drives.Any(n => n.DriveType == driveType) == false)
                {
                    return Results.Json(new { error = "DriveType 不在 DriveList.json 中: " + driveType }, statusCode: 400);
                }

                //设备编号以路径为准，保证配置文件名与 DriveCode 一致
                props.Remove("DriveCode");
                props["DriveCode"] = ParseElement(JsonSerializer.Serialize(safe));
                props.Remove("DriveType");
                props["DriveType"] = ParseElement(JsonSerializer.Serialize(driveType));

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
                    return Results.Json(new { error = "配置无法按设备驱动基类解析" }, statusCode: 400);
                }

                if (Directory.Exists(DriveConfigDir) == false)
                {
                    Directory.CreateDirectory(DriveConfigDir);
                }
                File.WriteAllText(ConfigFile(safe), JsonSerializer.Serialize(props, JsonWrite));

                //配置变更后重启该设备的驱动，使新配置立即生效
                status.StopDevice(safe);
                bool started = status.StartDevice(safe);

                Program.Events.Add("info", "ConfigApi", safe, "设备配置已保存，驱动自动重启（PUT /api/devices/" + safe + "）");

                return Results.Json(new { ok = true, started, device = BuildDevice(safe, RunningCodes(status)) });
            });

            app.MapDelete("/api/devices/{code}", (string code, DriveStatusService status) =>
            {
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = "设备编号不合法" }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = "设备配置不存在" }, statusCode: 404);
                }
                status.StopDevice(safe);
                File.Delete(ConfigFile(safe));
                lock (Program.DriveOnlineInfo)
                {
                    Program.DriveOnlineInfo.Remove(safe);
                }
                Program.Events.Add("warn", "ConfigApi", safe, "设备配置已删除，驱动进程已停止（DELETE /api/devices/" + safe + "）");
                return Results.Json(new { ok = true });
            });

            //---- 驱动启停（走 DriveStatusService，与总线 ctrl/start、ctrl/stop 同一入口）----
            app.MapPost("/api/devices/{code}/start", (string code, DriveStatusService status) =>
            {
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = "设备编号不合法" }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = "设备配置不存在" }, statusCode: 404);
                }
                bool started = status.StartDevice(safe);
                var running = RunningCodes(status);
                return Results.Json(new { ok = started, started, device = started ? BuildDevice(safe, running) : null },
                    statusCode: started ? 200 : 409);
            });

            app.MapPost("/api/devices/{code}/stop", (string code, DriveStatusService status) =>
            {
                string safe = SafeCode(code);
                if (safe == null)
                {
                    return Results.Json(new { error = "设备编号不合法" }, statusCode: 400);
                }
                if (File.Exists(ConfigFile(safe)) == false)
                {
                    return Results.Json(new { error = "设备配置不存在" }, statusCode: 404);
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

        static HashSet<string> RunningCodes(DriveStatusService status)
        {
            return new HashSet<string>(status.GetRunningDrives());
        }

        static List<DeviceInfo> ListDevices(HashSet<string> running)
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
        static DeviceInfo BuildDevice(string code, HashSet<string> running)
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
}
