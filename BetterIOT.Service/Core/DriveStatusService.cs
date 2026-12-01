using BetterIOT.Common;
using BetterIOT.Common.Base;
using BetterIOT.Common.Bus;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Service.Core
{
    public class DriveStatusService : BackgroundService
    {
        private readonly BusClient bus;
        private readonly ILogger<DriveStatusService> logger;
        IEnumerable<DriveListConfig> driveLists;
        Dictionary<string, Process> DriveProcess = new Dictionary<string, Process>();
        /// <summary>
        /// 异常退出的驱动的重启时间，避免坏驱动每秒重启一次形成重启风暴
        /// </summary>
        private readonly Dictionary<string, DateTime> PendingRestart = new Dictionary<string, DateTime>();
        private readonly Dictionary<string, int> RestartDelay = new Dictionary<string, int>();
        const int MaxRestartDelaySec = 30;
        /// <summary>
        /// 驱动进程字典的并发锁（总线回调、心跳线程、Web 配置端都会访问）
        /// </summary>
        private readonly object processLock = new object();
        /// <summary>
        /// 线程取消
        /// </summary>
        CancellationToken _CancellationToken;
        public DriveStatusService(ILogger<DriveStatusService> logger)
        {
            this.logger = logger;
            bus = new BusClient();
            this.bus.Subscribe(BusOption.CTRL_START);
            this.bus.Subscribe(BusOption.CTRL_STOP);
            this.bus.OnReceived += Bus_OnReceived;
            driveLists = DriveListConfig.ReadConfig();
            if (driveLists == null)
            {
                logger.LogError("DriveList.json 不存在或为空，无法定位任何驱动，设备采集不会启动");
            }
            StartAllDrive();    //服务启动的时候启动全部的设备
        }

        private void Bus_OnReceived(object sender, BusEventArgs e)
        {
            switch (e.Topic)
            {
                case BusOption.CTRL_START:       //启动消息
                    StartDrive(e.Message);
                    break;
                case BusOption.CTRL_STOP:       //关闭消息
                    StopDrive(e.Message);
                    break;
            }
        }
        /// <summary>
        /// 启动全部的驱动
        /// </summary>
        private void StartAllDrive()
        {
            string DriveConfigPath = AppDomain.CurrentDomain.BaseDirectory + "/DriveConfig/";
            if (System.IO.Directory.Exists(DriveConfigPath) == false)
            {
                System.IO.Directory.CreateDirectory(DriveConfigPath);
            }
            string[] AllDriveConfig = System.IO.Directory.GetFiles(DriveConfigPath);      //全部的驱动配置文件
            foreach(string strConfig in AllDriveConfig)
            {
                if (Path.GetExtension(strConfig).ToLower() == ".json")
                {
                    string strTmp = System.IO.Path.GetFileNameWithoutExtension(strConfig);
                    StartDrive(strTmp);
                }
            }
        }

        /**关于设备的驱动配置和驱动程序的存放说明
         * 程序文件夹下的DriveConfig文件夹下面存放全部需要使用的设备采集的驱动的配置文件，文件是json格式的，文件的命名使用设备的序列号来命名，单设备不允许重复，
         * 严格意义上来说，一个项目中都不允许重复，所有的配置文件都必须继承于DriveConfigBase这个基础类。
         * Drive这个目录下面，存放了全部的我们设备驱动程序，按照文件夹名称等分类来进行排布。
         * 程序根目录下放一个json配置文件，用来存放设备驱动的文件夹，主程序等信息
         */
        private void StartDrive(string strStartDrive)
        {
            lock (processLock)
            {
                string strDriveConfigPath = AppDomain.CurrentDomain.BaseDirectory + "/DriveConfig/" + strStartDrive + ".json";
                //直接发送配置编号
                if (System.IO.File.Exists(strDriveConfigPath) == true)
                {
                    try
                    {
                        ConfigBase configBase = ConfigBase.ReadConfig<ConfigBase>(strDriveConfigPath);
                        if (configBase == null)
                        {
                            logger.LogError($"设备 {strStartDrive} 的配置文件无法解析，已跳过");
                            return;
                        }
                        //找到驱动所在的文件夹及文件
                        DriveListConfig config = driveLists == null ? null : driveLists.FirstOrDefault(n => n.DriveType == configBase.DriveType);
                        if (config == null)
                        {
                            logger.LogError($"设备 {strStartDrive} 的 DriveType={configBase.DriveType} 在 DriveList.json 中不存在，已跳过");
                            return;
                        }
                        //启动程序
                        ProcessStartInfo startInfo = new ProcessStartInfo();
                        startInfo.CreateNoWindow = true;
                        startInfo.WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory + "/Drive/" + config.DrivePath;
                        startInfo.FileName = "dotnet";
                        startInfo.Arguments = startInfo.WorkingDirectory + "/" + config.DriveStartFile + " " + strDriveConfigPath;
                        startInfo.UseShellExecute = false;
                        if (DriveProcess.ContainsKey(strStartDrive) == true)
                        {
                            //存在进程的时候
                            DriveProcess[strStartDrive].Kill();
                            DriveProcess.Remove(strStartDrive);
                        }
                        Process process = Process.Start(startInfo);
                        DriveProcess.Add(strStartDrive, process);
                        //主动启动时清除退避计数
                        PendingRestart.Remove(strStartDrive);
                        RestartDelay.Remove(strStartDrive);
                    }
                    catch (Exception ex)
                    {
                        logger.LogError(ex.ToString());
                    }

                }
            }
        }

        private void StopDrive(string strStopDrive)
        {
            lock (processLock)
            {
                //直接发送配置编号
                if (DriveProcess.ContainsKey(strStopDrive) == true)
                {
                    //存在进程的时候
                    DriveProcess[strStopDrive].Kill();
                    DriveProcess.Remove(strStopDrive);
                }
                //主动停止的设备不应留在在线表中，也不应被心跳自动拉起
                lock (Program.DriveOnlineInfo)
                {
                    Program.DriveOnlineInfo.Remove(strStopDrive);
                }
                PendingRestart.Remove(strStopDrive);
                RestartDelay.Remove(strStopDrive);
            }
        }

        /// <summary>
        /// 供 Web 配置端调用：启动（或重启）指定设备的驱动进程
        /// </summary>
        public bool StartDevice(string driveCode)
        {
            string path = AppDomain.CurrentDomain.BaseDirectory + "/DriveConfig/" + driveCode + ".json";
            if (System.IO.File.Exists(path) == false)
            {
                return false;
            }
            StartDrive(driveCode);
            lock (processLock)
            {
                return DriveProcess.ContainsKey(driveCode);
            }
        }

        /// <summary>
        /// 供 Web 配置端调用：停止指定设备的驱动进程
        /// </summary>
        public bool StopDevice(string driveCode)
        {
            bool had;
            lock (processLock)
            {
                had = DriveProcess.ContainsKey(driveCode);
            }
            //即使此刻没有进程，也要把退避重启动队列清掉：
            //否则「进程意外退出 → 心跳排队重拉」会让已经主动停止的设备又自己跑起来。
            StopDrive(driveCode);
            return had;
        }

        /// <summary>
        /// 供 Web 配置端调用：当前已启动的驱动进程编号
        /// </summary>
        public List<string> GetRunningDrives()
        {
            lock (processLock)
            {
                return DriveProcess.Keys.ToList();
            }
        }

        /// <summary>
        /// 处理心跳的事件
        /// </summary>
        /// <param name="e"></param>
        private void GetHeartBeat()
        {
            while (!_CancellationToken.IsCancellationRequested)
            {
                try
                {
                    lock (processLock)
                    {
                        //遍历快照，避免重启驱动时修改字典导致枚举异常
                        foreach (string strkey in DriveProcess.Keys.ToList())
                        {
                            if (DriveProcess[strkey].HasExited == true)
                            {
                                int exitCode = DriveProcess[strkey].ExitCode;
                                //进程不存在了
                                lock (Program.DriveOnlineInfo)
                                {
                                    if (Program.DriveOnlineInfo.ContainsKey(strkey) == true)
                                    {
                                        Program.DriveOnlineInfo.Remove(strkey);
                                    }
                                }
                                //驱动进程意外退出，退避后重新拉起，保证采集业务不中断
                                int delay = NextRestartDelay(strkey);
                                DriveProcess.Remove(strkey);
                                PendingRestart[strkey] = DateTime.Now.AddSeconds(delay);
                                logger.LogWarning($"驱动 {strkey} 进程已退出(退出码 {exitCode})，{delay} 秒后重新启动");
                            }
                            else
                            {
                                //进程正常存活，重置退避
                                RestartDelay.Remove(strkey);
                                //进程还在
                                lock (Program.DriveOnlineInfo)
                                {
                                    if (Program.DriveOnlineInfo.ContainsKey(strkey) == false)
                                    {
                                        //不再列表中
                                        Program.DriveOnlineInfo.Add(strkey, DateTime.Now);
                                    }
                                    else
                                    {
                                        //在列表中
                                        Program.DriveOnlineInfo[strkey] = DateTime.Now;
                                    }
                                }
                            }
                        }

                        //处理到期的重启
                        foreach (string strkey in PendingRestart.Keys.ToList())
                        {
                            if (PendingRestart[strkey] <= DateTime.Now)
                            {
                                PendingRestart.Remove(strkey);
                                StartDrive(strkey);
                            }
                        }
                    }
                }
                catch (Exception ex)
                {
                    logger.LogError(ex.ToString());
                }
                //可取消的等待：服务停止时立即退出，不用空等一个心跳周期
                _CancellationToken.WaitHandle.WaitOne(1000);
            }
        }

        /// <summary>
        /// 计算下一次重启的等待秒数：1、2、4、8、16、30，进程恢复正常运行后重置
        /// </summary>
        private int NextRestartDelay(string driveCode)
        {
            int delay;
            if (RestartDelay.TryGetValue(driveCode, out delay) == false)
            {
                delay = 1;
            }
            else
            {
                delay = Math.Min(delay * 2, MaxRestartDelaySec);
            }
            RestartDelay[driveCode] = delay;
            return delay;
        }

        protected override Task ExecuteAsync(CancellationToken stoppingToken)
        {
            this.logger.LogInformation("DriveStatusService started");

            _CancellationToken = stoppingToken;
            return Task.Factory.StartNew(GetHeartBeat);
        }

        public override void Dispose()
        {
            base.Dispose();
            this.bus?.Dispose();
        }
    }
}
