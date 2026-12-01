using System;
using System.Collections.Generic;
using System.Text;
using System.Text.Json;

namespace BetterIOT.Service.Config
{
    public class ConfigInfo
    {
        const string CardInfoFileName = "Config.json";
        /// <summary>
        /// 是否启用mqtt
        /// </summary>
        public bool MQTTEnable { get; set; } = false;
        public string ClientId { get; set; }
        public string MQTTerver { get; set; }
        public int MQTTPort { get; set; }
        public string MQTTUsr { get; set; }
        public string MQTTPsw { get; set; }
        public string Topic_IOTDATA { get; set; }

        /// <summary>
        /// 是否启用 InfluxDB 落库（订阅 MQTT 的 Topic_IOTDATA 后写入时序库）
        /// </summary>
        public bool InfluxEnable { get; set; } = false;
        public string InfluxUrl { get; set; }
        public string InfluxToken { get; set; }
        public string InfluxOrg { get; set; }
        public string InfluxBucket { get; set; }

        /// <summary>
        /// 是否启用 UDP 网络发现服务
        /// </summary>
        public bool UdpEnable { get; set; } = false;

        /// <summary>
        /// UDP 网络发现监听端口。1024 以下为特权端口（Linux 需要 root），
        /// 因此默认 0 表示不启用，由部署环境显式指定。
        /// </summary>
        public int UdpListenPort { get; set; } = 0;

        /// <summary>
        /// Web 配置管理端监听地址
        /// </summary>
        public string WebUrl { get; set; } = "http://127.0.0.1:5080";

        /// <summary>
        /// Web 配置管理端的访问密钥（X-API-Key）。
        /// 为空表示不校验（仅适合监听 127.0.0.1 的本地调试）；
        /// 当 WebUrl 绑定到 0.0.0.0 等对外地址时必须设置，否则任何人都能改配置、启停驱动，
        /// 并能通过 /api/config 读到 MQTT 密码与 InfluxDB token。
        /// </summary>
        public string WebApiKey { get; set; } = "";

        /// <summary>
        /// 是否启用 MCP 服务（Model Context Protocol）。
        /// 启用后在 McpPort 上单独监听一个 JSON-RPC 端点，AI 助手或上位机可以通过
        /// tools/list 发现工具、通过 tools/call 读取网关数据或直接修改配置、启停设备驱动。
        /// </summary>
        public bool McpEnable { get; set; } = true;

        /// <summary>
        /// MCP 独立监听端口。必须与 WebUrl 的端口不同，否则两个宿主会争抢同一个端口。
        /// </summary>
        public int McpPort { get; set; } = 5081;

        /// <summary>
        /// MCP 的 JSON-RPC 路径（POST 为协议入口，GET 为健康检查）
        /// </summary>
        public string McpPath { get; set; } = "/mcp";

        /// <summary>
        /// MCP 访问令牌（Authorization: Bearer 或 X-Mcp-Token）。
        /// 为空时只允许本机（127.0.0.1 / ::1）访问，便于本地调试而不暴露工具。
        /// </summary>
        public string McpToken { get; set; } = "";

        /// <summary>
        /// 是否允许外部（非本机）访问 MCP。
        /// false：没配令牌时只有 127.0.0.1 / ::1 能连；true：局域网内都可以连。
        /// 只要配了 McpToken，无论这里的值是什么都按令牌鉴权。
        /// </summary>
        public bool McpAllowRemote { get; set; } = false;

        /// <summary>
        /// 内置 AI 助手总开关。关掉后助手不可用（MCP 服务本身不受影响，仍可以独立连接）。
        /// </summary>
        public bool AiEnable { get; set; } = false;

        /// <summary>
        /// 可配置多套大模型（全部按 OpenAI 兼容的 POST {BaseUrl}/chat/completions 调用，
        /// 所以 OpenAI / DeepSeek / Ollama / vLLM / LM Studio 等都能直接用）。
        /// 助手每次对话都用 AiActiveLlm 指定的那一套；那一套自己的 TimeoutSeconds 就是访问超时，
        /// 本地加载较慢的 Ollama 可以把超时放宽到 600 秒。
        /// </summary>
        public List<LlmProfile> LlmProfiles { get; set; } = new List<LlmProfile>();

