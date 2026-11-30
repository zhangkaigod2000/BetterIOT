using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Linq;

namespace BetterIOT.Service.Web
{
    /// <summary>
    /// 运行事件环形缓冲：把服务运行过程中发生的事件（驱动退出与重启退避、MQTT 上报与重连、
    /// InfluxDB 写入、配置保存与设备启停）保留最近若干条，供 Web 配置端的「数据与告警」页面读取。
    ///
    /// 事件不入库，只保留在内存中：重启服务后清空，避免在边缘设备上产生额外的磁盘写入。
    /// </summary>
    public sealed class ServiceEventStore
    {
        /// <summary>
        /// 最多保留的事件条数，超出后丢弃最旧的一条
        /// </summary>
        public const int Capacity = 500;

        public class Item
        {
            public DateTime Time { get; set; }
            /// <summary>info / warn / error</summary>
            public string Level { get; set; }
            public string Source { get; set; }
            public string Code { get; set; }
            public string Text { get; set; }
        }

        private readonly LinkedList<Item> items = new LinkedList<Item>();
        private readonly object gate = new object();

        public void Add(string level, string source, string code, string text)
        {
            if (string.IsNullOrEmpty(text))
            {
                return;
            }
            Item item = new Item
            {
                Time = DateTime.Now,
                Level = level ?? "info",
                Source = string.IsNullOrEmpty(source) ? "Service" : source,
                Code = code ?? "",
                Text = text
            };
            lock (gate)
            {
                items.AddFirst(item);
                while (items.Count > Capacity)
                {
                    items.RemoveLast();
                }
            }
        }

        /// <summary>
        /// 按级别过滤并返回最近的 limit 条（时间倒序）
        /// </summary>
        public List<Item> List(string level, int limit)
        {
            lock (gate)
            {
                IEnumerable<Item> query = items;
                if (string.Equals(level, "warn", StringComparison.OrdinalIgnoreCase) == true)
                {
                    query = items.Where(n => n.Level == "warn" || n.Level == "error");
                }
                else if (string.Equals(level, "error", StringComparison.OrdinalIgnoreCase) == true)
                {
                    query = items.Where(n => n.Level == "error");
                }
                return query.Take(limit).ToList();
            }
        }

        public int Count()
        {
            lock (gate)
            {
                return items.Count;
            }
        }
    }

    /// <summary>
    /// 日志 Provider：把已有的 ILogger 输出同步写入事件缓冲，
    /// 这样核心服务（DriveStatusService / MqttService / InfluxService 等）不需要为了 Web 端而改代码。
    /// </summary>
    public sealed class EventLoggerProvider : ILoggerProvider
    {
        private readonly ServiceEventStore store;

        public EventLoggerProvider(ServiceEventStore store)
        {
            this.store = store;
        }

        public ILogger CreateLogger(string categoryName)
        {
            return new EventLogger(store, categoryName);
        }

        public void Dispose() { }

        private sealed class EventLogger : ILogger
        {
            private readonly ServiceEventStore store;
            private readonly string category;
            /// <summary>
            /// 取日志分类的最后一段作为来源名，例如 BetterIOT.Service.Core.MqttService -> MqttService
            /// </summary>
            private readonly string source;

            public EventLogger(ServiceEventStore store, string category)
            {
                this.store = store;
                this.category = category;
                int idx = category == null ? -1 : category.LastIndexOf('.');
                this.source = idx >= 0 && idx < category.Length - 1 ? category.Substring(idx + 1) : (category ?? "Service");
            }

            public IDisposable BeginScope<TState>(TState state)
            {
                return null;
            }

            public bool IsEnabled(LogLevel logLevel)
            {
                //框架自身的 Information 日志（监听地址、关闭过程等）不进事件列表
                if (logLevel == LogLevel.None)
                {
                    return false;
                }
                if (logLevel == LogLevel.Information && category != null && category.StartsWith("Microsoft.", StringComparison.Ordinal))
                {
                    return false;
                }
                return true;
            }

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception exception, Func<TState, Exception, string> formatter)
            {
                if (IsEnabled(logLevel) == false)
                {
                    return;
                }
                string level = logLevel >= LogLevel.Error ? "error" : (logLevel == LogLevel.Warning ? "warn" : "info");
                string text = formatter == null ? (state == null ? "" : state.ToString()) : formatter(state, exception);
                if (exception != null && string.IsNullOrEmpty(text) == true)
                {
                    text = exception.Message;
                }
                store.Add(level, source, "", text);
            }
        }
    }
}
