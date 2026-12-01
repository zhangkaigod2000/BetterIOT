using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace BetterIOT.Service.Mcp
{
    /// <summary>
    /// 意图路由规则：一条自然语言问题 -> 应该调用哪个 MCP 工具。
    /// 匹配方式是「关键词集合」而不是精确短语：All 里的每一组都要命中（组内是或），
    /// None 里任意一个词出现就整条规则作废，Dev/NoDev 用设备编号做门控。
    /// 这样语料里的同义说法（哪些/哪几个、改成/调整为…）不会把规则打散。
    /// </summary>
    sealed class RouteRule
    {
        public string Tool;
        public int Weight;
        public string[][] All;
        public string[] None;
        public string Reason;
        /// <summary>要求问题里出现具体设备编号</summary>
        public bool Dev;
        /// <summary>要求问题里不出现已知设备编号（跨设备检索类问题）</summary>
        public bool NoDev;
    }

    /// <summary>
    /// 确定性意图路由（assistant.route 的实现，也是 60000 条语料的评测基准）。
    ///
    /// 这里不调用大模型：工具选择必须可逐条复现、可回归。真正的自然语言理解由客户端（LLM）完成，
    /// 本服务负责把已经表达清楚的意图对齐到工具与参数。
    /// </summary>
    public static class McpRouter
    {
        /* ---------------------------------------------------------------- 归一化 */

        /// <summary>语料里的同义写法统一还原成一种写法，规则只需针对规范写法编写</summary>
        static readonly string[][] Canon = new string[][]
        {
            new[] { "哪几台", "哪些" }, new[] { "哪几个", "哪些" },
            new[] { "几条", "多少条" }, new[] { "几台", "多少台" }, new[] { "几个", "多少个" }, new[] { "几种", "多少种" },
            new[] { "几行", "多少行" }, new[] { "几笔", "多少笔" }, new[] { "几天", "多少天" }, new[] { "几", "多少" },
            new[] { "该用哪个", "用哪个" },
            new[] { "是否有", "有没有" },
            new[] { "调整为", "改成" }, new[] { "修改为", "改成" }, new[] { "设置为", "改成" }, new[] { "设置成", "改成" },
            new[] { "换成", "改成" }, new[] { "变成", "改成" }, new[] { "改为", "改成" }, new[] { "调成", "改成" },
            new[] { "改回", "改成" }, new[] { "调回", "改成" }, new[] { "恢复成", "改成" },
            new[] { "查一下", "看一下" },
            new[] { "目前", "现在" }, new[] { "当前", "现在" },
            new[] { "给我", "帮我" },
            new[] { "列出", "列一下" },
            new[] { "是啥", "是什么" },
            new[] { "配置了", "配了" },
            new[] { "停掉", "停止" }, new[] { "停用", "停止" },
            new[] { "关掉", "关闭" },
            new[] { "开启", "打开" }, new[] { "启用", "打开" },
            new[] { "新增", "添加" }, new[] { "增加", "添加" }, new[] { "新建", "添加" }, new[] { "加一个", "添加一个" },
            new[] { "删掉", "删除" }, new[] { "移除", "删除" },
            new[] { "重新拉起", "重启" }, new[] { "重启一下", "重启" },
            new[] { "清理", "清除" }, new[] { "清掉", "清除" }, new[] { "清空", "清除" },
            new[] { "将", "把" }
        };

        /// <summary>口语后缀不参与语义，也不该混进抽取出来的参数值里</summary>
        static readonly string[] Tail = new string[]
        {
            "能说明一下", "麻烦解答一下", "麻烦看一下", "这个怎么看", "解答一下", "说明一下", "看一下",
            "麻烦", "谢谢", "呢", "吗", "。", "，", ".", ","
        };

        static readonly Regex QuoteRe = new Regex("[「」『』“”‘’\"'（）()【】\\[\\]?？!！]", RegexOptions.Compiled);
        static readonly Regex SpaceRunRe = new Regex("[ \t\u3000]+", RegexOptions.Compiled);
        static readonly Regex SpaceAllRe = new Regex("\\s+", RegexOptions.Compiled);

        /// <summary>规范化后的文本（保留必要的空格，供参数抽取使用）</summary>
        public static string Normalize(string text)
        {
            string t = QuoteRe.Replace(text ?? "", "");
            t = SpaceRunRe.Replace(t, " ").Trim();
            foreach (string[] pair in Canon)
            {
                if (t.IndexOf(pair[0], StringComparison.Ordinal) >= 0)
                {
                    t = t.Replace(pair[0], pair[1]);
                }
            }
            for (bool changed = true; changed;)
            {
                changed = false;
                foreach (string s in Tail)
                {
                    if (t.EndsWith(s, StringComparison.Ordinal))
                    {
                        t = t.Substring(0, t.Length - s.Length);
                        changed = true;
                    }
                }
            }
            return t.Trim();
        }

        /* ---------------------------------------------------------------- 实体 */

        /// <summary>设备编号：必须含数字，避免把 MQTT / MCP / UDP 这类协议名当成设备</summary>
        static readonly Regex CodeRe = new Regex("[A-Za-z][A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*", RegexOptions.Compiled);

        /// <summary>点位地址：TEMP01 / DB1.0 / 40001 / ENERGY_TOTAL</summary>
        static readonly Regex AddressRe = new Regex("[A-Za-z][A-Za-z0-9_.]*[0-9][A-Za-z0-9_.]*|[A-Z][A-Z_]{3,}[A-Z0-9_]*|[0-9]{4,5}", RegexOptions.Compiled);

        static readonly Regex NotAddressRe = new Regex("^(mqtt|influxdb|drivetype|api|http|https|com[0-9]+)$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        static List<string> cachedCodes = null;
        static DateTime cachedCodesAt = DateTime.MinValue;

        /// <summary>
        /// 当前网关里真实存在的设备编号。批量评测会一次路由几千条问题，这里做 2 秒缓存。
        /// 语料里的临时设备编号（尚未创建）由 CodeRe 兜底。
        /// </summary>
        static List<string> KnownCodes()
        {
            if (cachedCodes != null && (DateTime.Now - cachedCodesAt) < TimeSpan.FromSeconds(2))
            {
                return cachedCodes;
            }
            List<string> list = new List<string>();
            string dir = AppDomain.CurrentDomain.BaseDirectory + "/DriveConfig/";
            if (Directory.Exists(dir))
            {
                foreach (string f in Directory.GetFiles(dir, "*.json"))
                {
                    list.Add(Path.GetFileNameWithoutExtension(f));
                }
            }
            cachedCodes = list;
            cachedCodesAt = DateTime.Now;
            return list;
        }

        static bool HasKnown(string n)
        {
            foreach (string code in KnownCodes())
            {
                if (n.IndexOf(code, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }
            return false;
        }

        static string FindCode(string n)
        {
            foreach (string code in KnownCodes())
            {
                if (n.IndexOf(code, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return code;
                }
            }
            //「编号 XXX」是显式声明，优先于泛匹配（否则「西门子 S7 的设备，编号 TMPDEV02」会把 S7 当成设备）
            Match explicitCode = Regex.Match(n, "编号\\s*([A-Za-z][A-Za-z0-9_-]*)");
            if (explicitCode.Success)
            {
                return explicitCode.Groups[1].Value;
            }
            Match m = CodeRe.Match(n);
            return m.Success ? m.Value : null;
        }

        static string FindAddress(string n, string code)
        {
            foreach (Match m in AddressRe.Matches(n))
            {
                string v = m.Value;
                if (code != null && string.Equals(v, code, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                if (NotAddressRe.IsMatch(v))
                {
                    continue;
                }
                return v;
            }
            return null;
        }

        /// <summary>按顺序试多个写法，返回第一个命中的捕获组 1</summary>
        static string FirstMatch(string n, string pattern)
        {
            Match m = Regex.Match(n, pattern);
            return m.Success ? m.Groups[1].Value : null;
        }

        static readonly Dictionary<char, int> CnDigits = new Dictionary<char, int>
        {
            { '零', 0 }, { '一', 1 }, { '二', 2 }, { '两', 2 }, { '三', 3 },
            { '四', 4 }, { '五', 5 }, { '六', 6 }, { '七', 7 }, { '八', 8 }, { '九', 9 }
        };

        /// <summary>「最近二十条数据」这类中文数字也要能取到条数</summary>
        static int? CnNum(string s)
        {
            if (Regex.IsMatch(s, "^[0-9]+$"))
            {
                return int.Parse(s, CultureInfo.InvariantCulture);
            }
            int total = 0, cur = 0;
            bool hit = false;
            foreach (char ch in s)
            {
                int d;
                if (CnDigits.TryGetValue(ch, out d))
                {
                    cur = d;
                    hit = true;
                }
                else if (ch == '十')
                {
                    cur = cur == 0 ? 1 : cur;
                    total += cur * 10;
                    cur = 0;
                    hit = true;
                }
                else if (ch == '百')
                {
                    cur = cur == 0 ? 1 : cur;
                    total += cur * 100;
                    cur = 0;
                    hit = true;
                }
                else
                {
                    return null;
                }
            }
            total += cur;
            return hit ? total : (int?)null;
        }

        static int? ReadMs(string n)
        {
            Match m = Regex.Match(n, "([0-9]{1,3}|[一二三四五六七八九十百]+)\\s*(分钟|min)");
            if (m.Success)
            {
                int? v = CnNum(m.Groups[1].Value);
                return v.HasValue ? v.Value * 60000 : (int?)null;
            }
            m = Regex.Match(n, "([0-9]{3,6})\\s*(毫秒|ms)", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
            }
            m = Regex.Match(n, "([0-9]{1,3}|[一二三四五六七八九十百]+)\\s*(秒|s)(?![a-zA-Z])");
            if (m.Success)
            {
                int? v = CnNum(m.Groups[1].Value);
                return v.HasValue ? v.Value * 1000 : (int?)null;
            }
            m = Regex.Match(n, "(?:改成|设为)\\s*([0-9]{3,6})(?![0-9])");
            if (m.Success)
            {
                return int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
            }
            return null;
        }

        static int? ReadLimit(string n)
        {
            Match m = Regex.Match(n, "(?:最近|最后|前|近)\\s*([0-9]{1,4}|[一二三四五六七八九十百]+)\\s*(?:条|个|笔)");
            if (m.Success)
            {
                return CnNum(m.Groups[1].Value);
            }
            m = Regex.Match(n, "([0-9]{1,4}|[一二三四五六七八九十百]+)\\s*(?:条|个|笔)(?:采集的)?(?:数据|记录|事件|异常)");
            if (m.Success)
            {
                return CnNum(m.Groups[1].Value);
            }
            return null;
        }

        /* ---------------------------------------------------------------- 规则 */

        static List<RouteRule> Build()
        {
            List<RouteRule> rules = new List<RouteRule>();
            Action<string, int, string, string[][]> add = (tool, w, reason, all) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all });
            Action<string, int, string, string[][], string[]> addNone = (tool, w, reason, all, none) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all, None = none });
            Action<string, int, string, string[][], string[]> addDev = (tool, w, reason, all, none) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all, None = none, Dev = true });
            Action<string, int, string, string[][], string[]> addNoDev = (tool, w, reason, all, none) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all, None = none, NoDev = true });

            //---------- 工具选择本身（最高权重：这类问题的答案就是「该用哪个工具」）----------
            add("assistant.route", 400, "意图与工具推荐", G(
                Gr("用哪个工具", "用哪个接口", "调用哪个工具", "调用什么接口", "调用哪个接口")));

            //---------- MCP 自身（含 mcp 的问题只会在 mcp.* 与 assistant.route 之间选择）----------
            addNone("mcp.status", 150, "查看 MCP 状态",
                G(Gr("mcp"), Gr("状态", "是多少", "是什么", "在不在", "开着", "需不需要", "多少个工具", "有没有启动", "有没有开", "地址", "端口", "令牌", "工具", "运行", "提供", "怎么用", "支持", "看一下", "日志", "保留")),
                N("改成", "设为", "添加", "删除", "关闭", "停止", "结束", "不要开", "停一下", "关一下", "打开", "跑起来", "恢复"));
            addNone("mcp.start", 140, "启动 MCP 服务",
                G(Gr("mcp"), Gr("启动", "打开", "开起来", "跑起来", "恢复运行", "开一下", "端口改成", "路径改成", "添加一个令牌", "设为", "并启动", "接口打开", "服务启动")),
                N("状态", "是多少", "是什么", "在不在", "开着", "需不需要", "多少个工具", "有没有启动", "有没有开", "地址", "关闭", "停止", "结束", "不要开", "不需要", "停一下", "关一下"));
            addNone("mcp.stop", 140, "停止 MCP 服务",
                G(Gr("mcp"), Gr("关闭", "停止", "结束", "停一下", "关一下", "不要开", "不需要")),
                N("状态", "是多少", "是什么", "在不在", "开着", "需不需要", "多少个工具", "有没有启动", "有没有开", "地址", "端口", "令牌", "工具", "提供", "怎么用", "支持", "启动", "打开", "跑起来", "恢复", "设为", "添加", "改成"));

            //---------- 主配置 / 上报参数（问「现在是怎么配的」归 system.config，动手改归各 set 工具）----------
            addNone("config.update", 130, "改主配置",
                G(Gr("主配置", "配置文件", "config.json", "全局配置", "默认配置"), Gr("改成", "设为", "调整", "改一下", "修改", "需要改")),
                N("是什么", "是多少", "怎么配", "哪些", "有没有", "哪个", "开着", "在不在"));
            addNone("mqtt.set", 120, "MQTT 上报参数",
                G(Gr("mqtt", "broker", "topic", "clientid", "上报"), Gr("改成", "设为", "打开", "停止", "关闭", "添加", "取消", "清除", "调整", "修改", "换")),
                N("主配置", "配置文件", "是什么", "是多少", "哪个", "有没有", "开着", "怎么配", "在不在", "需要", "参数", "缓存", "已上报的数据", "上报成功", "积压", "未上报"));
            addNone("influx.set", 120, "InfluxDB 落库参数",
                G(Gr("influx", "时序库", "落库", "bucket", "org", "桶名", "token"), Gr("改成", "设为", "打开", "停止", "关闭", "添加", "取消", "清除", "调整", "修改", "换", "写入")),
                N("是什么", "是多少", "哪个", "有没有", "开着", "怎么配", "在不在", "主配置", "配置文件", "参数"));
            addNone("udp.set", 120, "UDP 网络发现参数",
                G(Gr("udp", "网络发现", "设备发现", "发现服务"), Gr("改成", "设为", "打开", "停止", "关闭", "添加", "取消", "清除", "调整", "修改", "换", "端口")),
                N("是什么", "是多少", "哪个", "有没有", "开着", "怎么配", "在不在", "主配置", "配置文件", "监听端口", "参数"));
            addNone("web.set", 120, "Web 配置端参数",
                G(Gr("apikey", "访问密钥", "鉴权", "密钥", "配置端", "web"), Gr("改成", "设为", "添加", "取消", "清除", "打开", "关闭", "调整", "修改", "换", "http")),
                N("是什么", "是多少", "哪个", "有没有", "怎么配", "在不在", "监听哪个", "参数"));
            addNone("system.config", 112, "主配置参数",
                G(Gr("mqtt", "broker", "topic", "clientid", "influx", "时序库", "落库", "udp", "网络发现", "设备发现", "发现服务", "web", "配置端", "主配置", "配置文件", "上报", "鉴权", "密钥", "apikey", "监听", "桶", "org", "token"),
                  Gr("是多少", "是什么", "哪个", "哪些", "有没有", "开着", "怎么配", "参数", "地址", "看一下", "在不在", "需要", "配的是")),
                N("改成", "设为", "添加", "删除", "取消", "清除", "停止", "调整", "修改", "换", "重启", "暂停", "中断", "不要了"));

            //---------- 本地缓存----------
            addNone("cache.clear", 130, "清理本地缓存",
                G(Gr("缓存", "已上报", "上报成功", "积压", "本地库", "未上报", "最旧"), Gr("清除", "删除", "丢弃", "删")),
                N("是多少", "是什么", "多少", "条数", "情况", "统计", "严重", "还剩", "有没有", "在不在", "库里", "没有"));
            addNone("cache.stats", 125, "本地缓存积压",
                G(Gr("缓存", "积压", "未上报", "没上报", "待上报", "本地库", "攒了", "堆在本地", "没发出去", "本地", "已上报"),
                  Gr("多少", "条数", "情况", "统计", "严重", "还剩", "有没有", "没有", "库里", "存了", "行", "清除了没有", "怎么样", "总条数")),
                N("最近", "最新", "删除", "丢弃", "改成", "设为", "列一下", "哪些"));

            //---------- 采集数据----------
            addNone("data.summary", 120, "按设备的数据统计",
                G(Gr("数据"), Gr("没有数据", "数据进来", "数据上来", "产生数据", "数据量", "条数", "统计", "哪台", "每台", "各设备", "一直没有", "最大的设备", "哪些设备在产生")),
                N("最近", "最新", "缓存", "积压", "未上报", "没上报", "读数", "数值", "采到的", "数据流"));
            addNone("data.recent", 115, "最近采集的数据",
                G(Gr("数据", "数值", "读数", "温度", "压力", "转速", "流量", "液位", "电量", "电压", "电流", "功率", "采集"),
                  Gr("最近", "最新", "现在", "采到的", "数据流", "没上报出来", "没发出去", "是多少", "列一下", "读数")),
                N("缓存", "积压", "待上报", "数据条数", "数据量", "没有数据", "各设备", "哪台", "统计", "概况", "清单", "列表", "有哪些设备", "点位", "改成", "设为", "添加", "删除", "采集点", "点位数", "多少点位", "多少个点位"));

            //---------- 运行事件与告警----------
            addNone("events.list", 120, "运行事件与告警",
                G(Gr("报错", "异常", "告警", "警告", "故障", "事件", "日志", "退出", "崩溃", "断连", "连接失败", "超时", "失败", "操作记录", "变更记录", "做了什么操作", "掉线的告警", "错误"),
                  Gr("有哪些", "有没有", "记录", "列表", "最近", "为什么", "都做了什么", "里有什么", "有什么")),
                N("驱动有没有掉线", "状态", "改成", "设为", "添加", "删除", "点位", "缓存"));

            //---------- 点位增删改查----------
            addDev("point.add", 130, "新增点位",
                G(Gr("点位", "采集点", "的点"), Gr("添加", "配一个", "配上", "加")),
                N("是什么", "有哪些", "哪些", "有没有", "清单", "列表", "都在采", "删除", "去掉", "不要了", "改成", "设为", "单位是", "检索", "找一下", "搜", "测"));
            addDev("point.remove", 130, "删除点位",
                G(Gr("点位", "采集点", "这个点", "的点"), Gr("删除", "去掉", "不要了")),
                N("删除设备", "的配置", "是什么", "有哪些", "清单", "改成", "设为", "添加"));
            addDev("point.update", 130, "修改点位",
                G(Gr("点位", "采集点"), Gr("改成", "单位改成", "量程", "小数位", "名称")),
                N("添加", "删除", "去掉", "不要了", "有哪些", "哪些", "清单", "列表", "是什么", "都在采", "配了", "采集周期", "有没有"));
            addNoDev("point.search", 124, "跨设备点位检索",
                G(Gr("点位", "的点", "采集点"), Gr("哪个设备", "哪个设备的", "哪些设备", "有没有", "找一下", "检索", "搜", "单位是", "哪些点位", "有关的点", "相关的点", "测流量", "测的", "有关的", "相关的")),
                N("改成", "设为", "添加", "删除", "去掉", "不要了", "清单", "列表", "列一下", "都在采", "多少个", "看看", "是什么"));
            addDev("device.points", 122, "设备点位清单",
                G(Gr("点位", "采集点", "点"), Gr("有哪些", "配了", "列一下", "都在采", "清单", "是什么", "多少个", "看看", "什么", "采集")),
                N("哪个设备", "哪些设备", "有没有", "单位是", "检索", "找一下", "搜", "添加", "删除", "去掉", "不要了", "改成", "设为", "哪个设备的", "配了多少", "这台设备配"));

            //---------- 设备增删改----------
            addNone("device.create", 135, "新增设备",
                G(Gr("设备", "采集设备", "plc", "仪表", "从站"), Gr("一台", "新的", "编号"), Gr("添加", "建", "配", "接入")),
                N("删除", "改成", "设为", "点位", "有哪些", "哪些", "清单", "列表", "停止", "启动", "重启", "什么状态", "用的什么", "配置参数", "是什么", "是多少"));
            addDev("device.cycle.set", 135, "修改采集周期",
                G(Gr("采集周期", "采样间隔", "采集间隔", "采样周期", "轮询周期", "刷新周期", "采集频率", "采样频率", "读取周期", "周期"),
                  Gr("改成", "设为", "调整", "修改", "太频繁")),
                N("是多少", "是什么", "哪个", "哪些", "概况", "支持"));
            addDev("device.update", 132, "修改设备连接参数",
                G(Gr("ip", "端口", "波特率", "串口", "备注", "站号", "机架", "插槽", "校验位", "parity", "连接参数", "设备"),
                  Gr("改成", "设为", "换到", "修改", "调整", "换")),
                N("采集周期", "采样间隔", "轮询周期", "点位", "采集点", "是什么", "是多少", "哪个", "哪些", "mqtt", "udp", "influx", "主配置", "配置文件", "缓存", "数据", "apikey", "密钥", "鉴权", "配置端", "启动", "停止", "重启", "关闭", "打开", "删除", "添加", "一台", "编号", "状态", "上报"));
            addDev("device.delete", 132, "删除设备",
                G(Gr("设备", "的配置", "这台", "不要了"), Gr("删除", "不要了")),
                N("点位", "采集点", "这个点", "有哪些", "哪些", "清单", "列表", "一台", "添加", "改成", "设为", "是什么", "是多少", "多少"));
            addDev("device.delete", 132, "删除设备",
                G(Gr("删除")),
                N("点位", "采集点", "这个点", "设备", "的配置", "有哪些", "哪些", "清单", "列表", "一台", "添加", "改成", "设为", "是什么", "是多少", "多少", "缓存", "数据", "配置"));

            //---------- 设备启停----------
            rules.Add(new RouteRule { Tool = "device.restart", Weight = 135, Reason = "重启设备驱动", All = G(Gr("重启")), Dev = true });
            addDev("device.start", 128, "启动设备驱动",
                G(Gr("启动", "开始采集", "采起来", "恢复", "开起来", "采集")),
                N("停止", "关闭", "暂停", "中断", "别", "不要", "是什么", "是多少", "多少", "状态", "周期", "点位", "采集点", "添加", "删除", "重启", "有没有在跑", "在运行", "清单", "列表", "配置"));
            addDev("device.stop", 128, "停止设备驱动",
                G(Gr("停止", "关闭", "暂停", "中断", "采了", "采集")),
                N("启动", "恢复", "开起来", "采起来", "是什么", "是多少", "多少", "状态", "周期", "点位", "采集点", "添加", "删除", "重启", "清单", "列表", "上报", "缓存", "mqtt", "udp", "influx", "配置"));

            //---------- 设备 / 驱动清单----------
            addNone("device.list", 120, "设备清单",
                G(Gr("设备", "采集设备", "plc", "仪表", "从站"),
                  Gr("有哪些", "哪些", "清单", "列表", "列一下", "都有哪些", "所有设备", "是什么状态", "用的是什么协议", "在配置里", "挂了哪些", "在线的", "停着的", "没在运行", "被停止", "正在采集的设备", "在跑", "配置里有哪些")),
                N("协议库", "驱动清单", "支持哪些", "能接", "能采", "型号", "品牌", "厂家", "点位", "采集点", "改成", "设为", "添加", "删除", "配置参数", "怎么配", "连接参数", "备注", "串口", "波特率", "ip", "数据", "缓存", "心跳", "概况", "总数", "统计", "一共", "总共", "没有数据", "在产生数据", "采集周期", "驱动退", "报错", "异常", "掉线"));
            addDev("device.list", 121, "按设备查状态与协议",
                G(Gr("用的是什么协议", "是什么状态", "现在是什么状态")),
                N("点位", "采集点", "改成", "设为", "添加", "删除", "配置参数", "怎么配", "连接参数", "备注", "串口", "波特率", "ip", "数据", "缓存", "概况", "总数", "统计", "采集周期", "报错", "异常", "掉线", "支持", "驱动清单", "版本"));
            addDev("device.get", 116, "单设备配置",
                G(Gr("配置", "怎么配", "连接参数", "采集周期", "备注", "驱动", "协议", "ip", "端口", "串口", "波特率", "型号", "plc"),
                  Gr("是什么", "怎么配的", "是多少", "哪个", "写的什么", "用的什么", "配的是什么", "走的是", "连的是", "配置")),
                N("点位", "采集点", "有哪些", "哪些", "清单", "列表", "列一下", "改成", "设为", "添加", "删除", "停止", "启动", "重启", "关闭", "打开", "什么状态", "什么协议", "主配置", "配置文件", "上报", "mqtt", "缓存", "数据", "概况", "总数", "统计", "一共", "总共", "支持", "驱动清单", "版本", "有没有在跑", "在运行", "心跳"));
            addNone("drive.list", 115, "驱动与协议库清单",
                G(Gr("驱动", "协议库", "协议", "plc", "drivelist", "品牌", "厂家", "型号", "opc", "s7", "modbus", "西门子", "欧姆龙", "三菱", "基恩士", "dlt", "panasonic", "haas", "keyence", "模拟测试"),
                  Gr("清单", "列表", "有哪些", "支持", "能接", "能采", "有没有", "哪个", "什么型号", "版本", "可以用", "都支持", "里都有什么", "里有什么", "都有什么")),
                N("在运行", "运行的", "掉线", "进程", "总数", "概况", "统计", "一共", "总共", "多少种", "改成", "设为", "添加", "删除", "启动", "停止", "关闭", "打开", "重启", "采集周期", "点位", "设备有哪些", "哪些设备"));

            //---------- 概览与运行状态----------
            addNone("system.info", 110, "项目与设备概览",
                G(Gr("设备", "点位", "采集点", "协议", "驱动", "plc", "项目", "系统", "网关", "配置", "点"),
                  Gr("总数", "多少台", "多少个", "多少种", "多少设备", "多少采集点", "多少点位", "点位数", "设备总数", "概况", "统计", "一共", "总共", "承载", "配了多少", "挂了多少", "有多少", "是什么样子", "清单概况", "多少个点", "接入")),
                N("在运行", "在采集", "心跳", "改成", "设为", "添加", "删除", "停止", "启动", "重启", "关闭", "打开", "有哪些设备", "哪些设备", "清单里有什么", "列表", "列一下", "报错", "异常", "缓存", "积压", "数据", "支持哪些", "能接", "能采"));
            addNone("system.status", 118, "网关运行状态",
                G(Gr("网关", "服务", "系统", "整体", "采集", "驱动", "心跳", "链路", "进程", "设备", "边缘网关"),
                  Gr("运行情况", "运行状态", "状态", "正常", "在跑", "在采集", "在运行", "运行的驱动", "掉线", "心跳", "链路", "进程", "好不好", "通的", "都在不在", "在不在", "怎么样", "如何", "是什么状态", "有没有在跑", "正常工作", "在线情况")),
                N("清单", "列表", "有哪些设备", "哪些设备", "列一下", "配置参数", "怎么配", "改成", "设为", "添加", "删除", "停止", "启动", "重启", "关闭", "打开", "点位", "采集点", "数据", "缓存", "积压", "协议库", "驱动清单", "支持", "能接", "概况", "总数", "统计", "一共", "总共", "报错", "异常", "告警", "故障", "退出", "日志", "事件", "操作记录", "ip", "串口", "波特率", "备注", "型号", "驱动版本", "用的是什么协议"));

            return rules;
        }

        /// <summary>一组里的任意一个词命中即可</summary>
        static string[] Gr(params string[] words) { return words; }

        /// <summary>组与组之间是「与」：每一组都要命中</summary>
        static string[][] G(params string[][] groups) { return groups; }

        static string[] N(params string[] words) { return words; }

        static readonly List<RouteRule> Rules = Build();

        static readonly HashSet<string> McpOnly = new HashSet<string>(StringComparer.Ordinal)
        {
            "mcp.status", "mcp.start", "mcp.stop", "assistant.route"
        };

        /// <summary>口语里的协议名 -> DriveType 标识（device.create 需要的是 DriveType）</summary>
        static readonly string[][] DriveAliases = new string[][]
        {
            new[] { "模拟", "TestSimulator" },
            new[] { "西门子", "Siemens_PLC_S7Net" },
            new[] { "modbus", "ModBusRTU" },
            new[] { "欧姆龙", "Omron_PLC_FinsTcp" },
            new[] { "三菱", "Mitsubishi_PLC_Melsec_Binary" },
            new[] { "dlt645", "DLT645_2007" },
            new[] { "基恩士", "Keyence_PLC_MC_3E_Binary" },
            new[] { "cnc", "Haas_CNC_Serial" }
        };

        public sealed class Candidate
        {
            public string tool { get; set; }
            public string title { get; set; }
            /// <summary>英文标题（与 title 并列新增，不影响既有调用方读取的字段）</summary>
            public string titleEn { get; set; }
            public string kind { get; set; }
            public int score { get; set; }
            public List<string> reasons { get; set; }
            public Dictionary<string, object> arguments { get; set; }
        }

        public static Dictionary<string, object> Route(string question, int topK)
        {
            //中文与英文两条路径互不干扰：含中日韩文字的问题走原有中文规则（一字未改），其余走英文规则。
            if (!HasCJK(question))
            {
                return RouteEn(question, topK);
            }
            DateTime t0 = DateTime.Now;
            string n = Normalize(question);
            string mt = SpaceAllRe.Replace(n, "").ToLowerInvariant();
            string code = FindCode(n);
            string address = FindAddress(n, code);
            bool known = HasKnown(n);
            bool isMcp = mt.IndexOf("mcp", StringComparison.Ordinal) >= 0;

            Dictionary<string, Candidate> byTool = new Dictionary<string, Candidate>();
            foreach (RouteRule rule in Rules)
            {
                if (isMcp && !McpOnly.Contains(rule.Tool))
                {
                    continue;
                }
                if (rule.Dev && code == null)
                {
                    continue;
                }
                if (rule.NoDev && known)
                {
                    continue;
                }
                bool hit = true;
                foreach (string[] group in rule.All)
                {
                    if (!group.Any(k => mt.IndexOf(k, StringComparison.Ordinal) >= 0))
                    {
                        hit = false;
                        break;
                    }
                }
                if (!hit)
                {
                    continue;
                }
                if (rule.None != null && rule.None.Any(k => mt.IndexOf(k, StringComparison.Ordinal) >= 0))
                {
                    continue;
                }
                Candidate c;
                if (byTool.TryGetValue(rule.Tool, out c) == false)
                {
                    McpToolDef def = McpCatalog.Find(rule.Tool);
                    c = new Candidate
                    {
                        tool = rule.Tool,
                        title = def == null ? rule.Tool : def.title,
                        titleEn = def == null ? rule.Tool : def.titleEn,
                        kind = def == null ? "" : def.kind,
                        reasons = new List<string>()
                    };
                    byTool[rule.Tool] = c;
                }
                c.score += rule.Weight;
                if (!c.reasons.Contains(rule.Reason))
                {
                    c.reasons.Add(rule.Reason);
                }
            }

            List<Candidate> list = byTool.Values
                .OrderByDescending(x => x.score)
                .ThenBy(x => x.tool, StringComparer.Ordinal)
                .Take(Math.Max(1, topK))
                .ToList();
            if (list.Count == 0)
            {
                McpToolDef def = McpCatalog.Find("system.status");
                list.Add(new Candidate { tool = "system.status", title = def.title, titleEn = def.titleEn, kind = def.kind, score = 0, reasons = new List<string> { "未命中任何规则，回退到运行状态" } });
            }
            foreach (Candidate c in list)
            {
                c.arguments = Extract(c.tool, n, mt, code, address);
            }

            return new Dictionary<string, object>
            {
                ["question"] = n,
                ["top1"] = list[0].tool,
                ["candidates"] = list,
                ["elapsedMs"] = (DateTime.Now - t0).TotalMilliseconds
            };
        }

        /// <summary>
        /// 从问题里抽取工具参数。只抽取问题中明确出现的信息，缺省的参数由工具自身取默认值。
        /// </summary>
        static Dictionary<string, object> Extract(string tool, string n, string mt, string code, string address)
        {
            Dictionary<string, object> a = new Dictionary<string, object>();
            bool deviceTool = tool.StartsWith("device.", StringComparison.Ordinal) || tool.StartsWith("point.", StringComparison.Ordinal);
            //point.search 是跨设备检索，问题里出现的地址不是设备编号
            if (deviceTool && tool != "point.search" && code != null)
            {
                a["code"] = code;
            }
            if ((tool == "point.update" || tool == "point.remove") && address != null)
            {
                a["address"] = address;
            }

            if (tool == "point.update")
            {
                Dictionary<string, object> changes = new Dictionary<string, object>();
                Match m = Regex.Match(n, "单位改成\\s*([^，。；]+)");
                if (m.Success)
                {
                    changes["Unit"] = m.Groups[1].Value.Trim();
                }
                m = Regex.Match(n, "量程上限改成\\s*([0-9]+(?:\\.[0-9]+)?)");
                if (m.Success)
                {
                    changes["Max"] = double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                }
                m = Regex.Match(n, "小数位改成\\s*([0-9]{1,2})");
                if (m.Success)
                {
                    changes["Decimals"] = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                }
                m = Regex.Match(n, "名称改成\\s*([^，。；]+)");
                if (m.Success)
                {
                    changes["Name"] = m.Groups[1].Value.Trim();
                }
                if (changes.Count > 0)
                {
                    a["changes"] = changes;
                }
            }
            if (tool == "point.add" && address != null)
            {
                a["point"] = new Dictionary<string, object> { ["address"] = address };
            }
            if (tool == "point.search")
            {
                string kw = FirstMatch(n, "叫\\s*([^，。；]+?)\\s*的点位")
                    ?? FirstMatch(n, "跟\\s*([^，。；]+?)\\s*有关的点位")
                    ?? FirstMatch(n, "跟\\s*([^，。；]+?)\\s*相关的点位")
                    ?? FirstMatch(n, "采集\\s*([^，。；]+?)\\s*的点位")
                    ?? FirstMatch(n, "是测\\s*([^，。；]+?)\\s*的");
                if (kw != null)
                {
                    a["keyword"] = kw.Trim();
                }
                Match unit = Regex.Match(n, "单位是\\s*([A-Za-z0-9%³/μ℃°.\\-]+?)\\s*的点位");
                if (unit.Success)
                {
                    a["unit"] = unit.Groups[1].Value;
                }
                if (!a.ContainsKey("keyword"))
                {
                    string fallback = address;
                    if (fallback == null && code != null && !KnownCodes().Any(c => string.Equals(c, code, StringComparison.OrdinalIgnoreCase)))
                    {
                        fallback = code;
                    }
                    if (fallback != null)
                    {
                        a["keyword"] = fallback;
                    }
                }
            }
            if (tool == "drive.list")
            {
                Match m = Regex.Match(n, "(西门子|欧姆龙|三菱|基恩士|施耐德|罗克韦尔|台达|信捷|汇川|和利时|浙大中控|modbus|opc|dlt645|iec104|s7|串口|dlp|canopen|bacnet|panasonic|haas|keyence|模拟测试)", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    a["keyword"] = m.Value;
                }
            }
            if (tool == "device.cycle.set")
            {
                int? ms = ReadMs(n);
                if (ms.HasValue)
                {
                    a["cycle_time"] = ms.Value;
                }
            }
            if (tool == "device.create")
            {
                int? ms = ReadMs(n);
                if (ms.HasValue)
                {
                    a["cycle_time"] = ms.Value;
                }
                foreach (string[] pair in DriveAliases)
                {
                    if (mt.IndexOf(pair[0], StringComparison.Ordinal) >= 0)
                    {
                        a["drive_type"] = pair[1];
                        break;
                    }
                }
            }
            if (tool == "device.update")
            {
                Dictionary<string, object> patch = new Dictionary<string, object>();
                Match ip = Regex.Match(n, "([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3})");
                if (ip.Success)
                {
                    patch["IP"] = ip.Value;
                }
                Match port = Regex.Match(n, "端口改成\\s*([0-9]{2,5})");
                if (port.Success && !patch.ContainsKey("IP"))
                {
                    patch["Port"] = int.Parse(port.Groups[1].Value, CultureInfo.InvariantCulture);
                }
                Match baud = Regex.Match(n, "(波特率|baud)[^0-9]{0,6}([0-9]{4,7})", RegexOptions.IgnoreCase);
                if (baud.Success)
                {
                    patch["BaudRate"] = int.Parse(baud.Groups[2].Value, CultureInfo.InvariantCulture);
                }
                Match com = Regex.Match(n, "(com[0-9]{1,2})", RegexOptions.IgnoreCase);
                if (com.Success)
                {
                    patch["PortName"] = com.Groups[1].Value.ToUpperInvariant();
                }
                Match remark = Regex.Match(n, "备注改成\\s*([^，。]+)");
                if (remark.Success)
                {
                    patch["ReMark"] = remark.Groups[1].Value.Trim();
                }
                if (patch.Count > 0)
                {
                    a["patch"] = patch;
                }
            }
            if (tool == "device.list")
            {
                if (Regex.IsMatch(mt, "在运行|在跑|正在采集的设备|运行中的|在线的") && !Regex.IsMatch(mt, "没在运行|停着的|被停止"))
                {
                    a["running_only"] = true;
                }
                Match m = Regex.Match(n, "用\\s*([A-Za-z0-9_]+)\\s*协议的设备");
                if (m.Success)
                {
                    a["drive_type"] = m.Groups[1].Value;
                }
            }
            if (tool == "data.recent")
            {
                int? limit = ReadLimit(n);
                if (limit.HasValue)
                {
                    a["limit"] = limit.Value;
                }
                if (code != null)
                {
                    a["code"] = code;
                }
                Match m = Regex.Match(n, "(温度|压力|转速|流量|液位|电量|电压|电流|功率)");
                if (m.Success)
                {
                    a["search"] = m.Groups[1].Value;
                }
                if (Regex.IsMatch(mt, "没上报出来|没发出去|未上报"))
                {
                    a["unsent"] = true;
                }
            }
            if (tool == "data.summary" && code != null)
            {
                a["code"] = code;
            }
            if (tool == "events.list")
            {
                if (Regex.IsMatch(mt, "报错|异常|故障|失败|退出|断连|崩溃|超时|告警|警告"))
                {
                    a["level"] = Regex.IsMatch(mt, "报错|异常|故障|失败|退出|断连|崩溃|超时") ? "error" : "warn";
                }
                int? limit = ReadLimit(n);
                if (limit.HasValue)
                {
                    a["limit"] = limit.Value;
                }
            }
            if (tool == "cache.clear")
            {
                a["scope"] = Regex.IsMatch(mt, "未上报|积压|最旧|旧数据") ? "oldest_unsent" : "sended";
            }
            if (tool == "mqtt.set" || tool == "influx.set" || tool == "udp.set" || tool == "web.set" || tool == "config.update" || tool == "mcp.start")
            {
                Dictionary<string, object> sem = ConfigSemantics(mt, n);
                if (tool == "config.update")
                {
                    Dictionary<string, object> patch = new Dictionary<string, object>();
                    foreach (KeyValuePair<string, object> kv in sem)
                    {
                        string field = ConfigField(kv.Key, mt);
                        if (field != null)
                        {
                            patch[field] = kv.Value;
                        }
                    }
                    if (patch.Count > 0)
                    {
                        a["patch"] = patch;
                    }
                }
                else
                {
                    foreach (KeyValuePair<string, object> kv in sem)
                    {
                        string p = ToolParam(tool, kv.Key);
                        if (p != null)
                        {
                            a[p] = kv.Value;
                        }
                    }
                }
            }
            if (tool == "assistant.route")
            {
                a["question"] = n;
            }
            return a;
        }

        /// <summary>
        /// 先把问题里的配置意图归一成语义键，再按目标工具的参数名输出。
        /// 这样 config.update（用 Config.json 字段名）和 mqtt.set / influx.set（用自己的短参数名）
        /// 都能从同一句自然语言里拿到正确的参数。
        /// </summary>
        static Dictionary<string, object> ConfigSemantics(string mt, string n)
        {
            Dictionary<string, object> s = new Dictionary<string, object>();
            if (Regex.IsMatch(mt, "打开|开始上报"))
            {
                s["enable"] = true;
            }
            if (Regex.IsMatch(mt, "关闭|停止|取消|禁用|不要上报|先不"))
            {
                s["enable"] = false;
            }
            Match m;
            m = Regex.Match(n, "(topic|主题)\\s*(?:改成)?\\s*([A-Za-z0-9_\\-/]{3,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["topic"] = m.Groups[2].Value;
            }
            m = Regex.Match(n, "(client\\s*id|客户端标识)\\s*(?:改成)?\\s*([A-Za-z0-9\\-_]{4,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["client_id"] = m.Groups[2].Value;
            }
            m = Regex.Match(n, "(用户名|账号)\\s*(?:改成)?\\s*([A-Za-z0-9\\-_]{3,})");
            if (m.Success)
            {
                s["user"] = m.Groups[2].Value;
            }
            m = Regex.Match(n, "(密码|password)\\s*(?:改成)?\\s*([A-Za-z0-9\\-_]{3,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["password"] = m.Groups[2].Value;
            }
            m = Regex.Match(n, "(组织|org)\\s*(?:改成)?\\s*([A-Za-z0-9\\-_]{3,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["org"] = m.Groups[2].Value;
            }
            m = Regex.Match(n, "(桶名|桶|bucket)\\s*(?:改成)?\\s*([A-Za-z0-9\\-_]{3,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["bucket"] = m.Groups[2].Value;
            }
            m = Regex.Match(n, "(token|令牌)\\s*(?:改成)?\\s*([A-Za-z0-9\\-_]{6,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["token"] = m.Groups[2].Value;
            }
            m = Regex.Match(n, "(api\\s*key|访问密钥|鉴权密钥|密钥)\\s*(?:改成)?\\s*([A-Za-z0-9\\-_]{6,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["api_key"] = m.Groups[2].Value;
            }
            if (Regex.IsMatch(mt, "(取消|清除|去掉)[^，。]{0,8}(api\\s*key|密钥|鉴权)")
                || Regex.IsMatch(mt, "(api\\s*key|密钥|鉴权)[^，。]{0,8}(取消|清除|去掉|校验)"))
            {
                s["clear_api_key"] = true;
            }
            m = Regex.Match(n, "https?://[A-Za-z0-9._\\-/:?#&%]+", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["url"] = m.Value;
            }
            m = Regex.Match(n, "([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3})");
            if (m.Success && !s.ContainsKey("url"))
            {
                s["ip"] = m.Value;
            }
            m = Regex.Match(n, "(端口|port)[^0-9]{0,4}([0-9]{2,5})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                int port = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
                if (mt.IndexOf("mcp", StringComparison.Ordinal) >= 0)
                {
                    s["mcp_port"] = port;
                }
                else if (Regex.IsMatch(mt, "udp|发现"))
                {
                    s["udp_port"] = port;
                }
                else if (Regex.IsMatch(mt, "mqtt|broker|上报"))
                {
                    s["mqtt_port"] = port;
                }
            }
            m = Regex.Match(n, "(路径|path)\\s*(?:改成)?\\s*(/[A-Za-z0-9_\\-/]{1,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["path"] = m.Groups[2].Value;
            }
            if (s.ContainsKey("ip") && Regex.IsMatch(mt, "(mqtt|broker|上报)[^，。]{0,10}(服务器|地址)"))
            {
                s["server"] = s["ip"];
                s.Remove("ip");
            }
            return s;
        }

        static string ToolParam(string tool, string semantic)
        {
            switch (tool)
            {
                case "mqtt.set":
                    if (semantic == "enable") return "enable";
                    if (semantic == "server") return "server";
                    if (semantic == "mqtt_port") return "port";
                    if (semantic == "user") return "user";
                    if (semantic == "password") return "password";
                    if (semantic == "client_id") return "client_id";
                    if (semantic == "topic") return "topic";
                    return null;
                case "influx.set":
                    if (semantic == "enable") return "enable";
                    if (semantic == "url" || semantic == "ip") return "url";
                    if (semantic == "token") return "token";
                    if (semantic == "org") return "org";
                    if (semantic == "bucket") return "bucket";
                    return null;
                case "udp.set":
                    if (semantic == "enable") return "enable";
                    if (semantic == "udp_port") return "port";
                    return null;
                case "web.set":
                    if (semantic == "url") return "url";
                    if (semantic == "api_key") return "api_key";
                    if (semantic == "clear_api_key") return "clear_api_key";
                    return null;
                case "mcp.start":
                    if (semantic == "mcp_port") return "port";
                    if (semantic == "path") return "path";
                    if (semantic == "token") return "token";
                    return null;
                default:
                    return null;
            }
        }

        static string ConfigField(string semantic, string mt)
        {
            switch (semantic)
            {
                case "enable": return "MQTTEnable";
                case "server": return "MQTTerver";
                case "mqtt_port": return "MQTTPort";
                case "user": return "MQTTUsr";
                case "password": return "MQTTPsw";
                case "client_id": return "ClientId";
                case "topic": return "Topic_IOTDATA";
                case "org": return "InfluxOrg";
                case "bucket": return "InfluxBucket";
                case "token": return "InfluxToken";
                case "url": return mt.IndexOf("influx", StringComparison.Ordinal) >= 0 ? "InfluxUrl" : "WebUrl";
                case "udp_port": return "UdpListenPort";
                case "api_key": return "WebApiKey";
                case "clear_api_key": return "WebApiKey";
                case "mcp_port": return "McpPort";
                case "path": return "McpPath";
                default: return null;
            }
        }

        /* ==================================================================== 英文分支
           英文问题走这一套独立的「归一化 + 词元化 + 规则表 + 参数抽取」，中文的 Canon / Rules / Extract 一字未改。
           分流只看问题里有没有中日韩文字，两条路径互不干扰。
           规则匹配用的是归一后的词元串 mt（词元之间以空格分隔，因此每个关键词都是整词匹配）；
           参数抽取用的是保留原始大小写的 n（设备编号、点位地址、URL 不能被小写化）。
        ==================================================================== */

        static readonly Regex CjkRe = new Regex("[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]", RegexOptions.Compiled);

        /// <summary>英文标点：括号引号逗号一类不参与语义，统一换成空格；. / : - _ 保留（地址、Topic、URL、编号要用）</summary>
        static readonly Regex EnPunctRe = new Regex("[()\\[\\]{}<>,;?!*#&+=@^~|\\\\$\"`]", RegexOptions.Compiled);

        /// <summary>问题里是否出现中日韩文字：有则走中文规则，否则走英文规则</summary>
        static bool HasCJK(string text)
        {
            return text != null && CjkRe.IsMatch(text);
        }

        /// <summary>整词匹配：mt 形如 " tok1 tok2 "，关键词两侧补空格后判断是否出现</summary>
        static bool Has(string mt, string token)
        {
            return mt.IndexOf(" " + token + " ", StringComparison.Ordinal) >= 0;
        }

        /// <summary>英文归一化：去礼貌词与标点、折叠空格，保留大小写</summary>
        public static string NormalizeEn(string text)
        {
            string t = (text ?? "").Replace("'", "").Replace("’", "");
            t = EnPunctRe.Replace(t, " ");
            t = SpaceAllRe.Replace(t, " ").Trim();
            return t;
        }

        /// <summary>英文同义写法统一还原成一个词元（短语先归一，再按词归一），与中文 Canon 的作用相同</summary>
        static readonly string[][] CanonEn = new string[][]
        {
            new[] { "bring back up", "restart" }, new[] { "bring back online", "restart" }, new[] { "start again", "restart" },
            new[] { "back up", "restart" }, new[] { "back online", "restart" },
            new[] { "up and running", "running" }, new[] { "in operation", "running" },
            new[] { "no longer running", "stopped" }, new[] { "not running", "stopped" }, new[] { "isnt running", "stopped" },
            new[] { "are not running", "stopped" }, new[] { "not active", "stopped" }, new[] { "not online", "stopped" },
            new[] { "not collecting", "stopped" }, new[] { "not working", "stopped" }, new[] { "went offline", "stopped" },
            new[] { "went down", "stopped" }, new[] { "goes down", "stopped" }, new[] { "no longer needed", "delete" },
            new[] { "collection cycle", "cycle" }, new[] { "collection interval", "cycle" }, new[] { "collection period", "cycle" },
            new[] { "collection frequency", "cycle" }, new[] { "sampling interval", "cycle" }, new[] { "sampling period", "cycle" },
            new[] { "sampling cycle", "cycle" }, new[] { "sampling frequency", "cycle" }, new[] { "polling interval", "cycle" },
            new[] { "polling period", "cycle" }, new[] { "polling cycle", "cycle" }, new[] { "poll interval", "cycle" },
            new[] { "poll rate", "cycle" }, new[] { "sample rate", "cycle" }, new[] { "read interval", "cycle" },
            new[] { "refresh interval", "cycle" }, new[] { "update interval", "cycle" }, new[] { "cycle time", "cycle" },
            new[] { "how many", "count" }, new[] { "how much", "count" }, new[] { "number of", "count" },
            new[] { "count of", "count" }, new[] { "amount of", "count" }, new[] { "in total", "count" },
            new[] { "not reported", "unsent" }, new[] { "not sent", "unsent" }, new[] { "not uploaded", "unsent" },
            new[] { "never reported", "unsent" }, new[] { "hasnt reported", "unsent" }, new[] { "not been reported", "unsent" },
            new[] { "already reported", "sent" }, new[] { "already sent", "sent" }, new[] { "already uploaded", "sent" },
            new[] { "been reported", "sent" }, new[] { "been sent", "sent" },
            new[] { "turned on", "enabled" }, new[] { "turned off", "enabled" }, new[] { "is on", "enabled" },
            new[] { "turn on", "start" }, new[] { "switch on", "start" }, new[] { "power on", "start" },
            new[] { "bring up", "start" }, new[] { "bring online", "start" }, new[] { "get going", "start" },
            new[] { "turn off", "stop" }, new[] { "switch off", "stop" }, new[] { "shut down", "stop" },
            new[] { "power off", "stop" }, new[] { "take offline", "stop" },
            new[] { "get rid of", "delete" }, new[] { "clean up", "clear" }, new[] { "wipe out", "clear" },
            new[] { "throw away", "clear" }, new[] { "set up", "add" },
            new[] { "right now", "now" }, new[] { "at the moment", "now" }, new[] { "as of now", "now" },
            new[] { "api key", "apikey" }, new[] { "api-key", "apikey" }, new[] { "apikey", "apikey" },
            new[] { "access key", "apikey" }, new[] { "client id", "clientid" }, new[] { "ip address", "ip" },
            new[] { "time series", "influx" }, new[] { "main config", "config" }, new[] { "global config", "config" },
            new[] { "config file", "config" }, new[] { "configuration file", "config" }, new[] { "network discovery", "discovery" },
            new[] { "device discovery", "discovery" }, new[] { "data points", "point" }, new[] { "data point", "point" }, new[] { "local cache", "cache" },
            new[] { "local db", "cache" }, new[] { "local buffer", "cache" }, new[] { "backed up", "cache" },
            new[] { "backing up", "cache" }, new[] { "report topic", "topic" }, new[] { "report address", "address" },
            new[] { "device code", "code" }, new[] { "drive code", "code" }, new[] { "point address", "address" },
            new[] { "baud rate", "baud" }, new[] { "upper limit", "range" }, new[] { "measurement range", "range" },
            new[] { "decimal places", "decimals" }, new[] { "number of points", "count point" },
            //运行时长：uptime / running time / how long (has it been running) 归到同一个词元
            new[] { "running time", "uptime" }, new[] { "up time", "uptime" }, new[] { "how long", "uptime" }
        };

        static readonly List<KeyValuePair<Regex, string>> CanonEnRe = BuildCanonEnRe();

        static List<KeyValuePair<Regex, string>> BuildCanonEnRe()
        {
            List<KeyValuePair<Regex, string>> list = new List<KeyValuePair<Regex, string>>();
            foreach (string[] pair in CanonEn)
            {
                string[] words = pair[0].Split(' ');
                string pattern = "\\b" + string.Join("\\s+", words) + "\\b";
                Regex rx = new Regex(pattern, RegexOptions.Compiled | RegexOptions.IgnoreCase);
                list.Add(new KeyValuePair<Regex, string>(rx, pair[1]));
            }
            return list;
        }

        /// <summary>礼貌词、冠词、系动词不参与语义</summary>
        static readonly HashSet<string> StopEn = new HashSet<string>(StringComparer.Ordinal)
        {
            "a", "an", "the", "this", "that", "these", "those", "it", "its", "i", "you", "we", "they", "he", "she",
            "me", "us", "him", "them", "my", "your", "our", "his", "her", "their", "to", "of", "for", "in", "on",
            "at", "by", "with", "from", "as", "into", "about", "and", "or", "so", "but", "if", "then", "there",
            "here", "please", "could", "can", "would", "should", "will", "shall", "just", "kindly", "hey", "hi",
            "hello", "thanks", "thank", "thx", "ty", "ok", "okay", "btw", "im", "ive", "dont", "doesnt", "isnt",
            "arent", "wasnt", "werent", "hasnt", "havent", "cant", "cannot", "wont", "shouldnt", "wouldnt",
            "couldnt", "s", "t", "re", "ve", "ll", "d", "want", "wanna", "gonna", "gotta", "like", "needn",
            "some", "more", "very", "too", "also", "still", "yet", "maybe", "perhaps", "whether", "while",
            "when", "whoa", "hmm", "ur", "ya", "pls", "tho", "stuff", "thing", "things"
        };

        /// <summary>英文词 -> 统一词元（词元表与规则表都用同一套词元，避免同义词把规则打散）</summary>
        static readonly Dictionary<string, string> WordEn = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            //改
            { "change", "change" }, { "modify", "change" }, { "adjust", "change" }, { "update", "change" },
            { "alter", "change" }, { "configure", "change" }, { "tweak", "change" }, { "bump", "change" },
            { "revise", "change" }, { "correct", "change" }, { "fix", "change" }, { "switch", "change" },
            { "set", "change" }, { "increase", "change" }, { "decrease", "change" }, { "raise", "change" },
            { "lower", "change" }, { "amend", "change" }, { "overwrite", "change" },
            //启 / 停 / 重启
            { "start", "start" }, { "begin", "start" }, { "resume", "start" }, { "enable", "start" },
            { "activate", "start" }, { "launch", "start" }, { "boot", "start" }, { "open", "start" },
            { "run", "start" }, { "up", "start" },
            { "stop", "stop" }, { "halt", "stop" }, { "cease", "stop" }, { "disable", "stop" },
            { "deactivate", "stop" }, { "close", "stop" }, { "shutdown", "stop" }, { "pause", "stop" },
            { "interrupt", "stop" }, { "suspend", "stop" }, { "end", "stop" }, { "terminate", "stop" }, { "off", "stop" },
            { "restart", "restart" }, { "reboot", "restart" }, { "relaunch", "restart" }, { "bounce", "restart" },
            //增 / 删 / 清
            { "add", "add" }, { "create", "add" }, { "new", "add" }, { "insert", "add" }, { "onboard", "add" },
            { "register", "add" }, { "build", "add" }, { "append", "add" },
            { "delete", "delete" }, { "remove", "delete" }, { "drop", "delete" }, { "discard", "delete" },
            { "unwanted", "delete" }, { "gone", "delete" }, { "unnecessary", "delete" },
            { "clear", "clear" }, { "purge", "clear" }, { "flush", "clear" }, { "empty", "clear" },
            { "wipe", "clear" }, { "erase", "clear" }, { "cleanup", "clear" },
            //查
            { "list", "list" }, { "show", "list" }, { "display", "list" }, { "print", "list" },
            { "enumerate", "list" }, { "dump", "list" }, { "output", "list" }, { "tell", "list" },
            { "provide", "list" }, { "see", "list" }, { "look", "list" },
            { "check", "list" }, { "view", "list" }, { "read", "list" },
            //数量
            { "count", "count" }, { "total", "count" }, { "many", "count" }, { "much", "count" }, { "amount", "count" },
            { "number", "code" },
            //状态与运行
            { "status", "status" }, { "state", "status" }, { "condition", "status" }, { "health", "status" },
            { "uptime", "uptime" },
            { "running", "running" }, { "active", "running" }, { "online", "running" }, { "alive", "running" },
            { "collecting", "running" }, { "operational", "running" }, { "live", "running" }, { "working", "running" },
            { "enabled", "enabled" },
            { "stopped", "stopped" }, { "offline", "stopped" }, { "inactive", "stopped" }, { "halted", "stopped" },
            { "paused", "stopped" }, { "disabled", "stopped" }, { "down", "stopped" },
            { "normal", "normal" }, { "fine", "normal" }, { "good", "normal" }, { "ok", "normal" },
            { "work", "normal" }, { "functioning", "normal" }, { "doing", "normal" },
            //时间
            { "now", "now" }, { "current", "now" }, { "currently", "now" }, { "present", "now" }, { "today", "now" },
            { "recent", "recent" }, { "latest", "recent" }, { "newest", "recent" }, { "last", "recent" },
            { "old", "old" }, { "oldest", "old" }, { "earliest", "old" },
            //设备 / 点位 / 周期
            { "device", "device" }, { "equipment", "device" }, { "plc", "device" }, { "meter", "device" },
            { "instrument", "device" }, { "slave", "device" }, { "station", "device" }, { "rig", "device" },
            { "point", "point" }, { "tag", "point" }, { "datapoint", "point" },
            { "cycle", "cycle" }, { "interval", "cycle" }, { "period", "cycle" }, { "frequency", "cycle" },
            { "poll", "cycle" },
            { "collect", "collect" }, { "collection", "collect" }, { "sampling", "collect" },
            { "polling", "collect" }, { "acquire", "collect" },
            //缓存与上报
            { "cache", "cache" }, { "buffer", "cache" }, { "backlog", "cache" }, { "queue", "cache" },
            { "local", "local" }, { "unsent", "unsent" }, { "unreported", "unsent" }, { "pending", "unsent" },
            { "sent", "sent" }, { "reported", "sent" }, { "uploaded", "sent" },
            { "report", "report" }, { "reporting", "report" }, { "upload", "report" }, { "publish", "report" },
            //数据
            { "data", "data" }, { "value", "data" }, { "reading", "data" }, { "measurement", "data" },
            { "sample", "data" }, { "stream", "data" },
            { "row", "row" }, { "record", "row" }, { "entry", "row" },
            { "temperature", "measure" }, { "temp", "measure" }, { "pressure", "measure" }, { "flow", "measure" },
            { "level", "measure" }, { "power", "measure" }, { "energy", "measure" }, { "voltage", "measure" },
            { "rpm", "measure" }, { "speed", "measure" }, { "humidity", "measure" },
            { "vibration", "measure" },
            //事件
            //事件（error / alarm / warn 单独成词元，供 events.list 的 level 参数使用）
            { "event", "event" }, { "issue", "event" }, { "problem", "event" }, { "incident", "event" },
            { "log", "event" }, { "history", "event" }, { "happen", "event" }, { "occurred", "event" },
            { "error", "error" }, { "exception", "error" }, { "fault", "error" }, { "failure", "error" },
            { "timeout", "error" }, { "disconnect", "error" }, { "crash", "error" }, { "exit", "error" },
            { "alarm", "alarm" }, { "warning", "warn" },
            { "operation", "op" }, { "action", "op" }, { "perform", "op" },
            //配置与上报参数
            { "config", "config" }, { "configuration", "config" }, { "setting", "config" }, { "settings", "config" },
            { "json", "config" }, { "main", "config" }, { "global", "config" }, { "parameter", "config" },
            { "connection", "conn" }, { "password", "password" }, { "user", "user" }, { "username", "user" },
            { "account", "user" }, { "write", "write" }, { "writing", "write" },
            { "mqtt", "mqtt" }, { "broker", "mqtt" }, { "topic", "topic" }, { "clientid", "clientid" },
            { "client", "clientid" },
            { "influx", "influx" }, { "influxdb", "influx" }, { "timeseries", "influx" }, { "bucket", "bucket" },
            { "org", "org" }, { "organization", "org" }, { "token", "token" },
            { "udp", "udp" }, { "discovery", "discovery" },
            { "web", "web" }, { "console", "web" }, { "apikey", "apikey" }, { "key", "apikey" },
            { "auth", "apikey" }, { "authentication", "apikey" }, { "secret", "apikey" },
            { "mcp", "mcp" }, { "port", "port" }, { "ip", "ip" }, { "host", "ip" }, { "server", "ip" },
            { "url", "url" }, { "listen", "url" }, { "http", "url" }, { "https", "url" }, { "address", "address" },
            { "path", "path" }, { "unit", "unit" }, { "name", "name" }, { "named", "name" }, { "called", "name" },
            { "rename", "name" }, { "code", "code" }, { "id", "code" }, { "remark", "remark" },
            { "note", "remark" }, { "description", "remark" }, { "comment", "remark" }, { "label", "remark" },
            { "range", "range" }, { "max", "range" }, { "maximum", "range" }, { "upper", "range" },
            { "decimals", "decimals" }, { "decimal", "decimals" }, { "precision", "decimals" },
            { "baud", "baud" }, { "baudrate", "baud" }, { "serial", "serial" }, { "parity", "parity" },
            //驱动与协议库
            { "driver", "driver" }, { "protocol", "driver" }, { "library", "driver" }, { "drivelist", "driver" },
            { "brand", "driver" }, { "manufacturer", "driver" }, { "vendor", "driver" },
            { "siemens", "siemens" }, { "omron", "omron" }, { "mitsubishi", "mitsubishi" }, { "melsec", "mitsubishi" },
            { "keyence", "keyence" }, { "modbus", "modbus" }, { "opc", "opc" }, { "s7", "s7" },
            { "dlt645", "dlt645" }, { "panasonic", "panasonic" }, { "haas", "haas" }, { "simulator", "simulator" },
            { "fins", "omron" }, { "iec104", "iec104" }, { "canopen", "canopen" }, { "bacnet", "bacnet" },
            { "rockwell", "rockwell" }, { "schneider", "schneider" }, { "beckhoff", "beckhoff" },
            //网关与概览
            { "gateway", "gateway" }, { "edge", "gateway" }, { "system", "gateway" }, { "service", "gateway" },
            { "process", "gateway" }, { "link", "gateway" }, { "project", "gateway" }, { "heartbeat", "heartbeat" },
            { "overview", "overview" }, { "summary", "overview" }, { "statistics", "overview" }, { "stats", "overview" },
            { "breakdown", "overview" },
            //疑问与限定
            { "which", "which" }, { "what", "which" }, { "who", "which" }, { "whose", "which" }, { "where", "which" },
            { "how", "how" }, { "why", "why" }, { "any", "any" }, { "no", "no" }, { "not", "not" },
            { "all", "all" }, { "every", "all" }, { "each", "all" }, { "most", "most" },
            { "highest", "most" }, { "largest", "most" }, { "biggest", "most" }, { "serious", "most" },
            { "support", "support" }, { "available", "support" }, { "accept", "support" }, { "version", "version" }, { "model", "version" },
            { "use", "use" }, { "used", "use" }, { "using", "use" }, { "configured", "use" },
            { "search", "search" }, { "find", "search" }, { "related", "search" }, { "contain", "search" },
            { "tool", "tool" }, { "interface", "tool" }, { "endpoint", "tool" }, { "api", "tool" },
            { "invoke", "tool" }, { "call", "tool" }, { "need", "need" }, { "require", "need" },
            { "generating", "collect" }, { "producing", "collect" }, { "left", "left" }, { "remaining", "left" },
            { "size", "size" }, { "days", "days" }, { "store", "store" }, { "stored", "store" }, { "scope", "scope" }
        };

        static IEnumerable<string> StemsEn(string w)
        {
            if (w.Length <= 3)
            {
                yield break;
            }
            if (w.EndsWith("ies")) { yield return w.Substring(0, w.Length - 3) + "y"; }
            if (w.EndsWith("ing")) { yield return w.Substring(0, w.Length - 3); yield return w.Substring(0, w.Length - 3) + "e"; }
            if (w.EndsWith("es")) { yield return w.Substring(0, w.Length - 2); }
            if (w.EndsWith("s") || w.EndsWith("ed")) { yield return w.Substring(0, w.Length - 1); }
        }

        /// <summary>词 -> 词元：先查原词，再查去复数/去时态的词干；停用词丢弃；编号、地址、数字这类实体原样保留</summary>
        static string MapWordEn(string w)
        {
            string v;
            if (WordEn.TryGetValue(w, out v))
            {
                return v;
            }
            foreach (string stem in StemsEn(w))
            {
                if (WordEn.TryGetValue(stem, out v))
                {
                    return v;
                }
            }
            if (StopEn.Contains(w))
            {
                return null;
            }
            //串口号（COM1..COM9）按串口参数处理
            if (Regex.IsMatch(w, "^com[0-9]{1,2}$"))
            {
                return "serial";
            }
            return w;
        }

        /// <summary>动词 + 副词被别的词隔开的写法（turn MCP on / switch the driver off）：按后面三个词里的 on / off 决定是开还是关</summary>
        static string MapPhrasalVerb(List<string> words, int i)
        {
            for (int j = i + 1; j <= i + 3 && j < words.Count; j++)
            {
                if (words[j] == "off" || words[j] == "offline")
                {
                    return "stop";
                }
                if (words[j] == "on" || words[j] == "online")
                {
                    return "start";
                }
            }
            string w = words[i];
            return (w == "turn" || w == "turns" || w == "switch" || w == "switches") ? "change" : null;
        }

        /// <summary>归一后的词元串：小写、去停用词、同义还原，词元之间单空格分隔，两端各补一个空格</summary>
        public static string TokenizeEn(string normalized)
        {
            string t = " " + (normalized ?? "").ToLowerInvariant() + " ";
            foreach (KeyValuePair<Regex, string> kv in CanonEnRe)
            {
                t = kv.Key.Replace(t, " " + kv.Value + " ");
            }
            List<string> words = new List<string>();
            foreach (string raw in SpaceAllRe.Split(t))
            {
                string w = raw.Trim();
                if (w.Length > 0)
                {
                    words.Add(w);
                }
            }
            List<string> tokens = new List<string>();
            for (int i = 0; i < words.Count; i++)
            {
                string w = words[i];
                string mapped = (w == "turn" || w == "turns" || w == "switch" || w == "switches" || w == "take" || w == "takes" || w == "bring" || w == "brings")
                    ? MapPhrasalVerb(words, i)
                    : MapWordEn(w);
                if (mapped == null)
                {
                    continue;
                }
                tokens.Add(mapped);
            }
            if (tokens.Count == 0)
            {
                return " ";
            }
            return " " + string.Join(" ", tokens) + " ";
        }

        static string[] Concat(params string[][] lists)
        {
            List<string> all = new List<string>();
            foreach (string[] l in lists)
            {
                all.AddRange(l);
            }
            return all.ToArray();
        }

        /* ---------------------------------------------------------------- 英文规则 */

        /// <summary>
        /// 规则表只使用归一后的词元（同义词已在 WordEn / CanonEn 里合并），
        /// 权重与分组结构与中文规则表一一对应，保证两种语言的选择顺序一致。
        /// </summary>
        static readonly string[] ActEn = Gr("change");
        static readonly string[] OnOffEn = Gr("start", "stop");
        static readonly string[] EditEn = Gr("change", "start", "stop", "add", "delete", "clear");
        static readonly string[] AskEn = Gr("which", "how", "count", "list", "status", "now", "recent", "use", "enabled", "running", "search", "need", "version", "support", "overview", "left", "size", "days", "store", "normal", "why", "most");
        static readonly string[] NoAskEn = AskEn;
        static readonly string[] ReadEn = N("cache", "data", "row", "overview", "collect", "unsent", "sent", "report", "cycle", "point", "device");

        static List<RouteRule> BuildEn()
        {
            List<RouteRule> rules = new List<RouteRule>();
            Action<string, int, string, string[][]> add = (tool, w, reason, all) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all });
            Action<string, int, string, string[][], string[]> addNone = (tool, w, reason, all, none) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all, None = none });
            Action<string, int, string, string[][], string[]> addDev = (tool, w, reason, all, none) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all, None = none, Dev = true });
            Action<string, int, string, string[][], string[]> addNoDev = (tool, w, reason, all, none) =>
                rules.Add(new RouteRule { Tool = tool, Weight = w, Reason = reason, All = all, None = none, NoDev = true });

            //---------- 该用哪个工具（最高权重：这类问题的答案就是「该用哪个工具」）----------
            addNone("assistant.route", 400, "Intent & tool routing", G(
                Gr("which", "how"), Gr("tool"), Gr("use", "call", "invoke", "change", "add", "delete", "start", "stop", "set", "update", "list", "get", "clear", "search")),
                N("list", "count", "days", "event", "port", "path", "token", "status", "enabled", "running", "url", "address", "apikey", "version", "support", "overview", "store"));

            //---------- MCP 自身（含 mcp 的问题只会在 mcp.* 与 assistant.route 之间选择）----------
            addNone("mcp.status", 150, "MCP service status",
                G(Gr("mcp"), Gr("status", "enabled", "running", "port", "path", "token", "tool", "count", "which", "how", "address", "url", "apikey", "need", "event", "days", "store", "list", "use", "support", "version", "normal")),
                N("change", "start", "stop", "restart", "add", "delete", "clear", "off", "up", "collect", "cycle", "point", "device", "data", "row", "cache", "overview", "search", "report"));
            addNone("mcp.start", 140, "Start MCP service",
                G(Gr("mcp"), Gr("start", "add", "change", "port", "path", "token")),
                N("status", "enabled", "running", "which", "how", "count", "event", "days", "store", "need", "use", "support", "version", "address", "url", "apikey", "stop", "overview", "search", "list", "tool"));
            addNone("mcp.stop", 140, "Stop MCP service",
                G(Gr("mcp"), Gr("stop", "off")),
                N("status", "enabled", "running", "which", "how", "count", "event", "days", "store", "need", "use", "support", "version", "address", "url", "apikey", "start", "add", "change", "overview", "search", "list", "tool"));

            //---------- 主配置 / 上报参数（问「现在是怎么配的」归 system.config，动手改归各 set 工具）----------
            addNone("config.update", 130, "Update main configuration",
                G(Gr("config"), ActEn),
                Concat(NoAskEn, ReadEn));
            addNone("mqtt.set", 120, "MQTT reporting parameters",
                G(Gr("mqtt", "topic", "clientid", "report"), Concat(ActEn, OnOffEn, Gr("add", "delete", "clear", "port", "password", "user", "ip"))),
                Concat(NoAskEn, N("config", "cache", "data", "row", "overview", "collect", "unsent", "sent", "cycle", "point")));
            addNone("influx.set", 120, "InfluxDB storage parameters",
                G(Gr("influx", "bucket", "org", "token"), Concat(ActEn, OnOffEn, Gr("add", "delete", "clear", "write"))),
                Concat(NoAskEn, N("config", "cache", "data", "row", "overview", "collect", "unsent", "sent", "mcp")));
            addNone("udp.set", 120, "UDP discovery parameters",
                G(Gr("udp", "discovery"), Concat(ActEn, OnOffEn, Gr("add", "delete", "clear", "port"))),
                Concat(NoAskEn, N("config", "cache", "data", "row", "overview", "collect", "unsent", "sent", "url")));
            addNone("web.set", 120, "Web console parameters",
                G(Gr("web", "apikey"), Concat(ActEn, OnOffEn, Gr("add", "delete", "clear", "url"))),
                Concat(NoAskEn, N("cache", "data", "row", "overview", "collect", "unsent", "sent", "mcp")));
            addNone("system.config", 112, "Main configuration parameters",
                G(Gr("mqtt", "topic", "clientid", "influx", "bucket", "org", "token", "udp", "discovery", "web", "apikey", "config", "report", "port", "url", "address", "ip"), AskEn),
                EditEn);

            //---------- 本地缓存 ----------
            addNone("cache.clear", 130, "Clear local cache",
                G(Gr("cache", "sent", "unsent", "old", "local", "report"), Gr("clear", "delete")),
                Concat(NoAskEn, N("left", "size", "point", "device", "cycle")));
            addNone("cache.stats", 125, "Local cache backlog",
                G(Gr("cache", "unsent", "local", "sent", "report"), Gr("count", "status", "overview", "left", "size", "how", "list", "now")),
                N("recent", "clear", "delete", "change", "add", "old"));

            //---------- 采集数据 ----------
            addNone("data.summary", 120, "Data statistics by device",
                G(Gr("data", "collect", "row"), Gr("which", "no", "all", "count", "overview", "most", "any")),
                N("recent", "now", "cache", "unsent", "sent", "report", "change", "add", "delete", "clear", "point"));
            addNone("data.recent", 115, "Recently collected data",
                G(Gr("data", "collect", "measure", "row"), Gr("recent", "now", "list", "which", "count", "row", "unsent")),
                N("cache", "sent", "report", "overview", "all", "point", "cycle", "config", "change", "add", "delete", "clear", "no"));

            //---------- 运行事件与告警 ----------
            addNone("events.list", 120, "Runtime events and alarms",
                G(Gr("event", "error", "alarm", "warn", "op", "stopped"), Gr("which", "any", "recent", "list", "why", "search")),
                N("status", "change", "add", "delete", "clear", "point", "cache", "cycle", "config", "start", "stop", "port", "topic", "mqtt", "device", "data", "collect", "row"));

            //---------- 点位增删改查 ----------
            addDev("point.add", 130, "Add data point",
                G(Gr("point"), Gr("add")),
                N("which", "list", "delete", "search", "count", "range", "decimals", "status", "cycle"));
            addDev("point.remove", 130, "Delete data point",
                G(Gr("point"), Gr("delete")),
                N("which", "list", "add", "change", "search", "count", "status"));
            addDev("point.update", 130, "Update data point",
                G(Gr("point"), Concat(ActEn, Gr("unit", "range", "decimals", "name"))),
                N("add", "delete", "which", "list", "search", "cycle", "count", "status"));
            addNoDev("point.search", 124, "Cross-device data point search",
                G(Gr("point"), Gr("which", "any", "search", "unit", "device", "name", "measure", "address")),
                N("change", "add", "delete", "list", "count", "status", "cycle"));
            addDev("device.points", 122, "Device data point list",
                G(Gr("point"), Gr("which", "list", "count", "collect")),
                N("search", "unit", "name", "range", "decimals", "add", "delete", "change"));

            //---------- 设备增删改 ----------
            addNone("device.create", 135, "Create device",
                G(Gr("device"), Gr("new", "code"), Gr("add")),
                N("delete", "change", "point", "which", "list", "stop", "start", "restart", "status"));
            //自然说法「add a new device called TEST-X1 using TestSimulator」：没有 code: 前缀，靠 called/named 或协议名识别
            addNone("device.create", 135, "Create device",
                G(Gr("device"), Gr("add"),
                  Gr("name", "code", "simulator", "siemens", "s7", "modbus", "omron", "fins", "mitsubishi", "melsec", "keyence", "dlt645", "haas", "panasonic", "opc", "iec104", "canopen", "bacnet")),
                N("point", "which", "list", "delete", "change", "status", "cycle", "count", "data", "row", "cache", "config",
                  "start", "stop", "restart", "collect", "report", "overview", "support", "version", "unit", "address", "search", "remark", "ip", "port", "serial", "baud"));
            addDev("device.cycle.set", 135, "Change collection cycle time",
                G(Gr("cycle"), ActEn),
                Concat(NoAskEn, N("overview", "support", "driver", "point")));
            addDev("device.update", 132, "Update device connection parameters",
                G(Gr("ip", "port", "baud", "serial", "remark", "conn", "device", "version", "parity"), ActEn),
                N("cycle", "point", "which", "how", "count", "list", "mqtt", "udp", "influx", "config", "cache", "data", "row", "apikey", "web", "start", "stop", "restart", "delete", "add", "status", "report", "collect"));
            addDev("device.delete", 132, "Delete device",
                G(Gr("device"), Gr("delete")),
                N("point", "which", "list", "add", "change", "count", "status", "data", "cache", "config", "new"));
            addDev("device.delete", 132, "Delete device",
                G(Gr("delete")),
                N("point", "device", "config", "cache", "data", "row", "which", "how", "count", "list", "add", "change", "status", "cycle", "collect", "report"));

            //---------- 设备启停 ----------
            rules.Add(new RouteRule { Tool = "device.restart", Weight = 135, Reason = "Restart device driver", All = G(Gr("restart")), Dev = true });
            addDev("device.start", 128, "Start device driver",
                G(Gr("start", "collect")),
                N("stop", "which", "how", "count", "status", "cycle", "point", "add", "delete", "restart", "list", "config", "now", "search"));
            addDev("device.stop", 128, "Stop device driver",
                G(Gr("stop", "collect", "off")),
                N("start", "which", "how", "count", "status", "cycle", "point", "add", "delete", "restart", "list", "config", "running", "report", "cache", "mqtt", "udp", "influx", "search"));

            //---------- 设备 / 驱动清单 ----------
            addNone("device.list", 120, "Device list",
                G(Gr("device"), Gr("which", "list", "all", "status", "running", "stopped", "use")),
                N("support", "version", "point", "cycle", "config", "cache", "data", "row", "heartbeat", "overview", "count", "event", "op", "change", "add", "delete", "remark", "ip", "port", "serial", "baud", "start", "stop", "restart", "collect", "report", "url", "address", "unit", "name"));
            addDev("device.list", 121, "Device status and protocol",
                G(Gr("status")),
                N("point", "cycle", "config", "cache", "data", "row", "overview", "count", "event", "op", "change", "add", "delete", "support", "driver", "version", "remark", "ip", "port", "serial", "baud", "conn", "running", "stopped", "report", "mqtt", "udp", "influx", "web", "apikey", "list", "collect", "search", "unit", "name"));
            addDev("device.list", 121, "Device protocol",
                G(Gr("driver"), Gr("use")),
                N("support", "version", "list", "point", "cycle", "config", "cache", "data", "row", "overview", "count", "event", "change", "add", "delete", "running", "stopped", "report", "status"));
            //「which devices are collecting data right now」问的是设备清单（collecting/running 同词元），与中文「正在采集的设备有哪些」一致
            addNone("device.list", 121, "Devices currently collecting",
                G(Gr("device"), Gr("running")),
                N("support", "version", "point", "cycle", "config", "cache", "overview", "count", "event", "op", "change", "add", "delete",
                  "remark", "ip", "port", "serial", "baud", "start", "stop", "restart", "report", "url", "address", "unit", "name",
                  "status", "collect", "search", "measure", "row", "heartbeat", "tool", "topic", "mqtt", "udp", "influx", "web", "apikey"));
            addDev("device.get", 116, "Full configuration of one device",
                G(Gr("config", "conn", "cycle", "remark", "driver", "ip", "port", "serial", "baud", "device"), Gr("which", "how", "list", "use", "now", "search")),
                N("point", "change", "add", "delete", "start", "stop", "restart", "status", "mqtt", "udp", "influx", "cache", "data", "row", "overview", "count", "support", "version", "running", "stopped", "heartbeat", "report", "web", "apikey", "collect"));
            addNone("drive.list", 115, "Driver & protocol library list",
                G(Gr("driver", "siemens", "omron", "mitsubishi", "keyence", "modbus", "opc", "s7", "dlt645", "panasonic", "haas", "simulator", "fins", "iec104", "canopen", "bacnet", "rockwell", "schneider", "beckhoff"), Gr("list", "which", "support", "version", "name")),
                N("running", "stopped", "gateway", "overview", "change", "add", "delete", "start", "stop", "restart", "cycle", "point", "status", "data", "row", "cache", "collect", "report"));

            //---------- 概览与运行状态 ----------
            addNone("system.info", 110, "Project & device overview",
                G(Gr("device", "point", "driver", "gateway", "config"), Gr("count", "overview", "add")),
                N("running", "collect", "heartbeat", "change", "delete", "start", "stop", "restart", "list", "event", "cache", "data", "row", "support", "recent", "now", "status"));
            addNone("system.status", 118, "Gateway runtime status",
                G(Gr("gateway", "driver", "heartbeat", "collect", "device"), Gr("status", "running", "normal", "how")),
                N("list", "which", "config", "change", "add", "delete", "stop", "restart", "point", "data", "row", "cache", "overview", "count", "event", "op", "ip", "port", "serial", "baud", "remark", "cycle", "search", "unit", "name", "tool", "topic", "mqtt", "udp", "influx", "web", "apikey", "url", "address"));
            //「how many devices are running now」问在跑的设备数量，与中文「当前有几个设备在采集」一致（配置总数仍归 system.info）
            addNone("system.status", 118, "Gateway runtime status",
                G(Gr("count"), Gr("gateway", "driver", "heartbeat", "collect", "device"), Gr("status", "running", "normal")),
                N("list", "which", "config", "change", "add", "delete", "stop", "restart", "point", "data", "row", "cache", "overview", "event", "op", "ip", "port", "serial", "baud", "remark", "cycle", "search", "unit", "name", "tool", "topic", "mqtt", "udp", "influx", "web", "apikey", "url", "address"));
            //「what is the current status of the gateway」：带疑问词（what/which）也要命中，但不接受带设备编号或配置词的问法
            addNone("system.status", 118, "Gateway runtime status",
                G(Gr("gateway"), Gr("status", "running", "normal")),
                N("list", "config", "change", "add", "delete", "stop", "restart", "point", "data", "row", "cache", "overview", "count", "event", "op", "ip", "port", "serial", "baud", "remark", "cycle", "search", "unit", "name", "tool", "topic", "mqtt", "udp", "influx", "web", "apikey", "url", "address", "device", "driver", "collect", "heartbeat"));
            //「what is the uptime of this gateway」「how long has it been running」
            addNone("system.status", 118, "Gateway uptime",
                G(Gr("uptime"), Gr("status", "running", "normal", "gateway", "device", "driver", "collect")),
                N("list", "config", "change", "add", "delete", "stop", "restart", "point", "data", "row", "cache", "overview", "count", "event", "op", "ip", "port", "serial", "baud", "remark", "cycle", "search", "unit", "name", "tool", "topic", "mqtt", "udp", "influx", "web", "apikey", "url", "address"));

            return rules;
        }

        static readonly List<RouteRule> RulesEn = BuildEn();

        static Dictionary<string, object> RouteEn(string question, int topK)
        {
            DateTime t0 = DateTime.Now;
            string n = NormalizeEn(question);
            string mt = TokenizeEn(n);
            string code = FindCodeEn(n);
            string address = FindAddress(n, code);
            bool known = HasKnown(n);
            bool isMcp = Has(mt, "mcp");

            Dictionary<string, Candidate> byTool = new Dictionary<string, Candidate>();
            foreach (RouteRule rule in RulesEn)
            {
                if (isMcp && !McpOnly.Contains(rule.Tool))
                {
                    continue;
                }
                if (rule.Dev && code == null)
                {
                    continue;
                }
                if (rule.NoDev && known)
                {
                    continue;
                }
                bool hit = true;
                foreach (string[] group in rule.All)
                {
                    if (!group.Any(k => Has(mt, k)))
                    {
                        hit = false;
                        break;
                    }
                }
                if (!hit)
                {
                    continue;
                }
                if (rule.None != null && rule.None.Any(k => Has(mt, k)))
                {
                    continue;
                }
                Candidate c;
                if (byTool.TryGetValue(rule.Tool, out c) == false)
                {
                    McpToolDef def = McpCatalog.Find(rule.Tool);
                    c = new Candidate
                    {
                        tool = rule.Tool,
                        title = def == null ? rule.Tool : (string.IsNullOrEmpty(def.titleEn) ? def.title : def.titleEn),
                        titleEn = def == null ? rule.Tool : def.titleEn,
                        kind = def == null ? "" : def.kind,
                        reasons = new List<string>()
                    };
                    byTool[rule.Tool] = c;
                }
                c.score += rule.Weight;
                if (!c.reasons.Contains(rule.Reason))
                {
                    c.reasons.Add(rule.Reason);
                }
            }

            List<Candidate> list = byTool.Values
                .OrderByDescending(x => x.score)
                .ThenBy(x => x.tool, StringComparer.Ordinal)
                .Take(Math.Max(1, topK))
                .ToList();
            if (list.Count == 0)
            {
                McpToolDef def = McpCatalog.Find("system.status");
                list.Add(new Candidate { tool = "system.status", title = def.titleEn, titleEn = def.titleEn, kind = def.kind, score = 0, reasons = new List<string> { "No rule matched, falling back to runtime status" } });
            }
            foreach (Candidate c in list)
            {
                c.arguments = ExtractEn(c.tool, n, mt, code, address);
            }

            return new Dictionary<string, object>
            {
                ["question"] = n,
                ["top1"] = list[0].tool,
                ["candidates"] = list,
                ["elapsedMs"] = (DateTime.Now - t0).TotalMilliseconds
            };
        }

        /* ---------------------------------------------------------------- 英文实体抽取 */

        /// <summary>英文句式里的设备编号：先取真实存在的编号，再取 device/code 显式声明，最后兜底泛匹配（跳过点位上下文里的地址）</summary>
        static string FindCodeEn(string n)
        {
            foreach (string code in KnownCodes())
            {
                if (n.IndexOf(code, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return code;
                }
            }
            Match m = Regex.Match(n, "\\b(?:device|drive|plc|station|meter|slave)\\s+([A-Za-z][A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*)", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return m.Groups[1].Value;
            }
            m = Regex.Match(n, "\\b(?:code|id|number)\\s+([A-Za-z][A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*)", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return m.Groups[1].Value;
            }
            m = Regex.Match(n, "\\b(?:code|id)\\s+([A-Za-z][A-Za-z0-9_-]{3,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return m.Groups[1].Value;
            }
            foreach (Match cand in CodeRe.Matches(n))
            {
                string before = cand.Index >= 28 ? n.Substring(cand.Index - 28, 28) : n.Substring(0, cand.Index);
                if (Regex.IsMatch(before.ToLowerInvariant(), "(point|points|tag|tags|address|addr|named|called)\\s*$"))
                {
                    continue;
                }
                return cand.Value;
            }
            return null;
        }

        static int? Num(string s)
        {
            int v;
            return int.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out v) ? v : (int?)null;
        }

        /// <summary>采集周期：5 seconds / 2000 ms / 1 minute / 直接给数字按毫秒处理</summary>
        static int? ReadMsEn(string n)
        {
            Match m = Regex.Match(n, "(?<![A-Za-z0-9_.])([0-9]{1,3})\\s*(?:minutes?|mins?)(?![a-z0-9])", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                int? v = Num(m.Groups[1].Value);
                return v.HasValue ? v.Value * 60000 : (int?)null;
            }
            m = Regex.Match(n, "(?<![A-Za-z0-9_.])([0-9]{2,6})\\s*(?:milliseconds?|msecs?|ms)(?![a-z0-9])", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return Num(m.Groups[1].Value);
            }
            m = Regex.Match(n, "(?<![A-Za-z0-9_.])([0-9]{1,3})\\s*(?:seconds?|secs?|s)(?![a-z0-9])", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                int? v = Num(m.Groups[1].Value);
                return v.HasValue ? v.Value * 1000 : (int?)null;
            }
            m = Regex.Match(n, "(?:to|as|at)\\s+([0-9]{3,6})(?![0-9])", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return Num(m.Groups[1].Value);
            }
            return null;
        }

        /// <summary>条数：the last 20 rows / recent 50 records / 100 most recent rows</summary>
        static int? ReadLimitEn(string n)
        {
            Match m = Regex.Match(n, "(?:last|latest|recent|newest|top)\\s+([0-9]{1,4})(?![0-9])", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return Num(m.Groups[1].Value);
            }
            m = Regex.Match(n, "([0-9]{1,4})\\s+(?:most\\s+)?(?:recent|latest|newest)\\s+([a-z]+)", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return Num(m.Groups[1].Value);
            }
            m = Regex.Match(n, "([0-9]{1,4})\\s+(?:rows?|records?|entries?|samples?)\\b", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                return Num(m.Groups[1].Value);
            }
            return null;
        }

        static Dictionary<string, object> ExtractEn(string tool, string n, string mt, string code, string address)
        {
            Dictionary<string, object> a = new Dictionary<string, object>();
            bool deviceTool = tool.StartsWith("device.", StringComparison.Ordinal) || tool.StartsWith("point.", StringComparison.Ordinal);
            if (deviceTool && tool != "point.search" && code != null)
            {
                a["code"] = code;
            }
            if ((tool == "point.update" || tool == "point.remove") && address != null)
            {
                a["address"] = address;
            }

            if (tool == "point.update")
            {
                Dictionary<string, object> changes = new Dictionary<string, object>();
                Match m;
                if (Has(mt, "unit"))
                {
                    m = Regex.Match(n, "(?:to|as|is|=)\\s+([A-Za-z0-9°/³μ%\\.\\-]{1,12})(?![A-Za-z0-9])\\s*$", RegexOptions.IgnoreCase);
                    if (m.Success)
                    {
                        changes["Unit"] = m.Groups[1].Value;
                    }
                }
                if (Has(mt, "range"))
                {
                    m = Regex.Match(n, "(?:to|at|is|=)\\s+([0-9]+(?:\\.[0-9]+)?)(?![0-9])", RegexOptions.IgnoreCase);
                    if (m.Success)
                    {
                        changes["Max"] = double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                    }
                }
                if (Has(mt, "decimals"))
                {
                    m = Regex.Match(n, "(?:to|with|is|=)\\s+([0-9]{1,2})\\s*(?:decimal|decimals|places|digits)", RegexOptions.IgnoreCase);
                    if (m.Success == false)
                    {
                        m = Regex.Match(n, "decimals?\\s*(?:to|is|=)\\s*([0-9]{1,2})", RegexOptions.IgnoreCase);
                    }
                    if (m.Success)
                    {
                        changes["Decimals"] = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                    }
                }
                if (Has(mt, "name"))
                {
                    m = Regex.Match(n, "(?:to|as|is|=)\\s+(.+?)\\s*$", RegexOptions.IgnoreCase);
                    if (m.Success)
                    {
                        changes["Name"] = m.Groups[1].Value.Trim();
                    }
                }
                if (changes.Count > 0)
                {
                    a["changes"] = changes;
                }
            }
            if (tool == "point.add")
            {
                Dictionary<string, object> p = new Dictionary<string, object>();
                string addr = address;
                Match m = Regex.Match(n, "(?:address|addr)\\s+([A-Za-z][A-Za-z0-9_.]*)", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    addr = m.Groups[1].Value;
                }
                if (addr != null)
                {
                    p["address"] = addr;
                }
                m = Regex.Match(n, "(?:named|called)\\s+([A-Za-z][A-Za-z0-9_]*)", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    p["name"] = m.Groups[1].Value;
                }
                m = Regex.Match(n, "unit\\s+(?:of\\s+|is\\s+|to\\s+)?([A-Za-z0-9°/³μ%\\.\\-]+)", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    p["unit"] = m.Groups[1].Value;
                }
                if (p.Count > 0)
                {
                    a["point"] = p;
                }
            }
            if (tool == "point.search")
            {
                string kw = FirstMatch(n, "(?:called|named)\\s+([A-Za-z][A-Za-z0-9_]*)")
                    ?? FirstMatch(n, "points?\\s+(?:related to|about|for|measuring)\\s+([A-Za-z][A-Za-z0-9_]*)")
                    ?? FirstMatch(n, "(?:related to|about|for)\\s+([A-Za-z][A-Za-z0-9_]*)\\s+points?")
                    ?? FirstMatch(n, "measures?\\s+([A-Za-z][A-Za-z0-9_]*)");
                if (kw != null)
                {
                    a["keyword"] = kw.Trim();
                }
                Match unit = Regex.Match(n, "unit\\s+(?:of\\s+|is\\s+)?([A-Za-z0-9°/³μ%\\.\\-]+)", RegexOptions.IgnoreCase);
                if (unit.Success)
                {
                    a["unit"] = unit.Groups[1].Value;
                }
                if (!a.ContainsKey("keyword"))
                {
                    string fallback = address;
                    if (fallback == null && code != null && !KnownCodes().Any(c => string.Equals(c, code, StringComparison.OrdinalIgnoreCase)))
                    {
                        fallback = code;
                    }
                    if (fallback != null)
                    {
                        a["keyword"] = fallback;
                    }
                }
            }
            if (tool == "drive.list")
            {
                Match m = Regex.Match(n, "(siemens|omron|mitsubishi|keyence|schneider|rockwell|beckhoff|modbus|opc|dlt645|iec104|canopen|bacnet|panasonic|haas|keyence|melsec|fins|s7|simulator)", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    a["keyword"] = m.Value;
                }
            }
            if (tool == "device.cycle.set")
            {
                int? ms = ReadMsEn(n);
                if (ms.HasValue)
                {
                    a["cycle_time"] = ms.Value;
                }
            }
            if (tool == "device.create")
            {
                //「a new device called TEST-X1」：called/named 后面就是设备编号（FindCodeEn 会把它当点位上下文跳过）
                if (code == null)
                {
                    string named = FirstMatch(n, "\\b(?:called|named)\\s+([A-Za-z][A-Za-z0-9_-]*)");
                    if (named != null)
                    {
                        a["code"] = named;
                    }
                }
                int? ms = ReadMsEn(n);
                if (ms.HasValue)
                {
                    a["cycle_time"] = ms.Value;
                }
                string[][] aliases = new string[][]
                {
                    new[] { "testsimulator", "TestSimulator" }, new[] { "simulator", "TestSimulator" },
                    new[] { "siemens", "Siemens_PLC_S7Net" }, new[] { "s7net", "Siemens_PLC_S7Net" },
                    new[] { "modbus", "ModBusRTU" }, new[] { "omron", "Omron_PLC_FinsTcp" },
                    new[] { "mitsubishi", "Mitsubishi_PLC_Melsec_Binary" }, new[] { "dlt645", "DLT645_2007" },
                    new[] { "keyence", "Keyence_PLC_MC_3E_Binary" }, new[] { "haas", "Haas_CNC_Serial" }
                };
                string lower = n.ToLowerInvariant();
                foreach (string[] pair in aliases)
                {
                    if (lower.IndexOf(pair[0], StringComparison.Ordinal) >= 0)
                    {
                        a["drive_type"] = pair[1];
                        break;
                    }
                }
            }
            if (tool == "device.update")
            {
                Dictionary<string, object> patch = new Dictionary<string, object>();
                Match ip = Regex.Match(n, "([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3})");
                if (ip.Success)
                {
                    patch["IP"] = ip.Value;
                }
                if (patch.ContainsKey("IP") == false && Has(mt, "port"))
                {
                    Match port = Regex.Match(n, "(?:to|as|is|=|:)\\s*([0-9]{2,5})(?![0-9])", RegexOptions.IgnoreCase);
                    if (port.Success)
                    {
                        patch["Port"] = int.Parse(port.Groups[1].Value, CultureInfo.InvariantCulture);
                    }
                }
                if (Has(mt, "baud"))
                {
                    Match baud = Regex.Match(n, "(?:to|as|is|=)\\s+([0-9]{4,7})(?![0-9])", RegexOptions.IgnoreCase);
                    if (baud.Success)
                    {
                        patch["BaudRate"] = int.Parse(baud.Groups[1].Value, CultureInfo.InvariantCulture);
                    }
                }
                Match com = Regex.Match(n, "(com[0-9]{1,2})", RegexOptions.IgnoreCase);
                if (com.Success)
                {
                    patch["PortName"] = com.Groups[1].Value.ToUpperInvariant();
                }
                if (Has(mt, "remark"))
                {
                    Match remark = Regex.Match(n, "(?:to|as|is|=)\\s+(.+?)\\s*$", RegexOptions.IgnoreCase);
                    if (remark.Success)
                    {
                        patch["ReMark"] = remark.Groups[1].Value.Trim();
                    }
                }
                if (patch.Count > 0)
                {
                    a["patch"] = patch;
                }
            }
            if (tool == "device.list")
            {
                if ((Has(mt, "running") || Has(mt, "online") || Has(mt, "active")) && !Has(mt, "stopped") && !Has(mt, "not"))
                {
                    a["running_only"] = true;
                }
                Match m = Regex.Match(n, "us(?:e|es|ing)\\s+(?:the\\s+)?([A-Za-z][A-Za-z0-9_]+)\\s+protocol", RegexOptions.IgnoreCase);
                if (m.Success == false)
                {
                    m = Regex.Match(n, "(?:with|using)\\s+(?:the\\s+)?([A-Za-z][A-Za-z0-9_]+)\\s+protocol", RegexOptions.IgnoreCase);
                }
                if (m.Success)
                {
                    a["drive_type"] = m.Groups[1].Value;
                }
            }
            if (tool == "data.recent")
            {
                int? limit = ReadLimitEn(n);
                if (limit.HasValue)
                {
                    a["limit"] = limit.Value;
                }
                if (code != null)
                {
                    a["code"] = code;
                }
                Match m = Regex.Match(n, "(temperature|pressure|flow|level|power|energy|voltage|rpm|speed|humidity)", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    a["search"] = m.Groups[1].Value.ToLowerInvariant();
                }
                if (Has(mt, "unsent"))
                {
                    a["unsent"] = true;
                }
            }
            if (tool == "data.summary" && code != null)
            {
                a["code"] = code;
            }
            if (tool == "events.list")
            {
                if (HasAnyEn(mt, "error"))
                {
                    a["level"] = "error";
                }
                else if (HasAnyEn(mt, "alarm", "warn"))
                {
                    a["level"] = "warn";
                }
                int? limit = ReadLimitEn(n);
                if (limit.HasValue)
                {
                    a["limit"] = limit.Value;
                }
            }
            if (tool == "cache.clear")
            {
                a["scope"] = HasAnyEn(mt, "unsent", "pending", "old") ? "oldest_unsent" : "sended";
                Match count = Regex.Match(n, "([0-9]{1,5})\\s*(?:oldest|unsent|unreported|rows?|records?)", RegexOptions.IgnoreCase);
                if (count.Success)
                {
                    a["count"] = int.Parse(count.Groups[1].Value, CultureInfo.InvariantCulture);
                }
            }
            if (tool == "mqtt.set" || tool == "influx.set" || tool == "udp.set" || tool == "web.set" || tool == "config.update" || tool == "mcp.start")
            {
                Dictionary<string, object> sem = ConfigSemanticsEn(mt, n);
                if (tool == "config.update")
                {
                    Dictionary<string, object> patch = new Dictionary<string, object>();
                    foreach (KeyValuePair<string, object> kv in sem)
                    {
                        string field = ConfigField(kv.Key, mt);
                        if (field != null)
                        {
                            patch[field] = kv.Value;
                        }
                    }
                    if (patch.Count > 0)
                    {
                        a["patch"] = patch;
                    }
                }
                else
                {
                    foreach (KeyValuePair<string, object> kv in sem)
                    {
                        string p = ToolParam(tool, kv.Key);
                        if (p != null)
                        {
                            a[p] = kv.Value;
                        }
                    }
                }
            }
            if (tool == "assistant.route")
            {
                a["question"] = n;
            }
            return a;
        }

        static bool HasAnyEn(string mt, params string[] tokens)
        {
            foreach (string t in tokens)
            {
                if (Has(mt, t))
                {
                    return true;
                }
            }
            return false;
        }

        /// <summary>英文配置意图 -> 语义键，再按目标工具的参数名输出（与中文 ConfigSemantics 同一套语义键）</summary>
        /// <summary>取「关键词后面（允许隔着若干词）跟着的值」：先试紧邻写法，再试「关键词 ... to 值」写法</summary>
        static string GrabAfter(string n, string[] words, int min)
        {
            foreach (string w in words)
            {
                Match m = Regex.Match(n, "\\b" + w + "\\s+([A-Za-z0-9_\\-/.]{" + min + ",})", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    return m.Groups[1].Value;
                }
                m = Regex.Match(n, "\\b" + w + "\\b.{0,60}?(?:\\b(?:to|is|as)\\b|[=:])\\s*([A-Za-z0-9_\\-/.]{" + min + ",})", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    return m.Groups[1].Value;
                }
            }
            return null;
        }

        static Dictionary<string, object> ConfigSemanticsEn(string mt, string n)
        {
            Dictionary<string, object> s = new Dictionary<string, object>();
            if (HasAnyEn(mt, "start", "enable", "activate", "open", "resume", "launch", "begin"))
            {
                s["enable"] = true;
            }
            if (HasAnyEn(mt, "stop", "disable", "close", "pause", "suspend", "terminate", "off", "deactivate", "shutdown"))
            {
                s["enable"] = false;
            }
            string v;
            v = GrabAfter(n, new string[] { "report topic", "topic" }, 3);
            if (v != null)
            {
                s["topic"] = v;
            }
            v = GrabAfter(n, new string[] { "client id", "clientid", "client" }, 4);
            if (v != null)
            {
                s["client_id"] = v;
            }
            v = GrabAfter(n, new string[] { "user name", "username", "user", "account", "login" }, 3);
            if (v != null)
            {
                s["user"] = v;
            }
            v = GrabAfter(n, new string[] { "password", "passwd", "psw" }, 3);
            if (v != null)
            {
                s["password"] = v;
            }
            v = GrabAfter(n, new string[] { "organization", "org" }, 3);
            if (v != null)
            {
                s["org"] = v;
            }
            v = GrabAfter(n, new string[] { "bucket" }, 3);
            if (v != null)
            {
                s["bucket"] = v;
            }
            v = GrabAfter(n, new string[] { "token" }, 6);
            if (v != null)
            {
                s["token"] = v;
            }
            v = GrabAfter(n, new string[] { "api key", "apikey", "api_key", "access key", "authentication key", "auth key", "secret" }, 6);
            if (v != null)
            {
                s["api_key"] = v;
            }
            Match m;
            if (HasAnyEn(mt, "apikey", "auth") && HasAnyEn(mt, "clear", "delete", "remove", "disable", "drop", "off", "stop", "none"))
            {
                s["clear_api_key"] = true;
            }
            m = Regex.Match(n, "https?://[A-Za-z0-9._\\-/:?#&%]+", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["url"] = m.Value;
            }
            m = Regex.Match(n, "([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3})");
            if (m.Success && !s.ContainsKey("url"))
            {
                s["ip"] = m.Value;
            }
            m = Regex.Match(n, "port\\s*(?:number)?\\s*(?:to|is|=|:)?\\s*([0-9]{2,5})(?![0-9])", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                int port = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                if (Has(mt, "mcp"))
                {
                    s["mcp_port"] = port;
                }
                else if (HasAnyEn(mt, "udp", "discovery"))
                {
                    s["udp_port"] = port;
                }
                else if (HasAnyEn(mt, "mqtt", "broker", "report"))
                {
                    s["mqtt_port"] = port;
                }
            }
            m = Regex.Match(n, "path\\s*(?:to|is|=|:)?\\s*(/[A-Za-z0-9_\\-/]{1,})", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                s["path"] = m.Groups[1].Value;
            }
            if (s.ContainsKey("ip") && HasAnyEn(mt, "mqtt", "broker"))
            {
                s["server"] = s["ip"];
                s.Remove("ip");
            }
            return s;
        }
    }
}
