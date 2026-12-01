using BetterIOT.Service.Config;
using BetterIOT.Service.Mcp;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;

namespace BetterIOT.Service.Web
{
    /// <summary>
    /// MCP 的控制接口（挂在主服务上，供 Web 配置端的「MCP 配置」面板与评测脚本调用）。
    ///
    /// MCP 本体在独立端口上，主服务只负责：读状态、启停、自检（真的向 MCP 发一次 tools/list）、
    /// 以及意图路由（assistant.route 的批量入口，用于逐条验证语料）。
    /// </summary>
    public static class McpApi
    {
        static readonly JsonSerializerOptions JsonRead = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };

        public static void MapMcpApi(this WebApplication app, McpRuntime runtime)
        {
            app.MapGet("/api/mcp/status", () => Results.Json(StatusOf(runtime)));

            app.MapGet("/api/mcp/tools", (HttpContext ctx) =>
            {
                //目录内部中英齐全，对外只给当前语言的一份（schema 里不留 descriptionEn）
                List<McpToolDef> catalog = McpCatalog.Localized(McpCatalog.RequestLang(ctx));
                return Results.Json(new
                {
                    total = catalog.Count,
                    read = catalog.Count(n => n.kind == "read"),
                    write = catalog.Count(n => n.kind == "write"),
                    lang = McpCatalog.IsEn(McpCatalog.RequestLang(ctx)) ? "en" : "zh",
                    tools = catalog.Select(t => new { name = t.name, title = t.title, kind = t.kind, group = t.group, description = t.description, inputSchema = t.inputSchema }).ToList()
                });
            });

            app.MapPost("/api/mcp/control", async (HttpContext ctx, McpRuntime runtime) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                Dictionary<string, JsonElement> body = await ReadBody(ctx);
                string action = Str(body, "action") ?? "start";
                bool switchMcp = action == "start" || action == "stop";

                Dictionary<string, JsonElement> patch = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
                if (switchMcp)
                {
                    patch["McpEnable"] = Parse(action == "start");
                }
                if (body != null && body.TryGetValue("port", out JsonElement port) && port.ValueKind == JsonValueKind.Number)
                {
                    patch["McpPort"] = port.Clone();
                }
                if (Str(body, "path") != null)
                {
                    patch["McpPath"] = Parse(Str(body, "path"));
                }
                if (Str(body, "token") != null)
                {
                    patch["McpToken"] = Parse(Str(body, "token"));
                }
                if (Bool(body, "clear_token") == true)
                {
                    patch["McpToken"] = Parse("");
                }
                //是否允许外部访问：只影响每次请求的鉴权判断，不需要重启 MCP
                if (Bool(body, "allowRemote") != null)
                {
                    patch["McpAllowRemote"] = Parse(Bool(body, "allowRemote") == true);
                }
                //日志保留天数：改它不需要重启 MCP，只影响程序目录下 McpLogs 的清理
                if (body != null && body.TryGetValue("logDays", out JsonElement logDays) && logDays.ValueKind == JsonValueKind.Number && logDays.TryGetInt32(out int days))
                {
                    if (days < McpCallLog.MinDays || days > McpCallLog.MaxDays)
                    {
                        return Results.Json(new { ok = false, error = T(lang, "MCP 日志保留天数必须在 " + McpCallLog.MinDays + "-" + McpCallLog.MaxDays + " 之间", "The MCP log retention must be between " + McpCallLog.MinDays + " and " + McpCallLog.MaxDays + " days") }, statusCode: 400);
                    }
                    patch["McpLogDays"] = logDays.Clone();
                }

                int webPort = ReadPort(Program.configInfo.WebUrl);
                if (patch.TryGetValue("McpPort", out JsonElement check) && check.ValueKind == JsonValueKind.Number && check.TryGetInt32(out int p))
                {
                    if (p < 1024 || p > 65535)
                    {
                        return Results.Json(new { ok = false, error = T(lang, "MCP 端口必须在 1024-65535 之间", "The MCP port must be between 1024 and 65535") }, statusCode: 400);
                    }
                    if (p == webPort)
                    {
                        return Results.Json(new { ok = false, error = T(lang, "MCP 端口不能与 Web 配置端端口（" + webPort + "）相同", "The MCP port cannot be the same as the Web console port (" + webPort + ")") }, statusCode: 400);
                    }
                }

                ConfigSaveResult saved = ConfigApi.SaveConfig(JsonSerializer.Serialize(patch), lang);
                if (saved.Error != null)
                {
                    return Results.Json(new { ok = false, error = saved.Error }, statusCode: 400);
                }

                McpCallLog.Write("web", "mcp/control", action, JsonSerializer.Serialize(patch), true, saved.Error ?? "", 0, ctx.Connection.RemoteIpAddress == null ? "" : ctx.Connection.RemoteIpAddress.ToString());

                if (switchMcp == false)
                {
                    Program.Events.Add("info", "MCP", "", T(lang, "Web 配置端修改 MCP 参数：" + string.Join("/", patch.Keys), "The Web console changed MCP settings: " + string.Join("/", patch.Keys)));
                    return Results.Json(new { ok = true, action, message = T(lang, "MCP 参数已保存", "MCP settings saved"), config = saved.Config, status = StatusOf(runtime) });
                }

                Program.Events.Add("info", "MCP", "", T(lang,
                    action == "start" ? "Web 配置端请求启动 MCP 服务" : "Web 配置端请求停止 MCP 服务",
                    action == "start" ? "The Web console requested to start the MCP service" : "The Web console requested to stop the MCP service"));
                runtime.RequestReload();

                //重载在后台循环里执行，这里最多等 8 秒看结果；中途再补发一次信号，
                //避免信号已被上一轮消费掉而本次请求被合并丢弃。
                bool want = action == "start";
                string lastError = "";
                for (int i = 0; i < 16; i++)
                {
                    await Task.Delay(150);
                    McpStatusView s = runtime.Snapshot();
                    if (s.running == want)
                    {
                        return Results.Json(new { ok = true, action, message = T(lang, want ? "MCP 服务已启动" : "MCP 服务已停止", want ? "The MCP service is running" : "The MCP service is stopped"), status = StatusOf(runtime) });
                    }
                    lastError = s.error ?? "";
                    if (i == 7)
                    {
                        runtime.RequestReload();
                    }
                }
                return Results.Json(new
                {
                    ok = false,
                    action,
                    error = lastError == "" ? T(lang, "等待 MCP 状态变化超时", "Timed out waiting for the MCP service to change state") : lastError,
                    status = StatusOf(runtime)
                }, statusCode: 503);
            });

