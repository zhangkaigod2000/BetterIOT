namespace BetterIOT.Service.Web
{
    /// <summary>
    /// Web 配置管理端的极简配置页面（单文件，无外部依赖）
    /// </summary>
    public static class ConfigApiHtml
    {
        public const string Page = """
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BetterIOT 边缘网关 · 配置管理</title>
<style>
:root{--bg:#0f1418;--card:#161d23;--line:#243039;--fg:#e6edf3;--dim:#8b98a5;--ok:#3fb950;--acc:#2f81f7;--err:#f85149}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 "Segoe UI",system-ui,"Microsoft YaHei",sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:24px 20px 60px}
h1{font-size:20px;margin:0 0 4px}
.sub{color:var(--dim);margin-bottom:22px;font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px;margin-bottom:18px}
.card h2{font-size:15px;margin:0 0 14px;display:flex;justify-content:space-between;align-items:center;gap:10px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}
label{display:block;font-size:12px;color:var(--dim);margin-bottom:4px}
input,select{width:100%;padding:7px 9px;background:#0d1117;border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:13px}
input[type=checkbox]{width:auto}
button{padding:7px 13px;border:1px solid var(--line);border-radius:6px;background:#0d1117;color:var(--fg);cursor:pointer;font-size:13px}
button.primary{background:var(--acc);border-color:var(--acc);color:#fff}
button:hover{border-color:var(--acc)}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left}
th{color:var(--dim);font-weight:500;font-size:12px}
.tag{display:inline-block;padding:2px 8px;border-radius:20px;font-size:12px}
.on{background:rgba(63,185,80,.15);color:var(--ok)}
.off{background:rgba(139,152,165,.15);color:var(--dim)}
.msg{margin-top:10px;font-size:13px;min-height:18px}
.err{color:var(--err)}.ok{color:var(--ok)}
.row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
</style>
</head>
<body>
<div class="wrap">
  <h1>BetterIOT 边缘网关</h1>
  <div class="sub" id="statusLine">加载中…</div>

  <div class="card">
    <h2><span>主配置 Config.json</span><button class="primary" onclick="saveConfig()">保存</button></h2>
    <div class="grid" id="cfg"></div>
    <div class="msg" id="cfgMsg"></div>
  </div>

  <div class="card">
    <h2><span>设备与驱动</span><button onclick="loadAll()">刷新</button></h2>
    <table>
      <thead><tr><th>设备编号</th><th>驱动类型</th><th>描述</th><th>周期 ms</th><th>状态</th><th>操作</th></tr></thead>
      <tbody id="devs"></tbody>
    </table>
  </div>

  <div class="card">
    <h2><span>新增 / 修改设备配置</span></h2>
    <div class="grid">
      <div><label>设备编号（配置文件名）</label><input id="d_code"></div>
      <div><label>驱动类型</label><select id="d_type"></select></div>
      <div><label>描述</label><input id="d_remark"></div>
      <div><label>采集周期 ms</label><input id="d_cycle" value="1000"></div>
    </div>
    <div class="row" style="margin-top:12px"><button class="primary" onclick="saveDevice()">保存并启动</button><span class="msg" id="devMsg"></span></div>
  </div>
</div>

<script>
var cfgFields=[
 ['MQTTEnable','启用 MQTT','bool'],
 ['MQTTerver','MQTT 服务器','text'],
 ['MQTTPort','MQTT 端口','number'],
 ['ClientId','Client ID','text'],
 ['Topic_IOTDATA','数据上报主题','text'],
 ['MQTTUsr','MQTT 用户','text'],
 ['MQTTPsw','MQTT 密码','text'],
 ['InfluxEnable','启用 InfluxDB 落库','bool'],
 ['InfluxUrl','InfluxDB URL','text'],
 ['InfluxOrg','Influx Org','text'],
 ['InfluxBucket','Influx Bucket','text'],
 ['InfluxToken','Influx Token','text'],
 ['UdpEnable','启用 UDP 网络发现','bool'],
 ['UdpListenPort','UDP 监听端口（0=禁用）','number'],
 ['WebUrl','Web 配置端监听地址','text']
];
var cfg={};
var apiKey='';
function el(i){return document.getElementById(i)}
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}

//服务配置了 WebApiKey 时，所有接口都要带 X-API-Key
async function fetchApi(path,opts){
  opts=opts||{};
  opts.headers=opts.headers||{};
  if(apiKey){opts.headers['X-API-Key']=apiKey;}
  return await fetch(path,opts);
}

function setApiKey(){
  apiKey=el('api_key').value.trim();
  loadAll();
}

function buildCfg(){
  var h='';
  cfgFields.forEach(function(f){
    var v=cfg[f[0]];
    if(f[2]==='bool'){
      h+='<div><label>'+f[1]+'</label><input type="checkbox" id="c_'+f[0]+'"'+(v?' checked':'')+'></div>';
    }else{
      h+='<div><label>'+f[1]+'</label><input id="c_'+f[0]+'" value="'+esc(v)+'"></div>';
    }
  });
  el('cfg').innerHTML=h;
}

async function loadConfig(){
  cfg=await (await fetch('/api/config')).json();
  buildCfg();
}

async function saveConfig(){
  var out={};
  cfgFields.forEach(function(f){
    var node=el('c_'+f[0]);
    out[f[0]] = f[2]==='bool' ? node.checked : (f[2]==='number' ? Number(node.value||0) : node.value);
  });
  var r=await fetch('/api/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(out)});
  var j=await r.json();
  var m=el('cfgMsg');
  m.textContent = j.error ? ('保存失败: '+j.error) : (j.note||'已保存');
  m.className='msg '+(j.error?'err':'ok');
  if(j.config){cfg=j.config;buildCfg();}
  loadStatus();
}

async function loadDrives(){
  var list=await (await fetch('/api/drives')).json();
  el('d_type').innerHTML=list.map(function(d){
    return '<option value="'+esc(d.DriveType)+'">'+esc(d.DriveBrand)+' / '+esc(d.DriveName)+'</option>';
  }).join('');
}

async function loadDevices(){
  var list=await (await fetch('/api/devices')).json();
  if(!list.length){
    el('devs').innerHTML='<tr><td colspan="6" style="color:#8b98a5">DriveConfig 目录下没有设备配置</td></tr>';
    return;
  }
  el('devs').innerHTML=list.map(function(d){
    var code=esc(d.DriveCode);
    var st=d.Running?'<span class="tag on">运行中</span>':'<span class="tag off">未运行</span>';
    if(d.LastSeen){st+=' <span style="color:#8b98a5;font-size:12px">'+esc(d.LastSeen)+'</span>';}
    return '<tr><td>'+code+'</td><td>'+esc(d.DriveType)+'</td><td>'+esc(d.ReMark)+'</td><td>'+d.CycleTime+'</td><td>'+st+
      '</td><td class="row"><button data-act="start" data-code="'+code+'">启动</button>'+
      '<button data-act="stop" data-code="'+code+'">停止</button>'+
      '<button data-act="edit" data-code="'+code+'">编辑</button>'+
      '<button data-act="del" data-code="'+code+'">删除</button></td></tr>';
  }).join('');
}

async function ctrl(code,op){
  var r=await fetch('/api/devices/'+encodeURIComponent(code)+'/'+op,{method:'POST'});
  if(!r.ok){alert(op+' 失败: '+r.status);}
  loadAll();
}

async function del(code){
  if(!confirm('删除设备配置 '+code+' ？'))return;
  await fetch('/api/devices/'+encodeURIComponent(code),{method:'DELETE'});
  loadAll();
}

async function edit(code){
  var j=await (await fetch('/api/devices/'+encodeURIComponent(code))).json();
  if(j.error){alert(j.error);return;}
  el('d_code').value=j.DriveCode||code;
  el('d_type').value=j.DriveType;
  el('d_remark').value=j.ReMark||'';
  el('d_cycle').value=j.CycleTime||1000;
}

async function saveDevice(){
  var m=el('devMsg');
  var code=el('d_code').value.trim();
  if(!code){m.textContent='设备编号不能为空';m.className='msg err';return;}
  var body={DriveCode:code,DriveType:el('d_type').value,ReMark:el('d_remark').value,CycleTime:Number(el('d_cycle').value||1000)};
  var r=await fetch('/api/devices/'+encodeURIComponent(code),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  var j=await r.json();
  m.textContent=j.error?('保存失败: '+j.error):'已保存'+(j.started?' 并启动驱动':'（驱动启动失败，请检查 DriveList 与驱动目录）');
  m.className='msg '+(j.error?'err':'ok');
  loadAll();
}

async function loadStatus(){
  var s=await (await fetch('/api/status')).json();
  el('statusLine').textContent='MQTT '+(s.mqttEnable?'已启用':'未启用')+' · InfluxDB '+(s.influxEnable?'已启用':'未启用')+
    ' · UDP 发现 '+(s.udpEnable?('端口 '+s.udpPort):'未启用')+' · 运行中的驱动 '+s.runningDrives.length+' 个 · '+s.serverTime;
}

async function loadAll(){
  try{await Promise.all([loadStatus(),loadDevices()]);}catch(e){el('statusLine').textContent='加载失败: '+e;}
}

//设备表格的操作按钮统一用事件委托，避免在 HTML 属性里嵌套引号
el('devs').addEventListener('click',function(e){
  var b=e.target.closest('button');
  if(!b)return;
  var code=b.getAttribute('data-code'),act=b.getAttribute('data-act');
  if(act==='start'||act==='stop'){ctrl(code,act);}
  else if(act==='edit'){edit(code);}
  else if(act==='del'){del(code);}
});

loadConfig().then(loadDrives).then(loadAll);
setInterval(loadAll,5000);
</script>
</body>
</html>
""";
    }
}
