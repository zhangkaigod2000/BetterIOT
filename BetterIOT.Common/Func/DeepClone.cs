using System;
using System.Collections.Generic;
using System.Text.Json;

namespace BetterIOT.Common.Func
{
    public class DeepClone
    {
        /// <summary>
        /// 深拷贝。net8 起 BinaryFormatter 已废弃，改用 JSON 往返实现
        /// </summary>
        public static List<T> Clone<T>(object List)
        {
            string json = JsonSerializer.Serialize(List);
            return JsonSerializer.Deserialize<List<T>>(json);
        }
    }
}