            //---- MCP 调用日志 ----
            app.MapGet("/api/mcp/logs", (HttpContext ctx) =>
            {
                int limit = 100;
                if (int.TryParse(ctx.Request.Query["limit"].ToString(), out int n))
                {
                    limit = n;
                }
                string tool = ctx.Request.Query["tool"].ToString();
                bool errorsOnly = ctx.Request.Query["errors"].ToString() == "1";
                List<McpLogEntry> entries = McpCallLog.Read(limit, tool, errorsOnly);
                return Results.Json(new
                {
                    ok = true,
                    dir = McpCallLog.Dir(),
                    logDays = McpCallLog.RetentionDays(),
                    limit = entries.Count,
                    total = entries.Count,
                    files = McpCallLog.Files(),
                    entries
                });
            });

            app.MapPost("/api/mcp/test", async (HttpContext ctx, McpRuntime runtime) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                McpStatusView s = runtime.Snapshot();
                if (s.running == false)
                {
                    return Results.Json(new { ok = false, error = T(lang, "MCP 服务当前未运行", "The MCP service is not running"), status = s }, statusCode: 409);
                }
                string url = "http://127.0.0.1:" + s.port + s.path;
                Stopwatch sw = Stopwatch.StartNew();
                try
                {
                    using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Post, url))
                    {
                        req.Content = new StringContent(JsonSerializer.Serialize(new
                        {
                            jsonrpc = "2.0",
                            id = 1,
                            method = "tools/list",
                            @params = new Dictionary<string, object>()
                        }), System.Text.Encoding.UTF8, "application/json");
                        if (string.IsNullOrEmpty(Program.configInfo.McpToken) == false)
                        {
                            req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + Program.configInfo.McpToken);
                        }
                        HttpResponseMessage res = await Http.SendAsync(req);
                        string text = await res.Content.ReadAsStringAsync();
                        sw.Stop();
                        using (JsonDocument doc = JsonDocument.Parse(text))
                        {
                            int count = 0;
                            if (doc.RootElement.TryGetProperty("result", out JsonElement r)
                                && r.TryGetProperty("tools", out JsonElement t) && t.ValueKind == JsonValueKind.Array)
                            {
                                count = t.GetArrayLength();
                            }
                            return Results.Json(new { ok = res.IsSuccessStatusCode, url, statusCode = (int)res.StatusCode, latencyMs = sw.ElapsedMilliseconds, tools = count });
                        }
                    }
                }
                catch (Exception ex)
                {
                    sw.Stop();
                    return Results.Json(new { ok = false, url, error = ex.Message, latencyMs = sw.ElapsedMilliseconds }, statusCode: 502);
                }
            });

            app.MapPost("/api/mcp/route", async (HttpContext ctx) =>
            {
                Dictionary<string, JsonElement> body = await ReadBody(ctx);
                string question = Str(body, "question") ?? Str(body, "text") ?? "";
                int topK = Int(body, "top_k", 3, 1, 10);
                return Results.Json(McpRouter.Route(question, topK));
            });

            app.MapPost("/api/mcp/route/batch", async (HttpContext ctx) =>
            {
                Dictionary<string, JsonElement> body = await ReadBody(ctx);
                int topK = Int(body, "top_k", 3, 1, 10);
                List<object> results = new List<object>();
                if (body != null && body.TryGetValue("questions", out JsonElement qs) && qs.ValueKind == JsonValueKind.Array)
                {
                    foreach (JsonElement item in qs.EnumerateArray())
                    {
                        string id = item.ValueKind == JsonValueKind.Object && item.TryGetProperty("id", out JsonElement i) ? i.GetString() : results.Count.ToString();
                        string text = item.ValueKind == JsonValueKind.Object && item.TryGetProperty("text", out JsonElement t) && t.ValueKind == JsonValueKind.String
                            ? t.GetString()
                            : (item.ValueKind == JsonValueKind.String ? item.GetString() : "");
                        Dictionary<string, object> r = McpRouter.Route(text, topK);
                        List<CandidateView> candidates = ((List<McpRouter.Candidate>)r["candidates"])
                            .Select(c => new CandidateView { tool = c.tool, score = c.score, args = c.arguments }).ToList();
                        results.Add(new { id, top1 = r["top1"], candidates });
                    }
                }
                return Results.Json(new { total = results.Count, results });
            });
        }

        public sealed class CandidateView
        {
            public string tool { get; set; }
            public int score { get; set; }
            public Dictionary<string, object> args { get; set; }
        }

        static object StatusOf(McpRuntime runtime)
        {
            McpStatusView s = runtime.Snapshot();
            ConfigInfo c = Program.configInfo;
            return new
            {
                serverTime = DateTime.Now,
                enabled = s.enabled,
                running = s.running,
                port = s.port,
                path = s.path,
                url = s.url,
                tools = McpCatalog.All.Count,
                readTools = McpCatalog.All.Count(n => n.kind == "read"),
                writeTools = McpCatalog.All.Count(n => n.kind == "write"),
                tokenRequired = s.tokenRequired,
                tokenSet = string.IsNullOrEmpty(c.McpToken) == false,
                //配置端要能复制这个令牌给 MCP 客户端用，因此这里直接给出原文。
                token = c.McpToken ?? "",
                allowRemote = c.McpAllowRemote,
                startedAt = s.startedAt,
                error = s.error,
                updatedAt = s.updatedAt,
                logDays = McpCallLog.RetentionDays(),
                logDir = McpCallLog.Dir(),
                logFiles = McpCallLog.Files().Count,
                webPort = ReadPort(c.WebUrl)
            };
        }

        /// <summary>按请求语言取一份文本（lang 为 "en" 时返回英文）</summary>
        static string T(string lang, string zh, string en)
        {
            return McpCatalog.IsEn(lang) ? en : zh;
        }

        static int ReadPort(string url)
        {
            try
            {
                Uri u = new Uri(url);
                return u.Port;
            }
            catch
            {
                return 0;
            }
        }

        static async Task<Dictionary<string, JsonElement>> ReadBody(HttpContext ctx)
        {
            string body = await new StreamReader(ctx.Request.Body).ReadToEndAsync();
            return ParseBody(body);
        }

        static Dictionary<string, JsonElement> ParseBody(string body)
        {
            Dictionary<string, JsonElement> props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrWhiteSpace(body))
            {
                return props;
            }
            try
            {
                using (JsonDocument doc = JsonDocument.Parse(body))
                {
                    if (doc.RootElement.ValueKind != JsonValueKind.Object)
                    {
                        return props;
                    }
                    foreach (JsonProperty p in doc.RootElement.EnumerateObject())
                    {
                        props[p.Name] = p.Value.Clone();
                    }
                }
            }
            catch
            {
                //空或非法请求体按无参数处理，由具体接口返回明确错误
            }
            return props;
        }

        static string Str(Dictionary<string, JsonElement> a, string key)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v) && v.ValueKind == JsonValueKind.String)
            {
                return v.GetString();
            }
            return null;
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
            }
            return null;
        }

        static int Int(Dictionary<string, JsonElement> a, string key, int def, int min, int max)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out int n))
            {
                return Math.Min(Math.Max(n, min), max);
            }
            return def;
        }

        static JsonElement Parse(object value)
        {
            return JsonDocument.Parse(JsonSerializer.Serialize(value)).RootElement.Clone();
        }
    }
}
