using BetterIOT.Common.Bus;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Common.Base
{
    /// <summary>
    /// 驱动的基础类型
    /// </summary>
    public abstract class IDrive<T> where T : ConfigBase
    {
        BusClient bus;
        private bool ISRun = false;
        /// <summary>
        /// 采集循环的取消源：收到停止命令时取消，等待周期立即结束
        /// </summary>
        private readonly CancellationTokenSource cts = new CancellationTokenSource();
        protected T DriveConfig;

        /// <summary>
        /// 供驱动实现使用的取消令牌（例如把取消传给自己的异步读写调用）
        /// </summary>
        protected CancellationToken DriveToken => cts.Token;

        public void Start(string ConfigFilePath)
        {
            T config;
            try
            {
                string strConfig = System.IO.File.ReadAllText(ConfigFilePath);
                config = JsonSerializer.Deserialize<T>(strConfig);
            }
            catch (Exception ex)
            {
                //配置损坏时给出明确原因并退出，不要让主服务反复重启这个驱动
                Console.WriteLine($"配置文件解析失败 {ConfigFilePath}: {ex.Message}");
                return;
            }
            if (config == null)
            {
                Console.WriteLine($"配置文件为空 {ConfigFilePath}");
                return;
            }
            if (config.CycleTime < 100)
            {
                Console.WriteLine($"[{config.DriveCode}] CycleTime={config.CycleTime} 过小，已按 1000ms 执行");
                config.CycleTime = 1000;
            }
            DriveConfig = config;

            ISRun = true;
            bool connected = false;
            while (ISRun && !cts.IsCancellationRequested)
            {
                //设备离线时不能退出进程：按 CycleTime 重试，设备恢复后自动重新采集
                if (connected == false)
                {
                    try
                    {
                        DeviceConn(config);
                    }
                    catch (Exception ex)
                    {
                        Console.WriteLine($"[{config.DriveCode}] 连接失败: {ex.Message}");
                        if (WaitCycle(config.CycleTime) == false)
                        {
                            break;
                        }
                        continue;
                    }

                    if (bus == null)
                    {
                        bus = new BusClient();
                        this.bus.Subscribe(BusOption.CMD_INPUT);
                        this.bus.OnReceived += Bus_OnReceived;
                    }
                    connected = true;
                }

                try
                {
                    IEnumerable<IOTData> iOTs = GetData();
                    if (iOTs != null)
                    {
                        if (iOTs.Count() > 0)
                        {
                            bus.Publish(BusOption.DATA_OUTPUT, JsonSerializer.Serialize(iOTs));
                        }
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[{config.DriveCode}] 采集异常: {ex.Message}");
                    //采集异常通常意味着链路已断，下一轮重新建立连接
                    connected = false;
                }

                if (WaitCycle(config.CycleTime) == false)
                {
                    break;
                }
            }

            try
            {
                DeviceDiscnn();
            }
            catch
            {
            }
        }

        /// <summary>
        /// 等待一个采集周期。收到停止命令时立即返回 false，不再空等整个周期。
        /// WaitHandle.WaitOne 超时返回 false（正常周期结束），被取消时返回 true（应停止）。
        /// </summary>
        private bool WaitCycle(int milliseconds)
        {
            if (milliseconds < 50)
            {
                milliseconds = 50;
            }
            return !cts.Token.WaitHandle.WaitOne(milliseconds);
        }

        /// <summary>
        /// 主动停止采集循环（Start 会正常返回并断开设备）
        /// </summary>
        public void Stop()
        {
            ISRun = false;
            try
            {
                cts.Cancel();
            }
            catch
            {
            }
        }

        /// <summary>
        /// 开始设备通讯
        /// </summary>
        public abstract void DeviceConn(T config);

        /// <summary>
        /// 采集数据的方法
        /// </summary>
        /// <returns></returns>
        public abstract IEnumerable<IOTData> GetData();
        /// <summary>
        /// 设备断开连接
        /// </summary>
        public abstract void DeviceDiscnn();

        private void Bus_OnReceived(object sender, BusEventArgs e)
        {
            if (e.Topic == BusOption.CMD_INPUT)
            {
                //接收到了控制命令
                DriveControl Ctrl = JsonSerializer.Deserialize<DriveControl>(e.Message);
                if (Ctrl.Cmd == DriveControl.CMD_SHUTDOWN)
                {
                    Stop();
                }
            }
        }
    }
}
