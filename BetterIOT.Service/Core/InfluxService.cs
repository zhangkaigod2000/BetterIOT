using BetterIOT.Common;
using BetterIOT.Service.Base;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;

namespace BetterIOT.Service.Core
{
    /// <summary>
    /// 服务端落库组件：订阅 MQTT 上的采集数据，写入 InfluxDB 时序库。
    /// 对应 README 中"服务端的 mqtt 服务器监听全部数据，写入 influxdb"这一段业务流程。
    /// </summary>
    public class InfluxService : BackgroundService
    {
        private readonly ILogger<InfluxService> logger;
        private readonly MQTTTranData mqtt;
        private readonly HttpClient http;
        private bool isEnabled = false;

        /// <summary>
        /// 写入队列。MQTT 回调线程只负责入队，落库在独立线程执行，
        /// 否则 InfluxDB 变慢或不可用时会把 MQTT 的消息处理一起阻塞住。
        /// </summary>
        private readonly Channel<string> writeQueue = Channel.CreateBounded<string>(new BoundedChannelOptions(200)
        {
            FullMode = BoundedChannelFullMode.Wait,
            SingleReader = true,
            SingleWriter = false
        });

        public InfluxService(ILogger<InfluxService> logger)
        {
            this.logger = logger;
            this.http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };

            if (Program.configInfo.InfluxEnable == false)
            {
                this.logger.LogWarning("InfluxDB 落库未启用（Config.json 中 InfluxEnable=false）");
                return;
            }

            this.http.BaseAddress = new Uri(Program.configInfo.InfluxUrl);
            this.http.DefaultRequestHeaders.TryAddWithoutValidation("Authorization",
                "Token " + Program.configInfo.InfluxToken);

            this.mqtt = new MQTTTranData(
                Program.configInfo.ClientId + "_influx",
                Program.configInfo.MQTTerver,
                Program.configInfo.MQTTPort,
                Program.configInfo.MQTTUsr,
                Program.configInfo.MQTTPsw);
            this.mqtt.OnGetData += Mqtt_OnGetData;
            this.mqtt.SubTopic(new string[] { Program.configInfo.Topic_IOTDATA });
            this.mqtt.Connect();

            isEnabled = true;
        }

        private void Mqtt_OnGetData(object sender, string clientId, string topic, string payload)
        {
            if (topic != Program.configInfo.Topic_IOTDATA)
            {
                return;
            }
            try
            {
                var data = JsonSerializer.Deserialize<IEnumerable<IOTData>>(payload);
                if (data == null)
                {
                    return;
                }
                string lines = BuildLineProtocol(data);
                if (lines.Length == 0)
                {
                    return;
                }
                if (writeQueue.Writer.TryWrite(lines) == false)
                {
                    //队列已满说明 InfluxDB 写入速度跟不上采集速度，丢弃并记录，不能阻塞 MQTT 回调
                    this.logger.LogWarning("InfluxDB 写入队列已满，本批数据点已丢弃");
                }
            }
            catch (Exception ex)
            {
                logger.LogError("Influx 处理消息失败: " + ex.Message);
            }
        }

        /// <summary>
        /// 把 IOTData 转换成 InfluxDB 行协议。
        /// 数值可解析时写 value(float64)，否则写 value_s(string)，保证两种数据都能入库。
        /// </summary>
        static string BuildLineProtocol(IEnumerable<IOTData> data)
        {
            StringBuilder sb = new StringBuilder();
            int count = 0;
            foreach (IOTData d in data)
            {
                string tags = "driveCode=" + EscapeTag(d.DriveCode)
                    + ",driveType=" + EscapeTag(d.DriveType)
                    + ",dataCode=" + EscapeTag(d.DataCode)
                    + ",name=" + EscapeTag(d.DataName);

                string value;
                if (double.TryParse(d.DataValue, NumberStyles.Float, CultureInfo.InvariantCulture, out double dv)
                    && !double.IsNaN(dv) && !double.IsInfinity(dv))
                {
                    value = "value=" + dv.ToString("R", CultureInfo.InvariantCulture);
                }
                else
                {
                    value = "value_s=\"" + EscapeStringField(d.DataValue) + "\"";
                }

                string unit = string.IsNullOrEmpty(d.Unit) ? "" : ",unit=" + EscapeTag(d.Unit);
                long ts = ToUnixNanosecond(d.GTime);

                sb.Append("iotdata,").Append(tags).Append(unit).Append(' ').Append(value)
                  .Append(' ').Append(ts).Append('\n');
                count++;
            }
            return sb.ToString();
        }

        static long ToUnixNanosecond(DateTime local)
        {
            DateTime utc = local.Kind == DateTimeKind.Utc ? local : local.ToUniversalTime();
            return (utc.Ticks - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).Ticks) * 100;
        }

        static string EscapeTag(string s)
        {
            if (string.IsNullOrEmpty(s))
            {
                return "unknown";
            }
            return s.Replace(",", "\\,").Replace(" ", "\\ ");
        }

        static string EscapeStringField(string s)
        {
            if (s == null)
            {
                return "";
            }
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        /// <summary>
        /// 落库线程：串行写入，避免并发写同一批次时相互阻塞
        /// </summary>
        private async Task WriteLoop(CancellationToken stoppingToken)
        {
            try
            {
                await foreach (string lines in writeQueue.Reader.ReadAllAsync(stoppingToken))
                {
                    try
                    {
                        await WriteAsync(lines, stoppingToken);
                    }
                    catch (Exception ex)
                    {
                        logger.LogError("InfluxDB 写入异常: " + ex.Message);
                    }
                }
            }
            catch (OperationCanceledException)
            {
                //服务停止
            }
        }

        private async Task WriteAsync(string lines, CancellationToken stoppingToken)
        {
            string url = "/api/v2/write?org=" + Uri.EscapeDataString(Program.configInfo.InfluxOrg)
                + "&bucket=" + Uri.EscapeDataString(Program.configInfo.InfluxBucket)
                + "&precision=ns";

            using (var content = new StringContent(lines, Encoding.UTF8, "text/plain"))
            {
                HttpResponseMessage resp = await http.PostAsync(url, content, stoppingToken);
                if (resp.IsSuccessStatusCode == false)
                {
                    string body = await resp.Content.ReadAsStringAsync();
                    logger.LogError($"InfluxDB 写入失败 {(int)resp.StatusCode}: {body}");
                }
                else
                {
                    logger.LogInformation($"InfluxDB 写入 {lines.Split('\n').Length - 1} 条数据点");
                }
            }
        }

        protected override Task ExecuteAsync(CancellationToken stoppingToken)
        {
            if (isEnabled == false)
            {
                return Task.CompletedTask;
            }

            this.logger.LogInformation("InfluxService started");
            return WriteLoop(stoppingToken);
        }

        public override void Dispose()
        {
            base.Dispose();
            writeQueue.Writer.TryComplete();
            mqtt?.Disconnect();
            http?.Dispose();
        }
    }
}
