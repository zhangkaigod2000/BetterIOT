using MQTTnet;
using MQTTnet.Client;
using MQTTnet.Formatter;
using MQTTnet.Protocol;
using System;
using System.Text;
using System.Threading.Tasks;

namespace BetterIOT.Service.Base
{
    public class MQTTTranData
    {
        IMqttClient mtqqClient;
        MqttClientOptions _options;

        string MyClientID;

        public DateTime SendTime = DateTime.Now;

        volatile bool IsRun = true;
        string[] Topic;

        //获取到数据
        public delegate void OnGetDataHandler(object sender, string ClientId, string topic, string e);
        public event OnGetDataHandler OnGetData;

        public MQTTTranData(string ClientId, string MQTTerver, int MQTTPort, string MQTTUsr, string MQTTPsw)
        {
            MyClientID = ClientId;

            MqttClientOptionsBuilder builder = new MqttClientOptionsBuilder()
                .WithClientId(ClientId)
                .WithTcpServer(MQTTerver, MQTTPort)
                .WithProtocolVersion(MqttProtocolVersion.V311)
                .WithCleanSession()
                .WithKeepAlivePeriod(TimeSpan.FromSeconds(100));

            //未配置账号时走匿名连接，避免把空用户名提交给 broker
            if (string.IsNullOrEmpty(MQTTUsr) == false)
            {
                builder = builder.WithCredentials(MQTTUsr, MQTTPsw ?? "");
            }

            _options = builder.Build();

            mtqqClient = new MqttFactory().CreateMqttClient();

            mtqqClient.ApplicationMessageReceivedAsync += e =>
            {
                try
                {
                    OnGetData?.Invoke(this, e.ClientId, e.ApplicationMessage.Topic,
                        Encoding.UTF8.GetString(e.ApplicationMessage.PayloadSegment));
                }
                catch
                {
                }
                return Task.CompletedTask;
            };

            mtqqClient.ConnectedAsync += async e =>
            {
                if (Topic == null)
                {
                    return;
                }
                foreach (string t in Topic)
                {
                    if (string.IsNullOrWhiteSpace(t) == false)
                    {
                        await SafeSubscribeAsync(t);
                    }
                }
            };

            mtqqClient.DisconnectedAsync += async e =>
            {
                if (IsRun == false)
                {
                    return;
                }
                await Task.Delay(TimeSpan.FromSeconds(5));
                try
                {
                    await ConnectAsync();
                }
                catch
                {
                }
            };
        }

        private async Task SafeSubscribeAsync(string topic)
        {
            try
            {
                await mtqqClient.SubscribeAsync(topic, MqttQualityOfServiceLevel.ExactlyOnce);
            }
            catch
            {
            }
        }

        /// <summary>
        /// 连接（不阻塞调用方，异常在内部处理，避免未观察的任务异常）
        /// </summary>
        public void Connect()
        {
            _ = ConnectSafeAsync();
        }

        private async Task ConnectSafeAsync()
        {
            try
            {
                await ConnectAsync();
            }
            catch
            {
            }
        }

        public async Task ConnectAsync()
        {
            if (mtqqClient.IsConnected == false)
            {
                await mtqqClient.ConnectAsync(_options);
            }
        }

        public async Task DisconnectAsync()
        {
            IsRun = false;
            if (mtqqClient.IsConnected == true)
            {
                try
                {
                    await mtqqClient.DisconnectAsync();
                }
                catch
                {
                }
            }
        }

        /// <summary>
        /// 断开连接（兼容原有同步调用方式，异常已内部处理）
        /// </summary>
        public void Disconnect()
        {
            try
            {
                DisconnectAsync().GetAwaiter().GetResult();
            }
            catch
            {
            }
        }

        public void SubTopic(string[] topic)
        {
            Topic = topic;
        }

        public void heartBeat()
        {
            if (mtqqClient.IsConnected == false)
            {
                Connect();
            }
        }

        /// <summary>
        /// 发送信息（可等待，失败时尝试重连）
        /// </summary>
        public async Task SendMessageAsync(string Message, string SendTopic)
        {
            try
            {
                var message = new MqttApplicationMessageBuilder()
                    .WithTopic(SendTopic)
                    .WithPayload(Encoding.UTF8.GetBytes(Message))
                    .WithQualityOfServiceLevel(MqttQualityOfServiceLevel.ExactlyOnce)
                    .Build();
                MqttClientPublishResult r = await mtqqClient.PublishAsync(message);
                if (r.IsSuccess == false)
                {
                    Connect();
                    return;
                }
                SendTime = DateTime.Now;
            }
            catch
            {
                Connect();
            }
        }

        /// <summary>
        /// 发送信息（兼容原有同步调用方式，不阻塞调用方）
        /// </summary>
        public void SendMessage(string Message, string SendTopic)
        {
            _ = SendMessageAsync(Message, SendTopic);
        }

        /// <summary>
        /// 发送信息，返回是否投递成功
        /// </summary>
        public bool SendMessageTB(string Message, string SendTopic)
        {
            try
            {
                var message = new MqttApplicationMessageBuilder()
                    .WithTopic(SendTopic)
                    .WithPayload(Encoding.UTF8.GetBytes(Message))
                    .WithQualityOfServiceLevel(MqttQualityOfServiceLevel.ExactlyOnce)
                    .Build();
                //QoS2 必须等待 PUBREC/PUBCOMP 完成，否则无法判断发送是否成功
                MqttClientPublishResult r = mtqqClient.PublishAsync(message).GetAwaiter().GetResult();
                if (r.IsSuccess == false)
                {
                    return false;
                }
                SendTime = DateTime.Now;
                return true;
            }
            catch
            {
                return false;
            }
        }

    }
}
