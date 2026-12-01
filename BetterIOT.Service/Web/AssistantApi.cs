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
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Service.Web
{
    /// <summary>
    /// 内置 AI 助手。助手必须先在「MCP 配置 → 大模型（LLM）」里配好一套大模型才能使用，
    /// 与「水流动力」项目里的做法一致：多套 LLM 配置、可选其中一套生效、每套有自己的访问超时。
    ///
    ///   GET  /api/assistant/status        助手是否可用、当前生效的是哪一套、已配置的全部 LLM（密钥脱敏）
    ///   POST /api/assistant/llm/save      保存多套 LLM 配置与生效选择（写 Config.json，立即生效，不需要重启）
    ///   POST /api/assistant/llm/test      按某一套配置发一条最小请求，返回耗时与回复片段（可测未保存的配置）
    ///   POST /api/assistant/chat          大模型流式对话（SSE），模型可调用本项目的 MCP 工具，最多 4 轮
    ///   POST /api/assistant/ask           备用方式：不调用大模型，意图路由 + 直接调用工具 + 模板化回答（按请求语言中英两份）
    ///
    /// 两条路径用的是同一批工具、同一份配置，所以答案与这台网关的真实状态一致。
    /// 界面文本按请求的 Accept-Language（或 ?lang=）返回；大模型的回答语言由 SystemPrompt 要求「用用户提问的语言」。
    /// </summary>
    public static class AssistantApi
    {
        /// <summary>超时由每次请求的 CancellationTokenSource 控制（见 LlmProfile.TimeoutSeconds），这里不设全局上限。</summary>
        static readonly HttpClient Llm = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        static readonly JsonSerializerOptions JsonOpt = new JsonSerializerOptions { WriteIndented = false };

        const int MaxRounds = 4;
        const int MaxHistory = 10;
        const int MaxMessageChars = 4000;
        const int MaxToolChars = 20000;
        const int MaxProfiles = 12;

        static readonly string[] Providers = new[] { "openai", "deepseek", "ollama", "azure-openai", "custom" };

        public static void MapAssistantApi(this WebApplication app)
        {
            app.MapGet("/api/assistant/status", (HttpContext ctx, BetterIOT.Service.Mcp.McpRuntime runtime) => Results.Json(StatusOf(runtime, McpCatalog.RequestLang(ctx))));

            //保存多套 LLM 配置：只改内存中的 ConfigInfo 并写回 Config.json，MCP 与采集都不受影响
            app.MapPost("/api/assistant/llm/save", async (HttpContext ctx, BetterIOT.Service.Mcp.McpRuntime runtime) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                Dictionary<string, JsonElement> body = await ReadBody(ctx);
                string error;
                List<LlmProfile> profiles;
                string activeId;
                bool aiEnable;
                if (!BuildProfiles(body, out profiles, out activeId, out aiEnable, out error, lang))
                {
                    return Results.Json(new { ok = false, error }, statusCode: 400);
                }

                ConfigInfo c = Program.configInfo;
                c.AiEnable = aiEnable;
                c.LlmProfiles = profiles;
                c.AiActiveLlm = activeId;
                ConfigInfo.WriteConfigData(c);

                LlmProfile active = Active(c);
                Program.Events.Add("info", "助手", "", T(lang,
                    "LLM 配置已保存（" + profiles.Count + " 套，生效：" + (active == null ? "无" : active.Name + "/" + active.Model) + "）",
                    "LLM configuration saved (" + profiles.Count + " profile(s), active: " + (active == null ? "none" : active.Name + "/" + active.Model) + ")"));
                return Results.Json(new
                {
                    ok = true,
                    note = T(lang, "LLM 配置已写入 Config.json，立即生效，不需要重启服务", "The LLM configuration was written to Config.json and takes effect immediately; no service restart is needed"),
                    status = StatusOf(runtime, lang)
                });
            });

            //测试连通：可以测已保存的某一套（传 id），也可以测界面上还没保存的内容（传 baseUrl/model/...）
            app.MapPost("/api/assistant/llm/test", async (HttpContext ctx) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                Dictionary<string, JsonElement> body = await ReadBody(ctx);
                LlmProfile p = TestTarget(body, out string error, lang);
                if (p == null)
                {
                    return Results.Json(new { ok = false, error }, statusCode: 400);
                }

                TestResult r = await Ping(p, ctx.RequestAborted, lang);
                return Results.Json(new { ok = r.ok, latencyMs = r.latencyMs, message = r.message, reply = r.reply, model = p.Model, timeoutSeconds = p.SafeTimeout() });
            });

            //备用方式：一次问答，不调用大模型，直接给出结论与用到的工具
            app.MapPost("/api/assistant/ask", async (HttpContext ctx, BetterIOT.Service.Core.DriveStatusService status, BetterIOT.Service.LocalDB.IotDb db, BetterIOT.Service.Mcp.McpRuntime runtime) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                Dictionary<string, JsonElement> body = await ReadBody(ctx);
                string question = Str(body, "question");
                if (string.IsNullOrWhiteSpace(question))
                {
                    return Results.Json(new { ok = false, error = T(lang, "question 不能为空", "question is required") }, statusCode: 400);
                }
                if (question.Length > MaxMessageChars)
                {
                    question = question.Substring(0, MaxMessageChars);
                }

                Dictionary<string, object> route = McpRouter.Route(question, 3);
                List<McpRouter.Candidate> candidates = (List<McpRouter.Candidate>)route["candidates"];
                string tool = candidates.Count > 0 ? candidates[0].tool : "assistant.route";
                Dictionary<string, JsonElement> args = ToArgs(candidates.Count > 0 ? candidates[0].arguments : null);

                McpTools tools = new McpTools(new McpContext { Status = status, Db = db, Runtime = runtime, lang = lang });
                Stopwatch sw = Stopwatch.StartNew();
                McpResult r = tools.Call(tool, args);
                sw.Stop();
                //助手调用与 MCP 客户端调用写同一份调用日志，界面上「调用日志」能看到 source=assistant
                McpCallLog.Write("assistant", "ask", tool, JsonSerializer.Serialize(args, JsonOpt), r.ok, r.message, sw.ElapsedMilliseconds, Remote(ctx));
                string answer = AssistantAnswer.Build(tool, r, args, lang);

                Program.Events.Add("info", "助手", "", T(lang, "本地问答：" + question + " → " + tool, "Local answer: " + question + " → " + tool));
                return Results.Json(new
                {
                    ok = r.ok,
                    mode = "local",
                    question,
                    tool,
                    title = Title(tool, lang),
                    args,
                    answer,
                    data = r.data,
                    message = r.message,
                    candidates = candidates.Select(c => new { tool = c.tool, title = Title(c.tool, lang), kind = c.kind, score = c.score, reasons = c.reasons }).ToList()
                });
            });

            //大模型方式：SSE 流式，模型可调用 MCP 工具
            app.MapPost("/api/assistant/chat", async (HttpContext ctx, BetterIOT.Service.Core.DriveStatusService status, BetterIOT.Service.LocalDB.IotDb db, BetterIOT.Service.Mcp.McpRuntime runtime) =>
            {
                string lang = McpCatalog.RequestLang(ctx);
                ConfigInfo c = Program.configInfo;
                LlmProfile p = Active(c);
                if (c.AiEnable == false || p == null)
                {
                    return Results.Json(new { ok = false, error = NotReady(lang) }, statusCode: 409);
                }

                Dictionary<string, JsonElement> body = await ReadBody(ctx);
                List<Dictionary<string, string>> history = ReadHistory(body);
                if (history.Count == 0)
                {
                    return Results.Json(new { ok = false, error = T(lang, "messages 不能为空", "messages is required") }, statusCode: 400);
                }

                ctx.Response.ContentType = "text/event-stream";
                ctx.Response.Headers["Cache-Control"] = "no-cache";
                ctx.Response.Headers["X-Accel-Buffering"] = "no";

                McpTools tools = new McpTools(new McpContext { Status = status, Db = db, Runtime = runtime, lang = lang });
                string conversationId = Guid.NewGuid().ToString("N");
                await Write(ctx, "conversation", new { id = conversationId, mode = "llm", model = p.Model, provider = p.Provider, name = p.Name });
                await Write(ctx, "meta", new { tools = McpCatalog.All.Count, timeoutSeconds = p.SafeTimeout(), lang });

                List<object> convo = new List<object> { new { role = "system", content = SystemPrompt(p, lang) } };
                foreach (Dictionary<string, string> m in history)
                {
                    convo.Add(new { role = m["role"], content = Cut(m["content"], MaxMessageChars) });
                }

                try
                {
                    for (int round = 0; round < MaxRounds; round++)
                    {
                        StreamResult res = await StreamOnce(ctx, p, convo, ctx.RequestAborted, lang);
                        if (res.Error != null)
                        {
                            await Write(ctx, "error", new { message = res.Error });
                            return null;
                        }
                        if (res.ToolCalls.Count == 0)
                        {
                            break;
                        }
                        convo.Add(new
                        {
                            role = "assistant",
                            content = res.Text ?? "",
                            //回填给模型时必须用 OpenAI 的线上格式：arguments 是一段 JSON 字符串，不是对象
                            tool_calls = res.ToolCalls.Select((tc) => new
                            {
                                id = tc.id,
                                type = "function",
                                function = new { name = tc.name, arguments = tc.arguments.ToString() }
                            }).ToList()
                        });
                        foreach (ToolCall tc in res.ToolCalls)
                        {
                            await Write(ctx, "tool_call", new { id = tc.id, name = tc.name, arguments = tc.arguments.ToString() });
                            Dictionary<string, JsonElement> targs = ToArgs(ParseJson(tc.arguments.ToString()));
                            Stopwatch sw = Stopwatch.StartNew();
                            McpResult r = tools.Call(tc.name, targs);
                            sw.Stop();
                            McpCallLog.Write("assistant", "chat", tc.name, tc.arguments.ToString(), r.ok, r.message, sw.ElapsedMilliseconds, Remote(ctx));
                            string payload = JsonSerializer.Serialize(new { ok = r.ok, data = r.data, message = r.message }, JsonOpt);
                            await Write(ctx, "tool_result", new { id = tc.id, name = tc.name, title = Title(tc.name, lang), ok = r.ok, message = r.message });
                            convo.Add(new { role = "tool", tool_call_id = tc.id, content = Cut(payload, MaxToolChars) });
                        }
                        if (round == MaxRounds - 1)
                        {
                            convo.Add(new { role = "system", content = T(lang,
                                "请基于以上工具返回的数据直接给出最终回答，用用户提问所用的语言回答（中文提问用中文，英文提问用英文），先结论再数据。",
                                "Now give the final answer based on the data the tools returned. Answer in the language the user asked in (Chinese if asked in Chinese, English if asked in English): conclusion first, then the data.") });
                            StreamResult last = await StreamOnce(ctx, p, convo, ctx.RequestAborted, lang);
                            if (last.Error != null)
                            {
                                await Write(ctx, "error", new { message = last.Error });
                            }
                        }
                    }
                    await Write(ctx, "done", new { ok = true });
                }
                catch (Exception ex)
                {
                    await Write(ctx, "error", new { message = T(lang, "助手调用异常：", "Assistant error: ") + ex.Message });
                }
                //SSE 的正文已经直接写在 Response.Body 上，这里不再返回第二个正文
                return null;
            });
        }

        //================ 助手状态 ==================
        static string NotReady(string lang)
        {
            return T(lang,
                "助手还没有可用的大模型。请在「MCP 配置 → 大模型（LLM）」里填好接口地址与模型名并启用，或勾选启用「备用：本地问答」。",
                "The assistant has no usable LLM profile yet. Fill in an API base URL and a model name under MCP Settings → LLM Profiles and enable it, or turn on the fallback \"Local answers\".");
        }

        /// <summary>当前生效的那一套 LLM：优先 AiActiveLlm 指定的，其次第一套可用的</summary>
        public static LlmProfile Active(ConfigInfo c)
        {
            if (c == null || c.LlmProfiles == null)
            {
                return null;
            }
            LlmProfile p = c.LlmProfiles.FirstOrDefault(x => x != null && x.Id == c.AiActiveLlm);
            if (p == null || p.IsUsable() == false)
            {
                p = c.LlmProfiles.FirstOrDefault(x => x != null && x.IsUsable());
            }
            return p != null && p.IsUsable() ? p : null;
        }

        static object StatusOf(BetterIOT.Service.Mcp.McpRuntime runtime, string lang)
        {
            bool en = McpCatalog.IsEn(lang);
            ConfigInfo c = Program.configInfo;
            LlmProfile active = Active(c);
            bool ready = c.AiEnable && active != null;
            return new
            {
                enabled = ready,
                assistantEnabled = c.AiEnable,
                mode = ready ? "llm" : "off",
                //备用方式（不调用大模型）始终可用，界面上作为「本地问答」开关暴露出来
                localAvailable = true,
                reason = ready ? "" : NotReady(lang),
                activeId = ready ? active.Id : "",
                provider = ready ? active.Provider : "",
                llmName = ready ? active.Name : "",
                model = ready ? active.Model : "",
                baseUrl = ready ? active.BaseUrl : "",
                timeoutSeconds = ready ? active.SafeTimeout() : 0,
                temperature = ready ? active.Temperature : 0d,
                maxTokens = ready ? active.MaxTokens : 0,
                mcpRunning = runtime.Snapshot().running,
                tools = McpCatalog.All.Count,
                readTools = McpCatalog.All.Count(n => n.kind == "read"),
                writeTools = McpCatalog.All.Count(n => n.kind == "write"),
                maxRounds = MaxRounds,
                maxProfiles = MaxProfiles,
                timeoutRange = new { min = LlmProfile.MinTimeout, max = LlmProfile.MaxTimeout, def = LlmProfile.DefaultTimeout },
                providers = Providers,
                profiles = (c.LlmProfiles ?? new List<LlmProfile>()).Select(x => new
                {
                    id = x.Id,
                    name = x.Name,
                    provider = x.Provider,
                    baseUrl = x.BaseUrl,
                    model = x.Model,
                    timeoutSeconds = x.SafeTimeout(),
                    temperature = x.Temperature,
                    maxTokens = x.MaxTokens,
                    systemPrompt = x.SystemPrompt ?? "",
                    enabled = x.Enabled,
                    remark = x.Remark ?? "",
                    hasKey = !string.IsNullOrEmpty(x.ApiKey),
                    keyMasked = Mask(x.ApiKey),
                    apiKey = x.ApiKey ?? "",
                    usable = x.IsUsable(),
                    active = ready && active != null && x.Id == active.Id
                }).ToList(),
                greeting = ready
                    ? T(lang,
                        "我是这台网关的助手，现在用的是「" + active.Name + "」(" + active.Model + ")。可以直接问现场的情况，也可以让我直接改配置。",
                        "I am this gateway's assistant, currently using \"" + active.Name + "\" (" + active.Model + "). Ask me about the site as it is now, or ask me to change the configuration for you.")
                    : T(lang,
                        "助手需要先配好一个大模型（接口地址 + 模型名）才能使用。配好后这里会显示问候语与常用问题。",
                        "The assistant needs one LLM profile (API base URL + model name) before it can be used. Once it is configured, a greeting and suggested questions will appear here."),
                suggestions = en
                    ? new[]
                    {
                        "What is the status of this gateway right now",
                        "Which devices are collecting data now",
                        "How much data is backlogged in the local cache",
                        "Set the cycle time of SIM001 to 5 seconds"
                    }
                    : new[]
                    {
                        "现在网关的运行情况怎么样",
                        "现在有哪些设备在采集",
                        "本地缓存积压了多少数据",
                        "把 SIM001 的采集周期改成 5 秒"
                    }
            };
        }

        //================ 保存 LLM 配置 ==================
        static bool BuildProfiles(Dictionary<string, JsonElement> body, out List<LlmProfile> profiles, out string activeId, out bool aiEnable, out string error, string lang)
        {
            profiles = new List<LlmProfile>();
            activeId = "";
            aiEnable = false;
            error = "";

            if (body == null)
            {
                error = T(lang, "请求体为空", "The request body is empty");
                return false;
            }
            aiEnable = Bool(body, "aiEnable", false);
            activeId = Str(body, "activeId") ?? "";

            JsonElement el;
            if (!body.TryGetValue("profiles", out el) || el.ValueKind != JsonValueKind.Array)
            {
                error = T(lang, "profiles 必须是数组", "profiles must be an array");
                return false;
            }
            if (el.GetArrayLength() > MaxProfiles)
            {
                error = T(lang, "最多只能配置 " + MaxProfiles + " 套大模型", "You can configure at most " + MaxProfiles + " LLM profiles");
                return false;
            }

            int index = 0;
            foreach (JsonElement item in el.EnumerateArray())
            {
                index++;
                if (item.ValueKind != JsonValueKind.Object)
                {
                    error = T(lang, "第 " + index + " 套配置格式不对", "Profile #" + index + " is not a valid object");
                    return false;
                }
                Dictionary<string, JsonElement> o = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
                foreach (JsonProperty jp in item.EnumerateObject())
                {
                    o[jp.Name] = jp.Value;
                }

                LlmProfile p = new LlmProfile();
                p.Id = Str(o, "id") ?? "";
                p.Name = Cut((Str(o, "name") ?? "").Trim(), 40);
                p.Provider = Str(o, "provider") ?? "openai";
                if (Providers.Contains(p.Provider) == false)
                {
                    p.Provider = "custom";
                }
                p.BaseUrl = Cut((Str(o, "baseUrl") ?? "").Trim(), 300);
                p.Model = Cut((Str(o, "model") ?? "").Trim(), 100);
                p.Temperature = Num(o, "temperature", 0.7);
                p.MaxTokens = (int)Num(o, "maxTokens", 2048);
                p.SystemPrompt = Cut(Str(o, "systemPrompt") ?? "", 4000);
                p.Enabled = Bool(o, "enabled", true);
                p.Remark = Cut(Str(o, "remark") ?? "", 200);
                int timeout = (int)Num(o, "timeoutSeconds", LlmProfile.DefaultTimeout);
                if (timeout < LlmProfile.MinTimeout || timeout > LlmProfile.MaxTimeout)
                {
                    error = T(lang, "第 " + index + " 套配置的超时必须在 " + LlmProfile.MinTimeout + "-" + LlmProfile.MaxTimeout + " 秒之间",
                        "The timeout of profile #" + index + " must be between " + LlmProfile.MinTimeout + " and " + LlmProfile.MaxTimeout + " seconds");
                    return false;
                }
                p.TimeoutSeconds = timeout;
                if (p.Temperature < 0 || p.Temperature > 2)
                {
                    error = T(lang, "第 " + index + " 套配置的 temperature 必须在 0-2 之间", "The temperature of profile #" + index + " must be between 0 and 2");
                    return false;
                }
                if (p.MaxTokens < 1 || p.MaxTokens > 32768)
                {
                    error = T(lang, "第 " + index + " 套配置的 maxTokens 必须在 1-32768 之间", "The maxTokens of profile #" + index + " must be between 1 and 32768");
                    return false;
                }
                if (p.BaseUrl.Length > 0 && Uri.IsWellFormedUriString(p.BaseUrl, UriKind.Absolute) == false)
                {
                    error = T(lang, "第 " + index + " 套配置的接口地址必须是 http:// 或 https:// 开头的完整地址", "The base URL of profile #" + index + " must be a full URL starting with http:// or https://");
                    return false;
                }
                if (string.IsNullOrWhiteSpace(p.Name))
                {
                    p.Name = p.Provider + " " + index;
                }

                //密钥按界面上填的内容保存（界面上会回显已保存的密钥，留空就是没有密钥）
                p.ApiKey = (Str(o, "apiKey") ?? "").Trim();

                if (string.IsNullOrWhiteSpace(p.Id))
                {
                    p.Id = Guid.NewGuid().ToString("N");
                }
                profiles.Add(p);
            }

            string want = activeId;
            if (string.IsNullOrWhiteSpace(want) || profiles.FirstOrDefault(x => x.Id == want) == null)
            {
                LlmProfile first = profiles.FirstOrDefault(x => x.IsUsable());
                activeId = first == null ? (profiles.Count > 0 ? profiles[0].Id : "") : first.Id;
            }
            return true;
        }

        //================ 测试连通 ==================
        sealed class TestResult
        {
            public bool ok { get; set; }
            public int latencyMs { get; set; }
            public string message { get; set; } = "";
            public string reply { get; set; } = "";
        }

        static LlmProfile TestTarget(Dictionary<string, JsonElement> body, out string error, string lang)
        {
            error = "";
            Dictionary<string, JsonElement> o = body ?? new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            string id = Str(o, "id") ?? "";
            LlmProfile saved = Program.configInfo.LlmProfiles == null ? null
                : Program.configInfo.LlmProfiles.FirstOrDefault(x => x != null && x.Id == id);

            LlmProfile p = new LlmProfile();
            p.Id = id;
            p.Provider = Str(o, "provider") ?? (saved == null ? "openai" : saved.Provider);
            p.BaseUrl = (Str(o, "baseUrl") ?? (saved == null ? "" : saved.BaseUrl)).Trim();
            p.Model = (Str(o, "model") ?? (saved == null ? "" : saved.Model)).Trim();
            string key = Str(o, "apiKey");
            p.ApiKey = string.IsNullOrWhiteSpace(key) ? (saved == null ? "" : saved.ApiKey) : key.Trim();
            int timeout = (int)Num(o, "timeoutSeconds", saved == null ? LlmProfile.DefaultTimeout : saved.SafeTimeout());
            p.TimeoutSeconds = timeout;

            if (string.IsNullOrWhiteSpace(p.BaseUrl) || string.IsNullOrWhiteSpace(p.Model))
            {
                error = T(lang, "测试连通需要接口地址与模型名", "A connectivity test needs a base URL and a model name");
                return null;
            }
            if (Uri.IsWellFormedUriString(p.BaseUrl, UriKind.Absolute) == false)
            {
                error = T(lang, "接口地址必须是 http:// 或 https:// 开头的完整地址", "The base URL must be a full URL starting with http:// or https://");
                return null;
            }
            if (timeout < LlmProfile.MinTimeout || timeout > LlmProfile.MaxTimeout)
            {
                error = T(lang, "超时必须在 " + LlmProfile.MinTimeout + "-" + LlmProfile.MaxTimeout + " 秒之间", "The timeout must be between " + LlmProfile.MinTimeout + " and " + LlmProfile.MaxTimeout + " seconds");
                return null;
            }
            return p;
        }

        static async Task<TestResult> Ping(LlmProfile p, CancellationToken cancel, string lang)
        {
            TestResult r = new TestResult();
            DateTime t0 = DateTime.Now;
            using (CancellationTokenSource cts = CancellationTokenSource.CreateLinkedTokenSource(cancel))
            {
                cts.CancelAfter(TimeSpan.FromSeconds(p.SafeTimeout()));
                try
                {
                    using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Post, ChatUrl(p.BaseUrl)))
                    {
                        if (string.IsNullOrEmpty(p.ApiKey) == false)
                        {
                            req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + p.ApiKey);
                        }
                        req.Content = new StringContent(JsonSerializer.Serialize(new
                        {
                            model = p.Model,
                            messages = new[] { new { role = "user", content = "ping" } },
                            max_tokens = 16,
                            temperature = 0,
                            stream = false
                        }, JsonOpt), Encoding.UTF8, "application/json");

                        using (HttpResponseMessage res = await Llm.SendAsync(req, cts.Token))
                        {
                            string text = await res.Content.ReadAsStringAsync();
                            r.latencyMs = (int)(DateTime.Now - t0).TotalMilliseconds;
                            if (res.IsSuccessStatusCode == false)
                            {
                                r.ok = false;
                                r.message = T(lang, "接口返回 ", "The API returned ") + (int)res.StatusCode + T(lang, "：", ": ") + Cut(text, 300);
                                return r;
                            }
                            r.ok = true;
                            r.message = T(lang, "连接成功，往返 " + r.latencyMs + " ms", "Connected, round trip " + r.latencyMs + " ms");
                            try
                            {
                                using (JsonDocument doc = JsonDocument.Parse(text))
                                {
                                    if (doc.RootElement.TryGetProperty("choices", out JsonElement ch) && ch.ValueKind == JsonValueKind.Array && ch.GetArrayLength() > 0)
                                    {
                                        JsonElement msg = ch[0].GetProperty("message");
                                        if (msg.TryGetProperty("content", out JsonElement ct) && ct.ValueKind == JsonValueKind.String)
                                        {
                                            r.reply = Cut(ct.GetString(), 200);
                                        }
                                    }
                                }
                            }
                            catch { }
                            return r;
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    r.latencyMs = (int)(DateTime.Now - t0).TotalMilliseconds;
                    r.ok = false;
                    r.message = cancel.IsCancellationRequested
                        ? T(lang, "已取消（页面关闭了这次测试）", "Cancelled (the page closed this test)")
                        : T(lang,
                            "访问超时：超过 " + p.SafeTimeout() + " 秒没有返回。本地模型（Ollama 等）第一次加载模型较慢，可以把这套配置的超时调大。",
                            "Timed out: no response within " + p.SafeTimeout() + " seconds. Local models (Ollama and similar) are slow on the first model load, so you can raise the timeout of this profile.");
                    return r;
                }
                catch (Exception ex)
                {
                    r.latencyMs = (int)(DateTime.Now - t0).TotalMilliseconds;
                    r.ok = false;
                    r.message = T(lang, "连接失败：", "Connection failed: ") + ex.Message;
                    return r;
                }
            }
        }

        //================ 大模型调用 ==================
        sealed class ToolCall
        {
            public string id { get; set; } = "";
            public string name { get; set; } = "";
            public StringBuilder arguments { get; set; } = new StringBuilder();
        }

        sealed class StreamResult
        {
            public string Text { get; set; } = "";
            public List<ToolCall> ToolCalls { get; set; } = new List<ToolCall>();
            public string Error { get; set; }
        }

        static string SystemPrompt(LlmProfile p, string lang)
        {
            if (p != null && string.IsNullOrWhiteSpace(p.SystemPrompt) == false)
            {
                return p.SystemPrompt;
            }
            //语言由用户的提问决定：这里只要求「用用户提问的语言回答」，不强制界面语言
            return T(lang,
                "你是 BetterIOT 工业数据采集边缘网关的内置助手。"
                + "用用户提问所用的语言回答（中文提问用中文，英文提问用英文），先给结论，再列关键数据，最后说明用了哪些工具；不要直接输出原始 JSON。"
                + "涉及设备、点位、配置、缓存或数据的问题，必须调用工具拿到真实结果后再回答，不要凭猜测。"
                + "会改变软件状态的操作（启停驱动、改配置、增删点位、清缓存）要先确认参数完整再调用；参数不全时向用户追问。",
                "You are the built-in assistant of a BetterIOT industrial data-collection edge gateway. "
                + "Answer in the language the user asked in (Chinese if asked in Chinese, English if asked in English): conclusion first, then the key data, then which tools you used; never dump raw JSON. "
                + "For anything about devices, data points, configuration, cache or collected data, call a tool and answer from its real result instead of guessing. "
                + "For operations that change the software (start/stop drivers, edit configuration, add or remove data points, clear the cache) check that the parameters are complete before calling a tool; if they are missing, ask the user.");
        }

        static List<Dictionary<string, string>> ReadHistory(Dictionary<string, JsonElement> body)
        {
            List<Dictionary<string, string>> list = new List<Dictionary<string, string>>();
            if (body == null || !body.TryGetValue("messages", out JsonElement el) || el.ValueKind != JsonValueKind.Array)
            {
                return list;
            }
            foreach (JsonElement m in el.EnumerateArray())
            {
                if (m.ValueKind != JsonValueKind.Object)
                {
                    continue;
                }
                string role = m.TryGetProperty("role", out JsonElement r) ? r.GetString() ?? "user" : "user";
                string content = m.TryGetProperty("content", out JsonElement c) ? c.GetString() ?? "" : "";
                if (string.IsNullOrWhiteSpace(content))
                {
                    continue;
                }
                if (role != "user" && role != "assistant")
                {
                    role = "user";
                }
                list.Add(new Dictionary<string, string> { { "role", role }, { "content", content } });
            }
            if (list.Count > MaxHistory)
            {
                list = list.Skip(list.Count - MaxHistory).ToList();
            }
            return list;
        }

        static async Task<StreamResult> StreamOnce(HttpContext ctx, LlmProfile p, List<object> convo, CancellationToken cancel, string lang)
        {
            StreamResult outResult = new StreamResult();
            Dictionary<int, ToolCall> calls = new Dictionary<int, ToolCall>();

            using (CancellationTokenSource cts = CancellationTokenSource.CreateLinkedTokenSource(cancel))
            {
                cts.CancelAfter(TimeSpan.FromSeconds(p.SafeTimeout()));
                try
                {
                    using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Post, ChatUrl(p.BaseUrl)))
                    {
                        if (string.IsNullOrEmpty(p.ApiKey) == false)
                        {
                            req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + p.ApiKey);
                        }
                        string payload = JsonSerializer.Serialize(new
                        {
                            model = p.Model,
                            stream = true,
                            temperature = p.Temperature,
                            max_tokens = p.MaxTokens,
                            tool_choice = "auto",
                            messages = convo,
                            tools = McpCatalog.Localized(lang).Select(t => new
                            {
                                type = "function",
                                function = new { name = t.name, description = t.title + (McpCatalog.IsEn(lang) ? ". " : "。") + t.description, parameters = t.inputSchema }
                            }).ToList()
                        }, JsonOpt);
                        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

                        using (HttpResponseMessage res = await Llm.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token))
                        {
                            if (res.IsSuccessStatusCode == false)
                            {
                                string err = await res.Content.ReadAsStringAsync();
                                outResult.Error = T(lang, "大模型接口返回 ", "The LLM API returned ") + (int)res.StatusCode + T(lang, "：", ": ") + Cut(err, 400);
                                return outResult;
                            }
                            using (Stream stream = await res.Content.ReadAsStreamAsync())
                            using (StreamReader reader = new StreamReader(stream))
                            {
                                string line;
                                while ((line = await reader.ReadLineAsync()) != null)
                                {
                                    if (line.StartsWith("data:") == false)
                                    {
                                        continue;
                                    }
                                    string data = line.Substring(5).Trim();
                                    if (data == "[DONE]")
                                    {
                                        break;
                                    }
                                    JsonDocument doc;
                                    try
                                    {
                                        doc = JsonDocument.Parse(data);
                                    }
                                    catch
                                    {
                                        continue;
                                    }
                                    if (!doc.RootElement.TryGetProperty("choices", out JsonElement choices)
                                        || choices.ValueKind != JsonValueKind.Array || choices.GetArrayLength() == 0)
                                    {
                                        continue;
                                    }
                                    JsonElement delta = choices[0].GetProperty("delta");
                                    if (delta.TryGetProperty("content", out JsonElement content) && content.ValueKind == JsonValueKind.String)
                                    {
                                        string text = content.GetString() ?? "";
                                        if (text.Length > 0)
                                        {
                                            outResult.Text += text;
                                            await Write(ctx, "delta", new { text });
                                        }
                                    }
                                    if (delta.TryGetProperty("tool_calls", out JsonElement tcs) && tcs.ValueKind == JsonValueKind.Array)
                                    {
                                        foreach (JsonElement tc in tcs.EnumerateArray())
                                        {
                                            int index = tc.TryGetProperty("index", out JsonElement idx) && idx.TryGetInt32(out int i) ? i : 0;
                                            if (!calls.TryGetValue(index, out ToolCall call))
                                            {
                                                call = new ToolCall();
                                                calls[index] = call;
                                            }
                                            if (tc.TryGetProperty("id", out JsonElement id) && id.ValueKind == JsonValueKind.String)
                                            {
                                                call.id = id.GetString();
                                            }
                                            if (tc.TryGetProperty("function", out JsonElement fn))
                                            {
                                                if (fn.TryGetProperty("name", out JsonElement nm) && nm.ValueKind == JsonValueKind.String)
                                                {
                                                    call.name += nm.GetString();
                                                }
                                                if (fn.TryGetProperty("arguments", out JsonElement ar) && ar.ValueKind == JsonValueKind.String)
                                                {
                                                    call.arguments.Append(ar.GetString());
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    outResult.Error = cancel.IsCancellationRequested
                        ? T(lang, "已停止（页面关闭了这次请求）", "Stopped (the page closed this request)")
                        : T(lang,
                            "访问超时：「" + p.Name + "」超过 " + p.SafeTimeout() + " 秒没有返回。可以在 LLM 配置里把这套模型的超时调大（本地 Ollama 首次加载模型较慢）。",
                            "Timed out: \"" + p.Name + "\" did not respond within " + p.SafeTimeout() + " seconds. You can raise this profile's timeout in the LLM settings (a local Ollama is slow when it loads a model for the first time).");
                    return outResult;
                }
                catch (Exception ex)
                {
                    outResult.Error = T(lang, "调用大模型失败：", "The model call failed: ") + ex.Message;
                    return outResult;
                }
            }

            outResult.ToolCalls = calls.Values.Where(t => !string.IsNullOrEmpty(t.name))
                .Select(t => new ToolCall { id = t.id, name = t.name, arguments = t.arguments }).ToList();
            return outResult;
        }

        static string ChatUrl(string baseUrl)
        {
            string u = baseUrl.Trim();
            if (u.EndsWith("/"))
            {
                u = u.Substring(0, u.Length - 1);
            }
            if (u.EndsWith("/chat/completions"))
            {
                return u;
            }
            return u + "/chat/completions";
        }

        static async Task Write(HttpContext ctx, string type, object data)
        {
            string line = "event: " + type + "\ndata: " + JsonSerializer.Serialize(data, JsonOpt) + "\n\n";
            byte[] bytes = Encoding.UTF8.GetBytes(line);
            await ctx.Response.Body.WriteAsync(bytes, 0, bytes.Length);
            await ctx.Response.Body.FlushAsync();
        }

        //================ 小工具 ==================
        static async Task<Dictionary<string, JsonElement>> ReadBody(HttpContext ctx)
        {
            string text = await new StreamReader(ctx.Request.Body).ReadToEndAsync();
            if (string.IsNullOrWhiteSpace(text))
            {
                return new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            }
            try
            {
                using (JsonDocument doc = JsonDocument.Parse(text))
                {
                    Dictionary<string, JsonElement> props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
                    foreach (JsonProperty p in doc.RootElement.EnumerateObject())
                    {
                        props[p.Name] = p.Value.Clone();
                    }
                    return props;
                }
            }
            catch
            {
                return new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            }
        }

        static string Str(Dictionary<string, JsonElement> a, string key)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v) && v.ValueKind == JsonValueKind.String)
            {
                return v.GetString();
            }
            return null;
        }

        static bool Bool(Dictionary<string, JsonElement> a, string key, bool def)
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
            return def;
        }

        static double Num(Dictionary<string, JsonElement> a, string key, double def)
        {
            if (a != null && a.TryGetValue(key, out JsonElement v))
            {
                if (v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out double d))
                {
                    return d;
                }
                if (v.ValueKind == JsonValueKind.String && double.TryParse(v.GetString(), out double s))
                {
                    return s;
                }
            }
            return def;
        }

        static string Remote(HttpContext ctx)
        {
            return ctx.Connection.RemoteIpAddress == null ? "" : ctx.Connection.RemoteIpAddress.ToString();
        }

        static string Mask(string key)
        {
            if (string.IsNullOrEmpty(key))
            {
                return "";
            }
            if (key.Length <= 8)
            {
                return "****";
            }
            return key.Substring(0, 4) + "****" + key.Substring(key.Length - 4);
        }

        static Dictionary<string, object> ParseJson(string text)
        {
            if (string.IsNullOrWhiteSpace(text))
            {
                return new Dictionary<string, object>();
            }
            try
            {
                return JsonSerializer.Deserialize<Dictionary<string, object>>(text) ?? new Dictionary<string, object>();
            }
            catch
            {
                return new Dictionary<string, object>();
            }
        }

        static Dictionary<string, JsonElement> ToArgs(Dictionary<string, object> args)
        {
            Dictionary<string, JsonElement> props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            if (args == null || args.Count == 0)
            {
                return props;
            }
            try
            {
                using (JsonDocument doc = JsonDocument.Parse(JsonSerializer.Serialize(args)))
                {
                    foreach (JsonProperty p in doc.RootElement.EnumerateObject())
                    {
                        props[p.Name] = p.Value.Clone();
                    }
                }
            }
            catch { }
            return props;
        }

        static string Title(string tool, string lang)
        {
            McpToolDef def = McpCatalog.Find(tool);
            if (def == null)
            {
                return tool;
            }
            return McpCatalog.IsEn(lang) ? def.titleEn : def.title;
        }

        /// <summary>按请求语言取一份文本（lang 为 "en" 时返回英文）</summary>
        static string T(string lang, string zh, string en)
        {
            return McpCatalog.IsEn(lang) ? en : zh;
        }

        static string Cut(string text, int max)
        {
            if (string.IsNullOrEmpty(text) || text.Length <= max)
            {
                return text;
            }
            return text.Substring(0, max) + "…";
        }
    }
}
