using BetterIOT.Common;
using BetterIOT.Common.Bus;
using BetterIOT.Service.LocalDB;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Service.Core
{
    public class IOTDataService : BackgroundService
    {
        private readonly BusClient bus;
        private readonly ILogger<IOTDataService> logger;
        private readonly IotDb db;

        /// <summary>
        /// 本地缓存的最大条数。长期断网时未上报的数据不能无限增长，超出后丢弃最旧的。
        /// </summary>
        const int MaxCacheRows = 200000;

        private readonly Timer timer;

        public IOTDataService(ILogger<IOTDataService> logger, IotDb db)
        {
            this.logger = logger;
            this.db = db;
            bus = new BusClient();
            this.bus.Subscribe(BusOption.DATA_OUTPUT);
            this.bus.OnReceived += Bus_OnReceived;
            //每10分钟执行一次数据清理
            this.timer = new Timer(p => this.ClearData(), null, 1000 * 30, 1000 * 10 * 60);
        }

        private void ClearData()
        {
            lock (IotDb.SyncRoot)
            {
                try
                {
                    if (db.CountAll() == 0)
                    {
                        return;
                    }

                    int deleted = db.DeleteSended();
                    if (deleted > 0)
                    {
                        logger.LogInformation($"已清理 {deleted} 条已上报的缓存数据");
                    }

                    long total = db.CountAll();
                    if (total > MaxCacheRows)
                    {
                        int dropped = db.DeleteOldestUnsent((int)(total - MaxCacheRows));
                        logger.LogWarning($"缓存超过 {MaxCacheRows} 条，已丢弃最旧的 {dropped} 条未上报数据");
                    }
                }
                catch (Exception ex)
                {
                    logger.LogError(ex.ToString());
                }
            }
        }

        private void Bus_OnReceived(object sender, BusEventArgs e)
        {
            //这里的异常不能冒泡到总线接收线程，否则一条格式错误的消息会让后续数据全部不再入库
            try
            {
                var data = System.Text.Json.JsonSerializer.Deserialize<IEnumerable<IOTData>>(e.Message);
                if (data == null)
                {
                    return;
                }
                lock (IotDb.SyncRoot)
                {
                    db.Insert(data);
                }
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "总线数据解析失败，已忽略该条消息");
            }
        }

        protected override Task ExecuteAsync(CancellationToken stoppingToken)
        {
            this.logger.LogInformation("DataService started");

            return Task.CompletedTask;
        }

        public override void Dispose()
        {
            base.Dispose();
            this.timer?.Dispose();
            this.bus?.Dispose();
        }
    }
}
