using NetMQ;
using NetMQ.Sockets;
using System;
using System.Threading.Tasks;

namespace BetterIOT.Common.Bus
{
    public class BusClient : IDisposable
    {
        private readonly PublisherSocket _pusSocket;
        private readonly SubscriberSocket _subSocket;
        private volatile bool _disposed = false;

        public event EventHandler<BusEventArgs> OnReceived;

        public BusClient()
        {
            _pusSocket = new PublisherSocket();            
            _pusSocket.Connect(BusOption.PublisherAddress);

            _subSocket = new SubscriberSocket();
            _subSocket.Connect(BusOption.SubscriberAddress);

            Task.Run(() =>
            {
                while (!_disposed)
                {
                    try
                    {
                        string topicReceived = _subSocket.ReceiveFrameString();
                        string messageReceived = _subSocket.ReceiveFrameString();

                        this.OnReceived?.Invoke(this, new BusEventArgs { Topic = topicReceived, Message = messageReceived });
                    }
                    catch (Exception)
                    {
                        //订阅者处理一条消息失败，不能让接收线程退出，否则这个客户端后续再也收不到数据
                        if (_disposed)
                        {
                            break;
                        }
                    }
                }
            });
        }

        public void Publish(string topic, string message)
        {
            //try
            //{
                _pusSocket.SendMoreFrame(topic).SendFrame(message);
            //}
            //catch { }
        }

        public void Subscribe(string topic)
        {
            _subSocket.Subscribe(topic);
        }

        public void Dispose()
        {
            _disposed = true;
            this._subSocket?.Dispose();
            this._pusSocket?.Dispose();
        }
    }
}
