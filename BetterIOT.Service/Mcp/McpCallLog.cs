using BetterIOT.Service.Config;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace BetterIOT.Service.Mcp
{
    /// <summary>
    /// 一条 MCP 调用记录。
    /// </summary>
    public sealed class McpLogEntry
    {
        public string time { get; set; }
        /// <summary>来源：mcp = 通过 JSON-RPC 的 tools/call；web = Web 配置端的 /api/mcp/* 操作</summary>
        public string source { get; set; }
        public string method { get; set; }
        public string tool { get; set; }
        public bool ok { get; set; }
        public long elapsedMs { get; set; }
        public string remote { get; set; }
        public string message { get; set; }
        public string args { get; set; }
    }

    /// <summary>
    /// MCP 调用日志。
    ///
    /// 每一次工具调用（以及 Web 配置端对 MCP 的启停）都在程序目录的 McpLogs 下写一行文本，
    /// 按天一个文件（mcp-call-2026-11-30.log），只保留最近 ConfigInfo.McpLogDays 天：
    /// 边缘设备的磁盘有限，日志既要能回溯「谁在什么时候改了什么」，又不能无限增长。
    ///
    /// 纯文本、一行一条、字段用 " | " 分隔（消息与参数里的竖线会被替换成斜杠），
    /// 既能直接打开看，也能被 /api/mcp/logs 解析成结构化条目给 Web 配置端显示。
    /// </summary>
    public static class McpCallLog
    {
        public const string FilePrefix = "mcp-call-";
        public const string FileSuffix = ".log";
        public const int MinDays = 1;
        public const int MaxDays = 365;

        static readonly object gate = new object();
        static readonly Encoding NoBom = new UTF8Encoding(false);
        static DateTime lastCleanup = DateTime.MinValue;

        public static string Dir()
        {
            return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "McpLogs");
        }

        public static int RetentionDays()
        {
            int days = Program.configInfo == null ? 10 : Program.configInfo.McpLogDays;
            if (days < MinDays)
            {
                days = MinDays;
            }
            if (days > MaxDays)
            {
                days = MaxDays;
            }
            return days;
        }

        static string FileName(DateTime day)
        {
            return FilePrefix + day.ToString("yyyy-MM-dd") + FileSuffix;
        }

        static string Clean(string text)
        {
            if (string.IsNullOrEmpty(text))
            {
                return "-";
            }
            return text.Replace("|", "/").Replace("\r", " ").Replace("\n", " ");
        }

        /// <summary>
        /// 写一条调用记录。日志失败不能影响工具本身的结果，因此这里吞掉所有 IO 异常。
        /// </summary>
        public static void Write(string source, string method, string tool, string args, bool ok, string message, long elapsedMs, string remote)
        {
            string line = string.Join(" | ", new string[]
            {
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff"),
                Clean(source),
                Clean(method),
                Clean(tool),
                ok ? "ok" : "err",
                elapsedMs + "ms",
                Clean(remote),
                Clean(message),
                Clean(args)
            });
            lock (gate)
            {
                try
                {
                    string dir = Dir();
                    Directory.CreateDirectory(dir);
                    File.AppendAllText(Path.Combine(dir, FileName(DateTime.Today)), line + Environment.NewLine, NoBom);
                }
                catch (Exception)
                {
                    //日志写不进去也不影响调用结果
                }
                Cleanup();
            }
        }

        /// <summary>
        /// 删除超出保留天数的日志文件。每次写入都会检查，但最多每分钟真正扫一遍目录。
        /// </summary>
        static void Cleanup()
        {
            if (DateTime.Now - lastCleanup < TimeSpan.FromMinutes(1))
            {
                return;
            }
            lastCleanup = DateTime.Now;
            DeleteExpired(RetentionDays());
        }

        public static int DeleteExpired(int days)
        {
            if (days < MinDays)
            {
                days = MinDays;
            }
            DateTime earliest = DateTime.Today.AddDays(-(days - 1));
            string dir = Dir();
            if (Directory.Exists(dir) == false)
            {
                return 0;
            }
            int deleted = 0;
            foreach (string file in Directory.GetFiles(dir, FilePrefix + "*" + FileSuffix))
            {
                string name = Path.GetFileNameWithoutExtension(file);
                string dateText = name.Substring(FilePrefix.Length);
                DateTime day;
                if (DateTime.TryParseExact(dateText, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, DateTimeStyles.None, out day) == false)
                {
                    continue;
                }
                if (day < earliest)
                {
                    try
                    {
                        File.Delete(file);
                        deleted++;
                    }
                    catch (Exception)
                    {
                        //被占用时跳过，下次再清
                    }
                }
            }
            return deleted;
        }

        public sealed class LogFile
        {
            public string name { get; set; }
            public string day { get; set; }
            public long sizeBytes { get; set; }
            public DateTime lastWrite { get; set; }
        }

        public static List<LogFile> Files()
        {
            List<LogFile> list = new List<LogFile>();
            string dir = Dir();
            if (Directory.Exists(dir) == false)
            {
                return list;
            }
            foreach (string file in Directory.GetFiles(dir, FilePrefix + "*" + FileSuffix))
            {
                FileInfo info = new FileInfo(file);
                list.Add(new LogFile
                {
                    name = info.Name,
                    day = Path.GetFileNameWithoutExtension(file).Substring(FilePrefix.Length),
                    sizeBytes = info.Length,
                    lastWrite = info.LastWriteTime
                });
            }
            return list.OrderByDescending(n => n.day).ToList();
        }

        static McpLogEntry ParseLine(string line)
        {
            string[] parts = line.Split(new[] { " | " }, 9, StringSplitOptions.None);
            if (parts.Length < 7)
            {
                return null;
            }
            long elapsed = 0;
            long.TryParse(parts[5].Replace("ms", ""), out elapsed);
            return new McpLogEntry
            {
                time = parts[0],
                source = parts[1],
                method = parts[2],
                tool = parts[3],
                ok = parts[4] == "ok",
                elapsedMs = elapsed,
                remote = parts[6],
                message = parts.Length > 7 ? parts[7] : "",
                args = parts.Length > 8 ? parts[8] : ""
            };
        }

        /// <summary>
        /// 读取最近的调用记录（从最新的日志文件往回取，够 limit 条就停）。
        /// </summary>
        public static List<McpLogEntry> Read(int limit, string tool, bool onlyErrors)
        {
            if (limit < 1)
            {
                limit = 1;
            }
            if (limit > 2000)
            {
                limit = 2000;
            }
            List<McpLogEntry> outp = new List<McpLogEntry>();
            lock (gate)
            {
                foreach (LogFile file in Files())
                {
                    List<string> lines = new List<string>();
                    try
                    {
                        lines = File.ReadLines(Path.Combine(Dir(), file.name)).Reverse().Take(limit * 2).ToList();
                    }
                    catch (Exception)
                    {
                        continue;
                    }
                    for (int i = lines.Count - 1; i >= 0; i--)
                    {
                        McpLogEntry e = ParseLine(lines[i]);
                        if (e == null)
                        {
                            continue;
                        }
                        if (string.IsNullOrEmpty(tool) == false && string.Equals(e.tool, tool, StringComparison.OrdinalIgnoreCase) == false)
                        {
                            continue;
                        }
                        if (onlyErrors && e.ok)
                        {
                            continue;
                        }
                        outp.Add(e);
                    }
                    if (outp.Count >= limit)
                    {
                        break;
                    }
                }
            }
            return outp.OrderByDescending(n => n.time).Take(limit).ToList();
        }
    }
}
