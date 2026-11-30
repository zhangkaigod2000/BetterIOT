using Jint;
using Jint.Native;
using System;
using System.Collections.Generic;
using System.Text;

namespace BetterIOT.Common.Func
{
    public class CustomFormulas
    {
        Jint.Engine js = new Engine();

        /// <summary>
        /// 用来取回算式结果的临时变量名，避免与算式里可能出现的变量冲突
        /// </summary>
        const string ResultVar = "__betteriot_formula_result";

        public CustomFormulas()
        {

        }
        /// <summary>
        /// 自定义公式运算
        /// </summary>
        /// <param name="strFormulas">自定义的算式字符串</param>
        /// <returns>运算结果</returns>
        public string Computing(string strFormulas)
        {
            string strResult = "";
            if (string.IsNullOrWhiteSpace(strFormulas))
            {
                return strResult;
            }
            try
            {

                //////////临时处理//////////
                strFormulas = strFormulas.Replace("-*", "*");

                //原来写成 Execute(表达式).Invoke("jsfun")：只有脚本自己定义了 jsfun 函数时才有返回值，
                //普通算式（如 "12*0.1+1"）必然抛异常并被吞掉，结果永远是空串。
                js.Execute("var " + ResultVar + " = (" + strFormulas + ");");
                JsValue value = js.GetValue(ResultVar);
                if (value == null || value.IsUndefined() || value.IsNull())
                {
                    //兼容在算式里定义 jsfun() 的写法
                    value = js.Invoke("jsfun");
                }
                if (value == null || value.IsUndefined() || value.IsNull())
                {
                    return strResult;
                }
                strResult = value.ToString();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"公式计算失败 [{strFormulas}]: {ex.Message}");
            }

            return strResult;
        }
    }
}
