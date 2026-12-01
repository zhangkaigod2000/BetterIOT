using BetterIOT.Common;
using LiteDB;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace BetterIOT.Service.LocalDB
{
    /// <summary>
    /// 本地缓存库（iot.db）的唯一访问入口，由宿主作为单例创建。
    ///
    /// 这里解决两个实际问题：
    /// 1) 路径：原来用相对路径 "iot.db"，LiteDB 按进程的当前工作目录解析。从其它目录启动服务时
    ///    会在别处新建缓存库（表现为"数据不上报"），以 Windows 服务方式启动时目录不可写会直接失败。
    /// 2) 性能：原来每条总线消息、每个上报周期都 new LiteDatabase 开关一次数据库文件，
    ///    点位多时这是采集链路上最大的额外开销。这里复用同一个实例。
    ///
    /// LiteDatabase 本身不是线程安全的，所有访问都必须在 SyncRoot 内进行。
    /// </summary>
    public sealed class IotDb : IDisposable
    {
        /// <summary>
        /// 数据库访问锁（写入、上报、清理共用）
        /// </summary>
        public static readonly object SyncRoot = new object();

        private readonly LiteDatabase db;
        private readonly ILiteCollection<IOTData> col;

        public IotDb()
        {
            string file = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "iot.db");
            try
            {
                db = new LiteDatabase(file);
            }
            catch (Exception ex)
            {
                throw new InvalidOperationException($"无法打开本地缓存库 {file}：{ex.Message}", ex);
            }

            col = db.GetCollection<IOTData>();
            //上报与清理都按 Sended 过滤，启动时建一次索引即可
            col.EnsureIndex(x => x.Sended);
        }

        /// <summary>
        /// 批量写入采集数据
        /// </summary>
        public int Insert(IEnumerable<IOTData> datas)
        {
            if (datas == null)
            {
                return 0;
            }
            return col.Insert(datas);
        }

        /// <summary>
        /// 取出一批未上报的数据（最多 max 条）
        /// </summary>
        public List<IOTData> TakeUnsent(int max)
        {
            return col.Find(x => x.Sended == false, 0, max).ToList();
        }

        /// <summary>
        /// 标记为已上报。
        /// 必须先把实体上的 Sended 置为 true 再回写，否则 Update 会把 Sended=false 原样写回去，
        /// 同一批数据会被无限重复上报。
        /// </summary>
        public int MarkSended(IEnumerable<IOTData> rows)
        {
            if (rows == null)
            {
                return 0;
            }
            foreach (IOTData row in rows)
            {
                row.Sended = true;
            }
            return col.Update(rows);
        }

        /// <summary>
        /// 查询最近的数据行（供 Web 配置端的「数据与告警」页面使用）。
        /// 取一个固定的时间窗口后在内存里过滤：配置端只需要看最近若干条，
        /// 这样不必为搜索条件再建索引，也不会因为一次全表扫描把缓存库锁住太久。
        /// </summary>
        public List<IOTData> Recent(int limit, string driveCode, string search, bool? unsent)
        {
            const int Window = 2000;
            if (limit < 1)
            {
                limit = 1;
            }
            if (limit > Window)
            {
                limit = Window;
            }
            //LiteDB 5 的排序通过 Query.All(orderBy 表达式, 方向) 指定，方向 -1 为倒序。
            //写成 "GTime DESC" 会在 BsonExpression 解析阶段抛 Unexpected token `DESC`。
            List<IOTData> rows = col.Find(Query.All("GTime", -1), 0, Window).ToList();

            IEnumerable<IOTData> result = rows;
            if (string.IsNullOrEmpty(driveCode) == false)
            {
                result = result.Where(n => n.DriveCode == driveCode);
            }
            if (string.IsNullOrEmpty(search) == false)
            {
                result = result.Where(n => (n.DataName ?? "").IndexOf(search, StringComparison.OrdinalIgnoreCase) >= 0
                    || (n.DataCode ?? "").IndexOf(search, StringComparison.OrdinalIgnoreCase) >= 0);
            }
            if (unsent.HasValue == true)
            {
                //参数名是 unsent：unsent=true 表示只看未上报的行，因此与 Sended 相反。
                result = result.Where(n => n.Sended != unsent.Value);
            }
            return result.Take(limit).ToList();
        }

        public long CountAll()
        {
            return col.Count();
        }

        public long CountUnsent()
        {
            return col.Count(x => x.Sended == false);
        }

        /// <summary>
        /// 按设备统计缓存行数。
        ///
        /// 设备清单从最近 WINDOW 行里取（缓存库没有 DriveCode 索引，全表 distinct 代价高），
        /// 但 Rows / Unsent 用 Count 精确统计，不会因为窗口截断而少算。
        /// </summary>
        public List<DriveStat> StatsByDrive()
        {
            const int Window = 3000;
            List<IOTData> recent = col.Find(Query.All("GTime", -1), 0, Window).ToList();
            List<DriveStat> list = new List<DriveStat>();
            foreach (IGrouping<string, IOTData> g in recent.GroupBy(x => x.DriveCode))
            {
                string code = g.Key;
                list.Add(new DriveStat
                {
                    DriveCode = code,
                    Rows = col.Count(x => x.DriveCode == code),
                    Unsent = col.Count(x => x.DriveCode == code && x.Sended == false),
                    LastTime = g.Max(x => x.GTime)
                });
            }
            return list.OrderByDescending(n => n.LastTime).ToList();
        }

        /// <summary>
        /// 单台设备的缓存统计
        /// </summary>
        public DriveStat StatFor(string driveCode)
        {
            if (string.IsNullOrEmpty(driveCode))
            {
                return null;
            }
            List<IOTData> recent = col.Find(Query.All("GTime", -1), 0, 2000).ToList()
                .Where(n => n.DriveCode == driveCode).ToList();
            DriveStat stat = new DriveStat
            {
                DriveCode = driveCode,
                Rows = col.Count(x => x.DriveCode == driveCode),
                Unsent = col.Count(x => x.DriveCode == driveCode && x.Sended == false)
            };
            if (recent.Count > 0)
            {
                stat.LastTime = recent[0].GTime;
                stat.LatestValue = recent[0].DataValue;
                stat.LatestName = recent[0].DataName;
            }
            return stat;
        }

        public sealed class DriveStat
        {
            public string DriveCode { get; set; }
            public long Rows { get; set; }
            public long Unsent { get; set; }
            public DateTime LastTime { get; set; }
            public string LatestValue { get; set; }
            public string LatestName { get; set; }
        }

        /// <summary>
        /// 删除已上报的数据
        /// </summary>
        public int DeleteSended()
        {
            return col.DeleteMany(x => x.Sended == true);
        }

        /// <summary>
        /// 缓存超限时按时间顺序丢弃最旧的数据，避免长期断网时磁盘无限增长
        /// </summary>
        public int DeleteOldestUnsent(int count)
        {
            if (count < 1)
            {
                return 0;
            }
            //按时间正序扫描一个窗口，在内存里挑出未上报的最旧若干条。
            //Query.All(表达式, 方向) 是 LiteDB 5 的排序入口；原来的 Query.All("Sended = false")
            //会被当作 OrderBy 解析，过滤条件实际上并没有生效。
            const int Window = 5000;
            List<IOTData> oldest = col.Find(Query.All("GTime", 1), 0, Window)
                .Where(n => n.Sended == false)
                .Take(count)
                .ToList();
            int deleted = 0;
            foreach (IOTData row in oldest)
            {
                if (col.Delete(row.ID))
                {
                    deleted++;
                }
            }
            return deleted;
        }

        public void Dispose()
        {
            db?.Dispose();
        }
    }
}
