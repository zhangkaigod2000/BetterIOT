using BetterIOT.Service.Config;
using BetterIOT.Service.Core;
using BetterIOT.Service.LocalDB;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Service.Mcp
{
    /// <summary>
    /// MCP 服务宿主：在独立端口上监听一个 JSON-RPC 2.0 端点（Model Context Protocol）。
    ///
    /// 之所以独立于主服务另开一个端口：
    /// 1) Web 配置端要求「能启动/停止 MCP」，独立宿主可以真正释放端口，停止后连接被拒绝，状态可验证；
    /// 2) 主服务承载全部采集驱动，重启主服务代价太大。
    ///
    /// 协议只实现 MCP 客户端真正会用的四个方法：initialize / tools/list / tools/call / ping，
    /// 通知类（notifications/*）按规范直接接受、不返回内容。
    /// </summary>
    public sealed class McpServerHostedService : BackgroundService
    {
        const string ProtocolVersion = "2024-11-05";

        private readonly DriveStatusService status;
        private readonly IotDb db;
        private readonly McpRuntime runtime;
        private readonly ILogger<McpServerHostedService> logger;
        private WebApplication host;
        private string signature;

        public McpServerHostedService(DriveStatusService status, IotDb db, McpRuntime runtime, ILogger<McpServerHostedService> logger)
        {
            this.status = status;
            this.db = db;
            this.runtime = runtime;
            this.logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            while (stoppingToken.IsCancellationRequested == false)
            {
                try
                {
                    Apply();
                }
                catch (Exception ex)
                {
                    runtime.Update(s => { s.running = false; s.error = "启动失败: " + ex.Message; });
                    logger.LogError("MCP 宿主启动失败: " + ex.Message);
                }
                await runtime.WaitForReloadAsync(TimeSpan.FromSeconds(30), stoppingToken);
            }
            StopHost();
        }

        void Apply()
        {
            Config.ConfigInfo c = Program.configInfo;
            string sig = c.McpEnable + "|" + c.McpPort + "|" + c.McpPath + "|" + c.McpToken;
            if (sig == signature)
            {
                return;
            }
            StopHost();
            signature = sig;
            runtime.Update(s =>
            {
                s.enabled = c.McpEnable;
                s.port = c.McpPort;
                s.path = c.McpPath;
                s.tokenRequired = string.IsNullOrEmpty(c.McpToken) == false;
                s.url = "http://127.0.0.1:" + c.McpPort + c.McpPath;
            });
            if (c.McpEnable == false)
            {
                runtime.Update(s => { s.running = false; s.error = ""; s.startedAt = null; });
                logger.LogInformation("MCP 服务已停止（Config.json McpEnable=false）");
                return;
            }
            StartHost(c);
        }

        void StartHost(Config.ConfigInfo c)
        {
            int port = c.McpPort;
            if (port < 1024 || port > 65535)
            {
                runtime.Update(s => { s.running = false; s.error = "McpPort 必须在 1024-65535 之间"; });
                return;
            }

            WebApplicationBuilder builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = new string[0] });
            builder.Logging.ClearProviders();
            builder.WebHost.UseSetting(WebHostDefaults.ServerUrlsKey, "");
            builder.WebHost.UseKestrel(options => options.ListenAnyIP(port));

            WebApplication app = builder.Build();
            McpContext ctx = new McpContext { Status = status, Db = db, Runtime = runtime };
            string path = string.IsNullOrEmpty(c.McpPath) ? "/mcp" : c.McpPath;

            //显式 RequestDelegate：async 表达式返回 Task<IResult> 时，
            //MapPost 的重载解析会选中 Func<HttpContext, Task>，返回值不会被写出（响应变成空 body）。
            RequestDelegate handle = async http =>
            {
                IResult result = await HandleAsync(http, ctx);
                await result.ExecuteAsync(http);
            };
            app.MapPost(path, handle);
            app.MapGet(path, (HttpContext http) =>
            {
                string lang = McpCatalog.RequestLang(http);
                return CheckAuth(http, c, lang) == null
                    ? Results.Json(Health())
                    : Results.Json(new { error = T(lang, "鉴权失败", "Authentication failed") }, statusCode: 401);
            });
            app.MapGet("/", () => Results.Json(Health()));

            try
            {
                app.Start();
            }
            catch (Exception ex)
            {
                host = null;
                runtime.Update(s => { s.running = false; s.error = "端口 " + port + " 监听失败: " + ex.Message; });
                logger.LogError("MCP 端口 " + port + " 监听失败: " + ex.Message);
                return;
            }
            host = app;
            runtime.Update(s =>
            {
                s.running = true;
                s.port = port;
                s.path = path;
                s.url = "http://127.0.0.1:" + port + path;
                s.tools = McpCatalog.All.Count;
                s.startedAt = DateTime.Now;
                s.error = "";
            });
            logger.LogInformation("MCP 服务已启动，监听 http://0.0.0.0:" + port + path + "，工具 " + McpCatalog.All.Count + " 个");
        }

        object Health()
        {
            McpStatusView s = runtime.Snapshot();
            return new
            {
                server = "BetterIOT MCP",
                version = "1.0.1",
                running = s.running,
                port = s.port,
                path = s.path,
                tools = McpCatalog.All.Count,
                methods = new[] { "initialize", "tools/list", "tools/call", "ping", "notifications/initialized" }
            };
        }

        void StopHost()
        {
            WebApplication current = host;
            host = null;
            if (current == null)
            {
                return;
            }
            try
            {
                current.StopAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
            }
            catch (Exception ex)
            {
                logger.LogWarning("停止 MCP 宿主时异常: " + ex.Message);
            }
            try
            {
                current.DisposeAsync().AsTask().GetAwaiter().GetResult();
            }
            catch { }
        }

        /// <summary>
        /// 访问鉴权：配了 McpToken 就按令牌校验（本机与外部都要带）；
        /// 没配令牌时，默认只允许本机访问——MCP 工具能改配置、启停驱动，
        /// 直接对局域网开放而不鉴权会让任何一台机器都能操作网关。
        /// 需要外部访问又不想用令牌时，把 McpAllowRemote 设为 true。
        /// </summary>
        static string CheckAuth(HttpContext http, Config.ConfigInfo c, string lang)
        {
            string token = c.McpToken ?? "";
            if (string.IsNullOrEmpty(token) == false)
            {
                string auth = http.Request.Headers["Authorization"].ToString();
                string given = http.Request.Headers["X-Mcp-Token"].ToString();
                if (auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
                {
                    given = auth.Substring(7).Trim();
                }
                if (string.Equals(given, token, StringComparison.Ordinal) == false)
                {
                    return T(lang, "缺少或错误的 MCP 令牌（Authorization: Bearer 或 X-Mcp-Token）", "Missing or invalid MCP token (Authorization: Bearer or X-Mcp-Token)");
                }
                return null;
            }
            if (c.McpAllowRemote)
            {
                return null;
            }
            string remote = http.Connection.RemoteIpAddress == null ? "" : http.Connection.RemoteIpAddress.ToString();
            if (IPAddress.IsLoopback(http.Connection.RemoteIpAddress) == false)
            {
                return T(lang,
                    "未配置 McpToken 且 McpAllowRemote=false 时 MCP 只允许本机访问，当前来源 " + remote + "；可在 MCP 配置里设置令牌或允许外部访问",
                    "With no McpToken and McpAllowRemote=false the MCP service only accepts local connections; this request came from " + remote + ". Set a token or allow external access in the MCP settings.");
            }
            return null;
        }

        /// <summary>按请求语言取一份文本（lang 为 "en" 时返回英文）</summary>
        static string T(string lang, string zh, string en)
        {
            return McpCatalog.IsEn(lang) ? en : zh;
        }

        static async Task<IResult> HandleAsync(HttpContext http, McpContext ctx)
        {
            Config.ConfigInfo config = Program.configInfo;
            //每次请求按自己的语言取一份工具上下文（共享的 McpContext 不能被并发请求改写）
            string lang = McpCatalog.RequestLang(http);
            McpContext reqCtx = new McpContext { Status = ctx.Status, Db = ctx.Db, Runtime = ctx.Runtime, lang = lang };
            McpTools reqTools = new McpTools(reqCtx);

            string authError = CheckAuth(http, config, lang);
            if (authError != null)
            {
                return Results.Json(new { jsonrpc = "2.0", id = (object)null, error = new { code = -32001, message = authError } }, statusCode: 401);
            }

            string body = await new StreamReader(http.Request.Body).ReadToEndAsync();
            JsonDocument doc;
            try
            {
                doc = JsonDocument.Parse(body);
            }
            catch (Exception ex)
            {
                return RpcError(null, -32700, T(lang, "解析失败: ", "Parse failed: ") + ex.Message);
            }

            using (doc)
            {
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                {
                    return RpcError(null, -32600, T(lang, "请求必须是一个 JSON-RPC 对象", "The request must be a JSON-RPC object"));
                }
                JsonElement idEl;
                doc.RootElement.TryGetProperty("id", out idEl);
                object id = idEl.ValueKind == JsonValueKind.Number ? (object)idEl.GetRawText() : (idEl.ValueKind == JsonValueKind.String ? idEl.GetString() : null);
                string method = doc.RootElement.TryGetProperty("method", out JsonElement m) && m.ValueKind == JsonValueKind.String ? m.GetString() : "";

                if (method.StartsWith("notifications/", StringComparison.Ordinal))
                {
                    return Results.Ok();
                }

                JsonElement paramsEl;
                doc.RootElement.TryGetProperty("params", out paramsEl);

                switch (method)
                {
                    case "initialize":
                        {
                            bool en = McpCatalog.IsEn(McpCatalog.RequestLang(http));
                            return RpcResult(id, new
                            {
                                protocolVersion = ProtocolVersion,
                                capabilities = new { tools = new { listChanged = false } },
                                serverInfo = new { name = "betteriot-mcp", title = en ? "BetterIOT Edge Gateway MCP" : "BetterIOT 边缘网关 MCP", version = "1.0.1" },
                                instructions = en
                                    ? "Tool set of the BetterIOT edge gateway: read tools return devices, data points, collected data, local cache backlog and runtime events; write tools change configuration, add/remove devices and points, and start/stop collection drivers. Every tool is equivalent to a /api/* endpoint of the Web console and can be reproduced over HTTP."
                                    : "BetterIOT 边缘网关的工具集：read 类工具读取设备、点位、采集数据、缓存积压与运行事件；write 类工具直接修改配置、增删改设备与点位、启停采集驱动。所有工具与 Web 配置端的 /api/* 等价，可用 HTTP 复现。"
                            });
                        }

                    case "ping":
                        return RpcResult(id, new { serverTime = DateTime.Now });

                    case "tools/list":
                        return RpcResult(id, new
                        {
                            tools = McpCatalog.Localized(McpCatalog.RequestLang(http)).Select(t => new { name = t.name, title = t.title, kind = t.kind, group = t.group, description = t.description, inputSchema = t.inputSchema }).ToList()
                        });

                    case "tools/call":
                        {
                            string name = paramsEl.ValueKind == JsonValueKind.Object && paramsEl.TryGetProperty("name", out JsonElement n) && n.ValueKind == JsonValueKind.String
                                ? n.GetString() : "";
                            Dictionary<string, JsonElement> args = paramsEl.ValueKind == JsonValueKind.Object && paramsEl.TryGetProperty("arguments", out JsonElement a) && a.ValueKind == JsonValueKind.Object
                                ? ToProps(a) : new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
                            McpToolDef def = McpCatalog.Find(name);
                            if (def == null)
                            {
                                string unknown = T(lang, "未知工具: ", "Unknown tool: ") + name;
                                LogCall(http, name, args, false, unknown, 0);
                                return RpcResult(id, new
                                {
                                    content = new List<object> { new { type = "text", text = unknown } },
                                    isError = true
                                });
                            }
                            Stopwatch sw = Stopwatch.StartNew();
                            McpResult r;
                            try
                            {
                                r = reqTools.Call(name, args);
                            }
                            catch (Exception ex)
                            {
                                r = McpResult.Err(T(lang, "工具执行异常: ", "The tool failed: ") + ex.Message);
                            }
                            sw.Stop();
                            LogCall(http, name, args, r.ok, r.message, sw.ElapsedMilliseconds);
                            string payload = JsonSerializer.Serialize(new { ok = r.ok, data = r.data, message = r.message });
                            //structuredContent 必须与 content[0].text 完全一致：先序列化好、再以 JsonElement 放进响应，
                            //否则外层 JSON-RPC 的 camelCase 命名策略会把工具自己的字段名（DriveCode/Rows 等）改写掉，
                            //同一个结果就有两种字段名，客户端按哪一种读都会出错。
                            return RpcResult(id, new
                            {
                                content = new List<object> { new { type = "text", text = payload } },
                                structuredContent = JsonDocument.Parse(payload).RootElement.Clone(),
                                isError = r.ok == false
                            });
                        }

                    default:
                        return RpcError(id, -32601, T(lang, "方法不存在: ", "Method not found: ") + method);
                }
            }
        }

        /// <summary>
        /// 把一次工具调用写进程序目录下的 MCP 调用日志（保留天数由 McpLogDays 决定）。
        /// </summary>
        static void LogCall(HttpContext http, string tool, Dictionary<string, JsonElement> args, bool ok, string message, long elapsedMs)
        {
            string remote = http.Connection.RemoteIpAddress == null ? "" : http.Connection.RemoteIpAddress.ToString();
            string argsJson = "";
            try
            {
                if (args != null && args.Count > 0)
                {
                    argsJson = JsonSerializer.Serialize(args);
                }
            }
            catch (Exception)
            {
                argsJson = "{...}";
            }
            McpCallLog.Write("mcp", "tools/call", tool, argsJson, ok, message, elapsedMs, remote);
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

        static IResult RpcResult(object id, object result)
        {
            return Results.Json(new { jsonrpc = "2.0", id, result });
        }

        static IResult RpcError(object id, int code, string message)
        {
            return Results.Json(new { jsonrpc = "2.0", id, error = new { code, message } });
        }

        public override void Dispose()
        {
            StopHost();
            base.Dispose();
        }
    }
}
