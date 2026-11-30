using BetterIOT.Common;
using BetterIOT.Common.Base;
using HslCommunication;
using HslCommunication.Core;
using System;
using System.Collections.Generic;

namespace BetterIOT.Hsl.Template
{
    /// <summary>
    /// 基于 HslCommunication 的网络设备驱动模板。
    ///
    /// 采集循环、连接失败重试、采集异常后重新建立链路、可取消的周期等待、配置文件解析保护
    /// 统一由 <see cref="IDrive{T}"/> 提供，这里只实现与读写设备相关的部分。
    /// 之前模板自己写了一份循环：设备掉线后不会重连、停机要等满一个周期、读取失败还会把默认值当数据上报。
    /// </summary>
    public abstract class NetworkDeviceBaseTemplate<T> : IDrive<T> where T : NetworkDeviceConfigBase
    {
        protected IReadWriteNet NetworkDevice = null;

        /// <summary>
        /// 采集数据的方法
        /// </summary>
        public override IEnumerable<IOTData> GetData()
        {
            List<IOTData> iOTs = new List<IOTData>();

            if (DriveConfig == null || DriveConfig.Results == null)
            {
                Console.WriteLine($"[{DriveConfig?.DriveCode}] 配置中没有 Results 点位列表，本轮不采集");
                return iOTs;
            }

            foreach (NetworkDeviceResult result in DriveConfig.Results)
            {
                if (result == null || string.IsNullOrEmpty(result.DB))
                {
                    continue;
                }

                try
                {
                    string sResult;
                    OperateResult read;
                    string dataType = string.IsNullOrEmpty(result.DataType) ? "" : result.DataType.ToUpper();
                    //Format 为空时按默认格式输出，避免 ToString(null) 抛异常
                    string format = string.IsNullOrEmpty(result.Format) ? null : result.Format;

                    switch (dataType)
                    {
                        case "BOOL":
                            read = NetworkDevice.ReadBool(result.DB);
                            sResult = ((OperateResult<bool>)read).Content.ToString();
                            break;
                        case "STRING":
                            int len = result.Len <= 0 ? 1 : result.Len;
                            read = NetworkDevice.ReadString(result.DB, Convert.ToUInt16(len));
                            sResult = ((OperateResult<string>)read).Content;
                            break;
                        case "INT":
                            read = NetworkDevice.ReadInt32(result.DB);
                            sResult = ((OperateResult<int>)read).Content.ToString();
                            break;
                        case "FLOAT":
                            read = NetworkDevice.ReadFloat(result.DB);
                            sResult = FormatNumber(((OperateResult<float>)read).Content, format);
                            break;
                        case "DOUBLE":
                            read = NetworkDevice.ReadDouble(result.DB);
                            sResult = FormatNumber(((OperateResult<double>)read).Content, format);
                            break;
                        case "SHORT":
                            read = NetworkDevice.ReadInt16(result.DB);
                            sResult = ((OperateResult<short>)read).Content.ToString();
                            break;
                        case "USHORT":
                            read = NetworkDevice.ReadUInt16(result.DB);
                            sResult = ((OperateResult<ushort>)read).Content.ToString();
                            break;
                        case "UINT":
                            read = NetworkDevice.ReadUInt32(result.DB);
                            sResult = ((OperateResult<uint>)read).Content.ToString();
                            break;
                        case "LONG":
                            read = NetworkDevice.ReadInt64(result.DB);
                            sResult = ((OperateResult<long>)read).Content.ToString();
                            break;
                        case "ULONG":
                            read = NetworkDevice.ReadUInt64(result.DB);
                            sResult = ((OperateResult<ulong>)read).Content.ToString();
                            break;
                        default:
                            read = NetworkDevice.ReadString(result.DB, 1);
                            sResult = ((OperateResult<string>)read).Content;
                            break;
                    }

                    //读取失败时 HslCommunication 返回的是默认值（0 或空串），
                    //不判断 IsSuccess 就会把"读不到"当成真实数据上报
                    if (read.IsSuccess == false)
                    {
                        Console.WriteLine($"[{DriveConfig.DriveCode}] 读取 {result.DB} 失败: {read.ErrorCode} {read.Message}");
                        continue;
                    }

                    iOTs.Add(new IOTData
                    {
                        DataCode = result.Address,
                        DataValue = sResult,
                        DataName = result.Name,
                        DriveCode = DriveConfig.DriveCode,
                        DriveType = DriveConfig.DriveType,
                        GTime = DateTime.Now,
                        Unit = result.Unit
                    });
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[{DriveConfig.DriveCode}] 点位 {result.DB} 处理异常: {ex.Message}");
                }
            }
            return iOTs;
        }

        static string FormatNumber(double value, string format)
        {
            if (string.IsNullOrEmpty(format))
            {
                return value.ToString();
            }
            try
            {
                return value.ToString(format);
            }
            catch
            {
                return value.ToString();
            }
        }
    }
}
