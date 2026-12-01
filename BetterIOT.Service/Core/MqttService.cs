using BetterIOT.Common;
using BetterIOT.Common.Bus;
using BetterIOT.Service.Base;
using BetterIOT.Service.LocalDB;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace BetterIOT.Service.Core
{
    public class MqttService : BackgroundService
    {
        private readonly ILogger<MqttService> logger;
        private readonly IotDb db;
        MQTTTranData mQTTTran;
        private readonly BusClient bus;

        /// <summary>
        /// 单次上报的最大条数。长期断网后恢复时，一次性把全部缓存发出去会产生超大报文并占用大量内存。
        /// </summary>
        const int MaxBatch = 500;

        /// <summary>
        /// 上报周期
        /// </summary>
        const int SendIntervalMs = 1000;

        /// <summary>
        /// 线程取消
        /// </summary>
        CancellationToken _CancellationToken;

        public MqttService(ILogger<MqttService> logger, IotDb db)
        {
            this.logger = logger;
            this.db = db;
            this.bus = new BusClient();
            this.bus.Subscribe(BusOption.CONFIG_CHANGE);
            this.bus.OnReceived += Bus_OnReceived;

            if (Program.configInfo.MQTTEnable == false)
            {
                this.logger.LogWarning("MQTT 未启用（Config.json 中 MQTTEnable=false），跳过 MQTT 上报");
                return;
            }

            mQTTTran = new MQTTTranData(Program.configInfo.ClientId, Program.configInfo.MQTTerver, Program.configInfo.MQTTPort, Program.configInfo.MQTTUsr, Program.configInfo.MQTTPsw);
            mQTTTran.OnGetData += MQTTTran_OnGetData;
            mQTTTran.SubTopic(new string[] { Program.configInfo.Topic_IOTDATA });
            mQTTTran.Connect();
        }

        private void Bus_OnReceived(object sender, BusEventArgs e)
        {

        }

        private static void MQTTTran_OnGetData(object sender, string ClientId, string topic, string e)
        {

        }

        private void SendData()
        {
            while (!_CancellationToken.IsCancellationRequested)
            {
                //MQTT 关闭时不轮询本地库：客户端没有创建，取到数据也无从投递，
                //否则每轮都会在 mQTTTran 上抛 NullReferenceException。
                if (Program.configInfo.MQTTEnable == false || mQTTTran == null)
                {
                    _CancellationToken.WaitHandle.WaitOne(SendIntervalMs);
                    continue;
                }
                int pending = 0;
                try
                {
                    List<IOTData> rows;
                    lock (IotDb.SyncRoot)
                    {
                        rows = db.TakeUnsent(MaxBatch);
                        pending = (int)db.CountUnsent();
                    }

                    if (rows.Count > 0)
                    {
                        bool sendok = mQTTTran.SendMessageTB(System.Text.Json.JsonSerializer.Serialize(rows), Program.configInfo.Topic_IOTDATA);
                        if (sendok == true)
                        {
                            //发送成功，批量标记已发送
                            lock (IotDb.SyncRoot)
                            {
                                db.MarkSended(rows);
                            }
                            logger.LogInformation($"MQTT 已上报 {rows.Count} 条数据 → {Program.configInfo.Topic_IOTDATA}");
                        }
                        else
                        {
                            //发送失败
                            mQTTTran.Connect();
                        }
                    }
                }
                catch (Exception ex)
                {
                    logger.LogError(ex.ToString());
                }

                //缓存还有剩余时立即继续投递，不用按周期空等
                if (pending > MaxBatch)
                {
                    continue;
                }

                _CancellationToken.WaitHandle.WaitOne(SendIntervalMs);
            }
        }

        protected override Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _CancellationToken = stoppingToken;
            return Task.Run(SendData, stoppingToken);
        }

        public override void Dispose()
        {
            base.Dispose();
            this.bus?.Dispose();
            mQTTTran?.Disconnect();
        }
    }
}
