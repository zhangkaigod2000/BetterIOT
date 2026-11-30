using BetterIOT.Service.Config;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Service.Core
{
    /// <summary>
    /// UDP 网络发现服务：客户端广播 "服务器ip:端口:客户端ip"，本服务把客户端地址回送给它。
    /// 监听端口由 Config.json 配置（UdpEnable / UdpListenPort），端口不可用时只禁用本功能，不影响主程序。
    /// </summary>
    public class Udp_Discovery : BackgroundService
    {
        private readonly ILogger<Udp_Discovery> logger;
        UdpClient udpClient;
        IPEndPoint replyEndPoint;
        int listenPort;

        /// <summary>
        /// 端口绑定成功才进入收发循环
        /// </summary>
        bool isEnabled = false;

        public Udp_Discovery(ILogger<Udp_Discovery> logger)
        {
            this.logger = logger;

            ConfigInfo config = Program.configInfo;
            listenPort = config.UdpListenPort;

            if (config.UdpEnable == false || listenPort <= 0 || listenPort > 65535)
            {
                this.logger.LogInformation("UDP 网络发现未启用（UdpEnable=false 或 UdpListenPort 无效）");
                return;
            }

            try
            {
                udpClient = new UdpClient(listenPort);
                //ReceiveAsync 会填充真实的来源地址，这里只是占位初值
                replyEndPoint = new IPEndPoint(IPAddress.Any, 0);
                isEnabled = true;
            }
            catch (Exception ex)
            {
                //端口被占用或权限不足：记录后禁用该功能，不能让宿主整体崩溃
                this.logger.LogError(ex, "UDP 网络发现绑定端口 {Port} 失败，该功能已禁用", listenPort);
                try
                {
                    udpClient?.Close();
                }
                catch
                {
                }
                udpClient = null;
            }
        }

        /// <summary>
        /// 心跳连接执行
        /// </summary>
        private async Task HeartBeat(CancellationToken stoppingToken)
        {
            //取消时关闭 socket，使阻塞中的 ReceiveAsync 立即结束
            using (stoppingToken.Register(CloseSocket))
            {
                while (!stoppingToken.IsCancellationRequested)
                {
                    try
                    {
                        UdpReceiveResult result = await udpClient.ReceiveAsync();
                        //数据包要求 192.168.0.100:90:192.168.0.30这样的写法
                        //服务器ip:端口:客户端ip
                        string strTmp = Encoding.UTF8.GetString(result.Buffer);

                        string[] str1 = strTmp.Split(':');
                        if (str1.Length < 3)
                        {
                            continue;
                        }

                        //返回数据包
                        IPEndPoint TmpEP = new IPEndPoint(IPAddress.Parse(str1[0]), Convert.ToInt32(str1[1]));
                        byte[] btip;
                        btip = Encoding.UTF8.GetBytes(str1[2]);
                        await udpClient.SendAsync(btip, btip.Length, TmpEP);
                    }
                    catch (ObjectDisposedException)
                    {
                        //socket 已关闭（服务停止）
                        break;
                    }
                    catch (SocketException ex)
                    {
                        this.logger.LogWarning(ex, "UDP 收发异常");
                    }
                    catch (Exception ex)
                    {
                        this.logger.LogWarning(ex, "UDP 数据包处理失败");
                    }
                }
            }
        }

        private void CloseSocket()
        {
            try
            {
                udpClient?.Close();
            }
            catch
            {
            }
        }

        public override void Dispose()
        {
            CloseSocket();
        }

        protected override Task ExecuteAsync(CancellationToken stoppingToken)
        {
            if (isEnabled == false)
            {
                return Task.CompletedTask;
            }

            this.logger.LogInformation("Discovery started on port {Port}", listenPort);
            return HeartBeat(stoppingToken);
        }
    }
}