        /// <summary>当前生效的大模型配置（LlmProfiles 中的 Id）。为空时取第一套可用的。</summary>
        public string AiActiveLlm { get; set; } = "";

        /// <summary>
        /// MCP 调用日志的保留天数。工具调用记录写在程序目录的 McpLogs 下、按天一个文件，
        /// 超过这个天数的日志文件会被自动删除。
        /// </summary>
        public int McpLogDays { get; set; } = 10;

        public static string GetConfigPath()
        {
            return AppDomain.CurrentDomain.BaseDirectory + "/" + CardInfoFileName;
        }

        /// <summary>
        /// 读取配置，文件缺失或损坏时返回默认值，避免主程序空引用崩溃
        /// </summary>
        public static ConfigInfo ReadConfig()
        {
            string path = GetConfigPath();
            if (System.IO.File.Exists(path) == false)
            {
                return new ConfigInfo();
            }
            try
            {
                string strTmp = System.IO.File.ReadAllText(path);
                ConfigInfo configData = JsonSerializer.Deserialize<ConfigInfo>(strTmp);
                return configData ?? new ConfigInfo();
            }
            catch
            {
                return new ConfigInfo();
            }
        }

        public static void WriteConfigData(ConfigInfo configData)
        {
            try
            {
                string path = GetConfigPath();
                if (System.IO.File.Exists(path) == true)
                {
                    System.IO.File.Delete(path);
                }
                string json = JsonSerializer.Serialize(configData);
                System.IO.File.WriteAllText(path, json);
            }
            catch { }
        }
    }

    /// <summary>
    /// 一套大模型访问配置。Provider 只决定默认地址与界面提示，调用协议都是同一套
    /// OpenAI 兼容的 POST {BaseUrl}/chat/completions（stream=true + tools）。
    /// </summary>
    public sealed class LlmProfile
    {
        public const int MinTimeout = 5;
        public const int MaxTimeout = 600;
        public const int DefaultTimeout = 60;

        /// <summary>稳定标识，界面用它决定哪一套生效</summary>
        public string Id { get; set; } = "";

        /// <summary>显示名，例如「本地 Ollama」「公司 DeepSeek」</summary>
        public string Name { get; set; } = "";

        /// <summary>openai | deepseek | ollama | azure-openai | custom</summary>
        public string Provider { get; set; } = "openai";

        /// <summary>接口地址，填到 /v1 即可（也可以直接填到 /chat/completions 为止）</summary>
        public string BaseUrl { get; set; } = "";

        /// <summary>接口密钥。Ollama / vLLM 等本地服务通常不需要，可以留空</summary>
        public string ApiKey { get; set; } = "";

        /// <summary>模型名，例如 gpt-4o-mini、deepseek-chat、qwen2.5:7b-instruct</summary>
        public string Model { get; set; } = "";

        /// <summary>访问超时（秒），5-600。每轮请求单独计时，本地慢模型可以放宽</summary>
        public int TimeoutSeconds { get; set; } = DefaultTimeout;

        public double Temperature { get; set; } = 0.7;

        public int MaxTokens { get; set; } = 2048;

        /// <summary>这套模型用的系统提示词，留空则用助手内置的那段</summary>
        public string SystemPrompt { get; set; } = "";

        /// <summary>这条配置是否启用（关掉后不会被选中，也不会被测试）</summary>
        public bool Enabled { get; set; } = true;

        public string Remark { get; set; } = "";

        /// <summary>地址与模型齐全才算可用；本地模型一般没有密钥，所以密钥不是必要条件</summary>
        public bool IsUsable()
        {
            return Enabled
                && !string.IsNullOrWhiteSpace(BaseUrl)
                && !string.IsNullOrWhiteSpace(Model);
        }

        public int SafeTimeout()
        {
            if (TimeoutSeconds < MinTimeout)
            {
                return MinTimeout;
            }
            if (TimeoutSeconds > MaxTimeout)
            {
                return MaxTimeout;
            }
            return TimeoutSeconds;
        }
    }
}
