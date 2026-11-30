using BetterIOT.Common;
using BetterIOT.Common.Base;
using System;
using System.Collections.Generic;

namespace TestDrive
{
    /// <summary>
    /// 模拟驱动的配置，用于在没有真实设备时验证整条业务流程
    /// </summary>
    public class SimConfig : ConfigBase
    {
        public IEnumerable<SimTag> Tags { get; set; }
    }

    public class SimTag
    {
        public string Name { get; set; }
        public string Address { get; set; }
        public string Unit { get; set; }
        public double Min { get; set; }
        public double Max { get; set; }
        public int Decimals { get; set; } = 2;
    }

    /// <summary>
    /// 模拟采集驱动：按配置周期性产生随机数值，走标准 IDrive 流程（读配置→采集→总线发布）
    /// </summary>
    public class SimDrive : IDrive<SimConfig>
    {
        static readonly Random rnd = new Random();

        public override void DeviceConn(SimConfig config)
        {
            Console.WriteLine($"[TestDrive] 模拟驱动已连接, 设备={config.DriveCode}, 点位数={new List<SimTag>(config.Tags ?? new List<SimTag>()).Count}");
        }

        public override IEnumerable<IOTData> GetData()
        {
            List<IOTData> list = new List<IOTData>();
            if (DriveConfig?.Tags == null)
            {
                return list;
            }
            foreach (SimTag tag in DriveConfig.Tags)
            {
                double v = rnd.NextDouble() * (tag.Max - tag.Min) + tag.Min;
                list.Add(new IOTData
                {
                    DriveCode = DriveConfig.DriveCode,
                    DriveType = DriveConfig.DriveType,
                    DataCode = tag.Address,
                    DataName = tag.Name,
                    DataValue = v.ToString("F" + Math.Max(0, Math.Min(6, tag.Decimals))),
                    Unit = tag.Unit,
                    GTime = DateTime.Now,
                    Sended = false
                });
            }
            return list;
        }

        public override void DeviceDiscnn()
        {
            Console.WriteLine("[TestDrive] 模拟驱动已断开");
        }
    }

    class Program
    {
        static void Main(string[] args)
        {
            if (args.Length < 1)
            {
                Console.WriteLine("用法: TestDrive.dll <驱动配置json路径>");
                return;
            }
            SimDrive drive = new SimDrive();
            drive.Start(args[0]);
        }
    }
}
