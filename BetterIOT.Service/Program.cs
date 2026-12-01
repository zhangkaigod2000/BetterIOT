using BetterIOT.Service.Config;
using BetterIOT.Service.Core;
using BetterIOT.Service.Web;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.IO;

namespace BetterIOT.Service
{
    class Program
    {
        /// <summary>
        /// 设备驱动在线情况
        /// </summary>
        public static Dictionary<string, DateTime> DriveOnlineInfo = new Dictionary<string, DateTime>();

        public static ConfigInfo configInfo = ConfigInfo.ReadConfig();

        /// <summary>
        /// 运行事件缓冲（供 Web 配置端的「数据与告警」读取）
        /// </summary>
        public static ServiceEventStore Events = new ServiceEventStore();

        static void Main(string[] args)
        {
            //内容根固定为程序目录，静态前端默认取程序目录下的 wwwroot（deploy.ps1 会把 Front/dist 复制到这里）
            string webRoot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wwwroot");
            WebApplicationOptions options = new WebApplicationOptions
            {
                Args = args,
                ContentRootPath = AppDomain.CurrentDomain.BaseDirectory
            };

            var builder = WebApplication.CreateBuilder(options);

            builder.Logging.ClearProviders();
            builder.Logging.AddConsole();
            //同一批日志同时写入事件缓冲，核心服务不需要为 Web 端额外埋点
            builder.Logging.AddProvider(new EventLoggerProvider(Events));

            builder.Services.AddSingleton(Events);

            //本地缓存库单例：整个进程只打开一次 iot.db
            builder.Services.AddSingleton<BetterIOT.Service.LocalDB.IotDb>();

            //总线服务先启动，驱动进程启动后才能连上内部总线
            builder.Services.AddHostedService<BusService>();

            //驱动状态服务既是后台服务，也作为单例供 Web 配置端直接调用
            builder.Services.AddSingleton<DriveStatusService>();
            builder.Services.AddHostedService(sp => sp.GetRequiredService<DriveStatusService>());

            ///启动UDP网络发现服务
            builder.Services.AddHostedService<Udp_Discovery>();

            ///启动Mqtt服务
            builder.Services.AddHostedService<MqttService>();

            ///启动数据库服务
            builder.Services.AddHostedService<IOTDataService>();

            ///启动InfluxDB落库服务（订阅MQTT后写入时序库）
            builder.Services.AddHostedService<InfluxService>();

            //MCP 服务（Model Context Protocol）：独立端口上的 JSON-RPC 端点，可由 Web 配置端启停
            builder.Services.AddSingleton<BetterIOT.Service.Mcp.McpRuntime>();
            builder.Services.AddHostedService<BetterIOT.Service.Mcp.McpServerHostedService>();

            //Vue 前端（Front/）独立端口开发时直接跨域调用 /api/*
            builder.Services.AddCors(options =>
            {
                options.AddDefaultPolicy(policy => policy
                    .WithOrigins("http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:4173", "http://localhost:4173")
                    .AllowAnyHeader()
                    .AllowAnyMethod());
            });

            //监听地址来自 Config.json 的 WebUrl；外部显式指定 ASPNETCORE_URLS 时以其为准
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ASPNETCORE_URLS")))
            {
                string url = string.IsNullOrWhiteSpace(configInfo.WebUrl) ? "http://127.0.0.1:5080" : configInfo.WebUrl;
                builder.WebHost.UseUrls(url);
            }

            var app = builder.Build();

            app.UseCors();

            //Vue 单页应用：存在构建产物时由 / 提供，前端路由由 vue-router 接管
            bool hasSpa = File.Exists(Path.Combine(webRoot, "index.html"));
            if (hasSpa)
            {
                app.UseDefaultFiles();
                app.UseStaticFiles();
                app.MapFallbackToFile("index.html");
            }

            //Web 配置管理端
            app.MapBetterIotApi();
            app.MapMcpApi(app.Services.GetRequiredService<BetterIOT.Service.Mcp.McpRuntime>());
            app.MapAssistantApi();

            app.Run();
        }
    }
}
