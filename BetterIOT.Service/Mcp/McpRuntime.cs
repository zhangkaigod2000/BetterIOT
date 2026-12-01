using System;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Service.Mcp
{
    /// <summary>
    /// MCP 工具运行所需的依赖：与 Web 配置端共用同一批单例，保证工具看到的就是软件当前的状态。
    /// </summary>
    public sealed class McpContext
    {
        public BetterIOT.Service.Core.DriveStatusService Status { get; set; }
        public BetterIOT.Service.LocalDB.IotDb Db { get; set; }
        public McpRuntime Runtime { get; set; }
        /// <summary>
        /// 请求语言（"zh" 或 "en"），由调用方从 HTTP 请求的 Accept-Language / ?lang= 解析（见 McpCatalog.RequestLang）。
        /// 默认 "zh"：没有设置语言的旧调用点仍然输出中文。
        /// </summary>
        public string lang { get; set; } = "zh";
    }
    /// <summary>
    /// MCP 运行状态（Web 配置端的「MCP 配置」面板与 mcp.status 工具读取的都是这一份）
    /// </summary>
    public sealed class McpStatusView
    {
        /// <summary>Config.json 中期望的开关状态</summary>
        public bool enabled { get; set; }
        /// <summary>独立宿主是否真的在监听</summary>
        public bool running { get; set; }
        public int port { get; set; }
        public string path { get; set; }
        public string url { get; set; }
        public int tools { get; set; }
        public bool tokenRequired { get; set; }
        public DateTime? startedAt { get; set; }
        public string error { get; set; }
        public DateTime updatedAt { get; set; } = DateTime.Now;
    }

    /// <summary>
    /// MCP 运行时：配置与独立宿主之间的桥梁。
    ///
    /// MCP 监听在独立端口上，启停它不能重启主服务（否则所有采集驱动都会中断），
    /// 因此这里只传递一个「请重新加载」信号，由 McpServerHostedService 在自己的循环里
    /// 停掉旧宿主、按最新配置建新宿主。信号量容量为 1：连续多次保存配置只会触发一次重载。
    /// </summary>
    public sealed class McpRuntime
    {
        private readonly SemaphoreSlim signal = new SemaphoreSlim(0, 1);
        private readonly object gate = new object();
        private McpStatusView status = new McpStatusView();

        public void RequestReload()
        {
            try
            {
                if (signal.CurrentCount == 0)
                {
                    signal.Release();
                }
            }
            catch (SemaphoreFullException)
            {
                //已经有待处理的重载请求
            }
        }

        public async Task WaitForReloadAsync(TimeSpan timeout, CancellationToken token)
        {
            try
            {
                await signal.WaitAsync(timeout, token);
            }
            catch (OperationCanceledException)
            {
                //服务停止
            }
        }

        public McpStatusView Snapshot()
        {
            lock (gate)
            {
                return new McpStatusView
                {
                    enabled = status.enabled,
                    running = status.running,
                    port = status.port,
                    path = status.path,
                    url = status.url,
                    tools = status.tools,
                    tokenRequired = status.tokenRequired,
                    startedAt = status.startedAt,
                    error = status.error,
                    updatedAt = status.updatedAt
                };
            }
        }

        public void Update(Action<McpStatusView> mutate)
        {
            lock (gate)
            {
                mutate(status);
                status.updatedAt = DateTime.Now;
            }
        }
    }
}
