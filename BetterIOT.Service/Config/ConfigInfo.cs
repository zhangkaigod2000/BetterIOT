using System;
using System.Collections.Generic;
using System.Text;
using System.Text.Json;

namespace BetterIOT.Service.Config
{
    public class ConfigInfo
    {
        const string CardInfoFileName = "Config.json";
        /// <summary>
        /// 是否启用mqtt
        /// </summary>
        public bool MQTTEnable { get; set; } = false;
        public string ClientId { get; set; }
        public string MQTTerver { get; set; }
        public int MQTTPort { get; set; }
        public string MQTTUsr { get; set; }
        public string MQTTPsw { get; set; }
        public string Topic_IOTDATA { get; set; }

        /// <summary>
        /// 是否启用 InfluxDB 落库（订阅 MQTT 的 Topic_IOTDATA 后写入时序库）
        /// </summary>
        public bool InfluxEnable { get; set; } = false;
        public string InfluxUrl { get; set; }
        public string InfluxToken { get; set; }
        public string InfluxOrg { get; set; }
        public string InfluxBucket { get; set; }

        /// <summary>
        /// 是否启用 UDP 网络发现服务
        /// </summary>
        public bool UdpEnable { get; set; } = false;

        /// <summary>
        /// UDP 网络发现监听端口。1024 以下为特权端口（Linux 需要 root），
        /// 因此默认 0 表示不启用，由部署环境显式指定。
        /// </summary>
        public int UdpListenPort { get; set; } = 0;

        /// <summary>
        /// Web 配置管理端监听地址
        /// </summary>
        public string WebUrl { get; set; } = "http://127.0.0.1:5080";

        /// <summary>
        /// Web 配置管理端的访问密钥（X-API-Key）。
        /// 为空表示不校验（仅适合监听 127.0.0.1 的本地调试）；
        /// 当 WebUrl 绑定到 0.0.0.0 等对外地址时必须设置，否则任何人都能改配置、启停驱动，
        /// 并能通过 /api/config 读到 MQTT 密码与 InfluxDB token。
        /// </summary>
        public string WebApiKey { get; set; } = "";

        public static string GetConfigPath()
        {
            return AppDomain.CurrentDomain.BaseDirectory + "/" + CardInfoFileName;
        }

        /// <summary>
        /// 读取配置，文件缺失或损坏时返回默认值，避免主程序空引用崩溃
        /// </summary>
        public static ConfigInfo ReadConfig()
        {
            string path = GetConfigPath();
            if (System.IO.File.Exists(path) == false)
            {
                return new ConfigInfo();
            }
            try
            {
                string strTmp = System.IO.File.ReadAllText(path);
                ConfigInfo configData = JsonSerializer.Deserialize<ConfigInfo>(strTmp);
                return configData ?? new ConfigInfo();
            }
            catch
            {
                return new ConfigInfo();
            }
        }

        public static void WriteConfigData(ConfigInfo configData)
        {
            try
            {
                string path = GetConfigPath();
                if (System.IO.File.Exists(path) == true)
                {
                    System.IO.File.Delete(path);
                }
                string json = JsonSerializer.Serialize(configData);
                System.IO.File.WriteAllText(path, json);
            }
            catch { }
        }
    }
}
