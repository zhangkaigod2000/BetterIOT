/* =============================================================
   app.js — 状态层 + 视图层（SPA，hash 路由；App Shell 只有一份）
   数据一律通过 api.js 的占位接口获取，视图不直接读 DB（除派生统计）
   ============================================================= */
"use strict";

/* ---------------- 状态 ---------------- */
const S = {
  view: "overview",
  status: null,
  config: null,
  drives: null,
  devices: [],
  devicesFilter: { q: "", status: "all" },
  points: { loaded: null, code: null, rows: [], orig: [], dirty: false },
  drivesFilter: { q: "", brand: "all" },
  data: { paused: false, page: 1, q: "", code: "all", size: 15 },
  seq: 0
};
function uid(p){ S.seq++; return (p || "u") + "-" + S.seq; }

/* ---------------- DOM 工具 ---------------- */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
function esc(s){
  return String(s === undefined || s === null ? "" : s)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function icon(name, cls){ return '<svg class="ic ' + (cls || "") + '"><use href="#i-' + name + '"/></svg>'; }
function reveal(i){ return ' class="reveal" style="animation-delay:' + (i * 45) + 'ms"'; }
function fmtTime(iso){ const d = new Date(iso); return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()); }
function fmtDateTime(iso){ const d = new Date(iso); return d.getFullYear() + "-" + pad(d.getMonth()+1) + "-" + pad(d.getDate()) + " " + fmtTime(iso); }
function since(iso){
  if (!iso) return "—";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return s + " 秒前";
  if (s < 3600) return Math.round(s / 60) + " 分钟前";
  return Math.round(s / 3600) + " 小时前";
}
function num(n){ return Number(n).toLocaleString("zh-CN"); }

/* ---------------- Toast ---------------- */
function toast(kind, title, text){
  const box = $("#toasts");
  const el = document.createElement("div");
  el.className = "toast " + kind;
  const ic = kind === "ok" ? "check-circle" : kind === "err" ? "alert" : "info";
  el.innerHTML = icon(ic) + '<div><b>' + esc(title) + '</b>' + (text ? '<p>' + esc(text) + '</p>' : '') + '</div>';
  box.appendChild(el);
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 240); }, 4200);
}

/* ---------------- 骨架 / 空态 ---------------- */
function skeletonView(rows){
  let h = '<div class="card"><div class="card-bd">';
  h += '<div class="skeleton skel-card" style="margin-bottom:16px"></div>';
  for (let i = 0; i < (rows || 5); i++) h += '<div class="skeleton skel-row"></div>';
  return h + '</div></div>';
}
function emptyState(ic, text, actionHtml){
  return '<div class="empty">' + icon(ic, "ic-lg") + '<p>' + esc(text) + '</p>' + (actionHtml || '') + '</div>';
}

/* ---------------- 图表（纯 SVG/CSS，无外部库） ---------------- */
function sparkline(values, w, h){
  const max = Math.max.apply(null, values) || 1;
  const min = Math.min.apply(null, values);
  const span = (max - min) || 1;
  const step = w / (values.length - 1);
  const pts = values.map((v, i) => [i * step, h - ((v - min) / span) * (h - 8) - 4]);
  const line = pts.map(p => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
  const area = "0," + h + " " + line + " " + w + "," + h;
  let grid = "";
  for (let i = 1; i < 4; i++) { const y = (h / 4) * i; grid += '<line class="grid" x1="0" y1="' + y + '" x2="' + w + '" y2="' + y + '"/>'; }
  return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="上报速率趋势">'
    + grid + '<polygon class="area" points="' + area + '" fill="rgba(23,195,178,.18)"/>'
    + '<polyline class="line" points="' + line + '"/></svg>';
}
function barChart(values){
  const max = Math.max.apply(null, values) || 1;
  return '<div class="bars">' + values.map(v => {
    const pct = Math.max(2, (v / max) * 100);
    const warn = v / max > 0.6 ? " warn" : "";
    return '<i class="' + warn.trim() + '" style="height:' + pct.toFixed(1) + '%" title="' + v + '"></i>';
  }).join("") + '</div>';
}

/* ---------------- 协议元数据 ---------------- */
function driveMeta(type){
  const r = DRIVE_ROWS.find(d => d[2] === type);
  if (!r) return null;
  return { brand:r[0], name:r[1], type:r[2], version:r[3], path:r[4], startFile:r[5], configClass:r[6], transport:r[7] };
}
function transportTag(t){
  if (t === "net") return '<span class="tag primary">网络</span>';
  if (t === "serial") return '<span class="tag warn">串口</span>';
  return '<span class="tag">内置</span>';
}

/* =============================================================
   路由 + App Shell 状态（唯一 active 机制）
   ============================================================= */
const VIEWS = {
  overview: { title:"总览", sub:"采集链路与驱动运行状态" },
  devices:  { title:"设备管理", sub:"DriveConfig/*.json — 新增、修改、启停设备驱动" },
  points:   { title:"点位配置", sub:"按协议维护 Results / Commands / Tags 采集点位" },
  drives:   { title:"驱动与协议库", sub:"DriveList.json — 只读，共 " + DRIVE_ROWS.length + " 个驱动" },
  settings: { title:"系统参数", sub:"Config.json — MQTT / InfluxDB / UDP 发现 / Web 鉴权" },
  data:     { title:"数据与告警", sub:"实时数据流、本地缓存积压与驱动异常记录" }
};

function parseHash(){
  const m = (location.hash || "").replace(/^#\/?/, "").split("?");
  const key = VIEWS[m[0]] ? m[0] : "overview";
  const params = {};
  (m[1] || "").split("&").filter(Boolean).forEach(kv => { const p = kv.split("="); params[p[0]] = decodeURIComponent(p[1] || ""); });
  return { key, params };
}

function setActive(key){
  document.body.dataset.page = key;
  $$(".nav-item").forEach(a => {
    const on = a.dataset.nav === key;
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  $("#view-title").textContent = VIEWS[key].title;
  $("#view-sub").textContent = VIEWS[key].sub;
}

async function route(){
  const { key, params } = parseHash();
  S.view = key;
  setActive(key);
  stopLiveTimer();
  const view = $("#view");
  view.innerHTML = skeletonView(key === "drives" ? 7 : 5);
  try {
    if (key === "overview") await renderOverview();
    else if (key === "devices") await renderDevices();
    else if (key === "points") await renderPoints(params.code);
    else if (key === "drives") await renderDrives();
    else if (key === "settings") await renderSettings();
    else if (key === "data") await renderData();
  } catch (e) {
    view.innerHTML = '<div class="card"><div class="card-bd">'
      + '<div class="note"><span>' + icon("alert") + '</span><div>加载失败：' + esc(e.message) + '</div></div>'
      + '<div class="row" style="margin-top:16px"><button class="btn" id="btn-retry" type="button">' + icon("refresh") + '<span>重试</span></button></div>'
      + '</div></div>';
    $("#btn-retry").addEventListener("click", route);
    toast("err", "接口调用失败", e.message);
  }
}

/* ---------------- 顶栏服务状态（独立于视图，5s 刷新） ---------------- */
function renderSvcCluster(){
  const st = S.status || { mqttEnable:false, influxEnable:false, udpEnable:false, udpPort:0 };
  const items = [
    { on: st.mqttEnable, label: "MQTT" },
    { on: st.influxEnable, label: "InfluxDB" },
    { on: st.udpEnable, label: "UDP " + (st.udpPort || "") },
    { on: !!(S.config && S.config.WebApiKey), label: "API Key" }
  ];
  $("#svc-cluster").innerHTML = items.map(i =>
    '<span class="svc ' + (i.on ? "on" : "off") + '"><span class="dot ' + (i.on ? "ok" : "") + '"></span>' + esc(i.label) + '</span>'
  ).join("");
}

async function refreshStatus(silent){
  S.status = await api.getStatus();
  if (!S.config) S.config = await api.getConfig();
  renderSvcCluster();
  if (!silent) toast("ok", "状态已刷新", "运行中的驱动 " + S.status.runningDrives.length + " 个，本地待上报 " + S.status.pendingRows + " 条");
}

/* =============================================================
   视图 1：总览
   ============================================================= */
async function renderOverview(){
  const [devices] = await Promise.all([api.getDevices()]);
  S.devices = devices;
  const st = stats();
  const view = $("#view");

  const nodes = [
    { ic:"cpu", t:"现场设备", m:"PLC / 仪表 / CNC / 电表", v:st.devices + " 个已配置设备", cls: st.running ? "" : "bad" },
    { ic:"terminal", t:"驱动进程", m:"每设备一个独立进程，按 DriveConfig 拉起", v:"运行中 " + st.running + " · 静默 " + st.silent, cls: st.silent ? "bad" : "" },
    { ic:"network", t:"NetMQ 内部总线", m:"127.0.0.1:1200 发布 / 1201 订阅", v:"心跳设备 " + st.online + " 个", cls: st.online ? "" : "bad" },
    { ic:"database", t:"LiteDB 本地缓存", m:"iot.db，断网续传", v:num(st.cached) + " 行 · 待上报 " + num(st.pending), cls: st.pending > 200 ? "bad" : "" },
    { ic:"upload", t:"MQTT 上报", m:(S.config.MQTTerver) + ":" + S.config.MQTTPort + " → " + S.config.Topic_IOTDATA, v: S.config.MQTTEnable ? st.rate + " 行/分钟" : "未启用", cls: S.config.MQTTEnable ? "" : "idle" },
    { ic:"activity", t:"InfluxDB 时序库", m:S.config.InfluxOrg + " / " + S.config.InfluxBucket, v: S.config.InfluxEnable ? "写入正常" : "未启用", cls: S.config.InfluxEnable ? "" : "idle" }
  ];

  const heart = DB.devices.map(d => {
    const seen = S.status.online[d.code];
    const state = !d.running ? { c:"", t:"已停止" } : (seen ? { c:"ok", t:"在线" } : { c:"danger", t:"运行中·无心跳" });
    const meta = driveMeta(d.driveType);
    return '<tr>'
      + '<td class="code"><b>' + esc(d.code) + '</b><div class="tbl-sub">' + esc(d.remark || "") + '</div></td>'
      + '<td>' + esc(meta ? meta.name : d.driveType) + '</td>'
      + '<td><span class="dot ' + state.c + '"></span> ' + esc(state.t) + '</td>'
      + '<td class="num">' + (seen ? esc(since(seen)) : "—") + '</td>'
      + '<td class="num">' + d.points.length + '</td>'
      + '<td class="num">' + d.cycleTime + ' ms</td>'
      + '<td class="acts">'
        + '<button class="btn sm ghost" data-go-points="' + esc(d.code) + '" type="button">' + icon("list","ic-sm") + '<span>点位</span></button>'
        + '<button class="btn sm ghost" data-toggle="' + esc(d.code) + '" data-running="' + (d.running ? "1" : "0") + '" type="button">'
        + icon(d.running ? "stop" : "play","ic-sm") + '<span>' + (d.running ? "停止" : "启动") + '</span></button>'
      + '</td></tr>';
  }).join("");

  view.innerHTML =
    '<section' + reveal(0) + '><div class="grid grid-kpi">'
    + kpi("在线驱动 / 已配置", st.running + '<small>/ ' + st.devices + '</small>', st.silent ? st.silent + " 个驱动无心跳，已进入重启退避" : "全部驱动有心跳", st.silent ? "warn" : "")
    + kpi("采集点位总数", num(st.totalPoints), st.devices + " 个设备 · " + st.drives + " 个可用驱动", "")
    + kpi("MQTT 上报速率", st.rate + '<small>行/分钟</small>', "Topic " + S.config.Topic_IOTDATA, S.config.MQTTEnable ? "" : "danger")
    + kpi("本地缓存积压", num(st.pending), "缓存总量 " + num(st.cached) + " 行（iot.db）", st.pending > 200 ? "danger" : st.pending > 20 ? "warn" : "")
    + '</div></section>'

    + '<section' + reveal(1) + ' style="margin-top:24px"><div class="card">'
    + '<div class="card-hd"><h2>' + icon("network") + '采集链路健康</h2><span class="sub mono">serverTime ' + esc(fmtDateTime(S.status.serverTime)) + '</span></div>'
    + '<div class="card-bd"><div class="pipeline">'
    + nodes.map(n => '<div class="node ' + n.cls + '"><div class="nh">' + icon(n.ic) + esc(n.t) + '</div><div class="nm">' + esc(n.m) + '</div><div class="nv">' + esc(n.v) + '</div></div>').join("")
    + '</div></div></div></section>'

    + '<section' + reveal(2) + ' style="margin-top:24px"><div class="grid grid-2e">'
    + '<div class="card"><div class="card-hd"><h2>' + icon("gauge") + '近 2 小时上报速率</h2><span class="sub">行 / 分钟</span></div>'
      + '<div class="card-bd">' + sparkline(DB.trend.rate, 420, 74) + '<div class="row" style="justify-content:space-between;margin-top:8px"><span class="tbl-sub mono">11:30</span><span class="tbl-sub">当前 ' + st.rate + ' 行/分钟</span><span class="tbl-sub mono">13:25</span></div></div></div>'
    + '<div class="card"><div class="card-hd"><h2>' + icon("database") + '未上报积压</h2><span class="sub">每 5 分钟窗口</span></div>'
      + '<div class="card-bd">' + barChart(DB.trend.pending) + '<div class="row" style="justify-content:space-between;margin-top:8px"><span class="tbl-sub">峰值 ' + Math.max.apply(null, DB.trend.pending) + ' 条</span><span class="tbl-sub">断网期间只累积、不丢弃</span></div></div></div>'
    + '</div></section>'

    + '<section' + reveal(3) + ' style="margin-top:24px"><div class="grid grid-2">'
    + '<div class="card"><div class="card-hd"><h2>' + icon("cpu") + '驱动运行状态</h2>'
      + '<button class="btn sm ghost" data-go="devices" type="button">' + icon("cpu","ic-sm") + '<span>设备管理</span></button></div>'
      + '<div class="table-wrap"><table class="tbl"><thead><tr><th>设备编号</th><th>协议驱动</th><th>状态</th><th class="num">最后心跳</th><th class="num">点位</th><th class="num">周期</th><th class="num">操作</th></tr></thead>'
      + '<tbody>' + heart + '</tbody></table></div></div>'
    + '<div class="card"><div class="card-hd"><h2>' + icon("alert") + '最近事件</h2>'
      + '<button class="btn sm ghost" data-go="data" type="button"><span>查看全部</span>' + icon("chevron-right","ic-sm") + '</button></div>'
      + '<div class="card-bd">' + timeline(DB.events.slice(0, 6)) + '</div></div>'
    + '</div></section>';

  bindCommon();
}

function kpi(k, v, f, cls){
  return '<div class="kpi ' + (cls || "") + '"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div><div class="f">' + esc(f) + '</div></div>';
}
function timeline(events){
  if (!events.length) return emptyState("check-circle", "暂无事件记录");
  return '<div class="timeline">' + events.map(e => {
    const c = e.level === "error" ? "danger" : e.level === "warn" ? "warn" : "ok";
    return '<div class="tl-item"><div class="tl-rail"><span class="dot ' + c + '"></span><span class="bar"></span></div>'
      + '<div class="tl-body"><div class="tl-hd"><span class="tag ' + c + '">' + esc(e.source) + '</span>'
      + (e.code ? '<span class="mono">' + esc(e.code) + '</span>' : '')
      + '<span class="t">' + esc(fmtDateTime(e.time)) + ' · ' + esc(since(e.time)) + '</span></div>'
      + '<p class="tl-txt">' + esc(e.text) + '</p></div></div>';
  }).join("") + '</div>';
}

/* 通用事件绑定：跨视图跳转 + 驱动启停 */
function bindCommon(){
  $$("[data-go]").forEach(b => b.addEventListener("click", () => { location.hash = "#/" + b.dataset.go; }));
  $$("[data-go-points]").forEach(b => b.addEventListener("click", () => { location.hash = "#/points?code=" + encodeURIComponent(b.dataset.goPoints); }));
  $$("[data-toggle]").forEach(b => b.addEventListener("click", async () => {
    const code = b.dataset.toggle;
    const running = b.dataset.running === "1";
    b.disabled = true; b.classList.add("loading");
    try {
      if (running) await api.stopDevice(code); else await api.startDevice(code);
      toast("ok", running ? "驱动已停止" : "驱动已启动", code);
      await refreshStatus(true);
      route();
    } catch (e) { toast("err", "操作被拒绝", e.message); b.disabled = false; b.classList.remove("loading"); }
  }));
}

/* =============================================================
   视图 2：设备管理
   ============================================================= */
async function renderDevices(){
  const devices = await api.getDevices();
  S.devices = devices;
  const view = $("#view");
  const f = S.devicesFilter;

  const filtered = devices.filter(d => {
    if (f.status === "running" && !d.Running) return false;
    if (f.status === "stopped" && d.Running) return false;
    if (f.status === "silent" && !(d.Running && !d.LastSeen)) return false;
    if (!f.q) return true;
    const q = f.q.toLowerCase();
    return (d.DriveCode + " " + d.DriveType + " " + (d.ReMark || "")).toLowerCase().indexOf(q) >= 0;
  });

  const rows = filtered.map((d, i) => {
    const meta = driveMeta(d.DriveType);
    const state = !d.Running ? { c:"", t:"已停止" } : (d.LastSeen ? { c:"ok", t:"在线" } : { c:"danger", t:"无心跳" });
    return '<tr>'
      + '<td class="code"><b>' + esc(d.DriveCode) + '</b><div class="tbl-sub">' + esc(d.ReMark || "") + '</div></td>'
      + '<td>' + esc(meta ? meta.name : d.DriveType) + '<div class="tbl-sub mono">' + esc(d.DriveType) + '</div></td>'
      + '<td>' + transportTag(meta ? meta.transport : "none") + '</td>'
      + '<td><span class="dot ' + state.c + '"></span> ' + esc(state.t) + '</td>'
      + '<td class="num">' + (d.LastSeen ? esc(since(d.LastSeen)) : "—") + '</td>'
      + '<td class="num">' + d.CycleTime + ' ms</td>'
      + '<td class="acts">'
        + '<button class="btn sm ghost" data-edit="' + esc(d.DriveCode) + '" type="button">' + icon("edit","ic-sm") + '<span>编辑</span></button>'
        + '<button class="btn sm ghost" data-go-points="' + esc(d.DriveCode) + '" type="button">' + icon("list","ic-sm") + '<span>点位</span></button>'
        + '<button class="btn sm ghost" data-toggle="' + esc(d.DriveCode) + '" data-running="' + (d.Running ? "1" : "0") + '" type="button">'
        + icon(d.Running ? "stop" : "play","ic-sm") + '<span>' + (d.Running ? "停止" : "启动") + '</span></button>'
        + '<button class="btn sm danger" data-del="' + esc(d.DriveCode) + '" type="button">' + icon("trash","ic-sm") + '</button>'
      + '</td></tr>';
  }).join("");

  view.innerHTML =
    '<section' + reveal(0) + '><div class="card">'
    + '<div class="toolbar">'
      + '<div class="search">' + icon("search") + '<input class="input" id="dev-q" placeholder="搜索设备编号 / 协议 / 描述" value="' + esc(f.q) + '"></div>'
      + '<div class="seg" id="dev-seg">'
        + ['all|全部','running|运行中','silent|无心跳','stopped|已停止'].map(s => {
          const [k, t] = s.split("|");
          return '<button type="button" data-f="' + k + '"' + (f.status === k ? ' class="active"' : '') + '>' + t + '</button>';
        }).join("")
      + '</div>'
      + '<span class="spacer"></span>'
      + '<span class="tbl-sub mono">GET /api/devices · ' + filtered.length + ' / ' + devices.length + '</span>'
      + '<button class="btn primary" id="dev-add" type="button">' + icon("plus") + '<span>新增设备</span></button>'
    + '</div>'
    + (filtered.length
      ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>设备编号 / 描述</th><th>协议驱动</th><th>接入</th><th>状态</th><th class="num">最后心跳</th><th class="num">周期</th><th class="num">操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : emptyState("search", "没有匹配的设备配置", '<button class="btn" id="dev-add-empty" type="button">' + icon("plus") + '<span>新增第一个设备</span></button>'))
    + '</div></section>';

  bindCommon();
  const q = $("#dev-q");
  q.addEventListener("input", () => { S.devicesFilter.q = q.value; renderDevices(); });
  q.addEventListener("keydown", e => { if (e.key === "Escape") { q.value = ""; S.devicesFilter.q = ""; renderDevices(); } });
  $$("#dev-seg button").forEach(b => b.addEventListener("click", () => { S.devicesFilter.status = b.dataset.f; renderDevices(); }));
  const add = $("#dev-add") || $("#dev-add-empty");
  if (add) add.addEventListener("click", () => openDeviceDrawer(null));
  $$("[data-edit]").forEach(b => b.addEventListener("click", () => openDeviceDrawer(b.dataset.edit)));
  $$("[data-del]").forEach(b => b.addEventListener("click", () => confirmDelete(b.dataset.del)));
}

/* ---- 设备抽屉表单（连接参数按协议接入方式动态生成） ---- */
const NET_FIELDS = [
  { key:"IP", label:"IP 地址", mono:true, ph:"192.168.3.250" },
  { key:"Port", label:"端口", mono:true, ph:"102", type:"number" },
  { key:"PLCModel", label:"机型 / 网络参数（可选）", mono:true, ph:"S1500", hint:"如西门子 PLCModel、三菱 Network/Station 等，按驱动配置类填写" }
];
const SERIAL_FIELDS = [
  { key:"PortName", label:"串口", mono:true, ph:"COM3" },
  { key:"BaudRate", label:"波特率", mono:true, ph:"9600", type:"number" },
  { key:"Parity", label:"校验", type:"select", options:["None","Even","Odd"] },
  { key:"DataBits", label:"数据位", type:"select", options:["7","8"] },
  { key:"StopBits", label:"停止位", type:"select", options:["One","Two"] },
  { key:"Timeout", label:"超时（ms，可选）", mono:true, ph:"3000", type:"number" }
];

async function openDeviceDrawer(code, presetType){
  let dev = null;
  if (code) { dev = await api.getDevice(code); }
  const drives = S.drives || await api.getDrives();
  S.drives = drives;

  const grouped = {};
  drives.forEach(d => { (grouped[d.DriveBrand] = grouped[d.DriveBrand] || []).push(d); });
  const opts = Object.keys(grouped).sort().map(b =>
    '<optgroup label="' + esc(b) + '">' + grouped[b].map(d =>
      '<option value="' + esc(d.DriveType) + '"' + ((dev && dev.driveType === d.DriveType) || presetType === d.DriveType ? " selected" : "") + '>' + esc(d.DriveName) + '</option>'
    ).join("") + '</optgroup>').join("");

  const conn = (dev && dev.conn) || {};
  const curType = (dev && dev.driveType) || presetType || "Siemens_PLC_S7Net";

  const root = $("#drawer-root");
  root.innerHTML =
    '<div class="overlay" id="ov"></div>'
    + '<aside class="drawer" id="drawer" role="dialog" aria-modal="true" aria-label="设备配置">'
    + '<div class="drawer-hd"><div><h3>' + (dev ? "编辑设备 " + esc(dev.code) : "新增设备") + '</h3>'
      + '<div class="sub mono">PUT /api/devices/{code} — 保存后该设备的驱动进程会自动重启</div></div>'
      + '<button class="btn icon ghost" id="drawer-close" type="button" aria-label="关闭">' + icon("x") + '</button></div>'
    + '<div class="drawer-bd">'
      + '<div class="form-grid">'
        + field("DriveCode", '<input class="input mono" id="f-code" value="' + esc(dev ? dev.code : "") + '"' + (dev ? " disabled" : "") + ' placeholder="WELD-MEL-11">', { err:"仅允许字母、数字、下划线、连字符；文件名即设备编号", hint: dev ? "设备编号即 DriveConfig 文件名，不可修改" : "例如 CNC-HAAS-02" })
        + field("DriveType 采集协议", '<select class="input mono" id="f-type">' + opts + '</select>', { err:"协议不在 DriveList.json 中" })
        + field("ReMark 描述", '<textarea class="textarea" id="f-remark" placeholder="设备用途、产线位置">' + esc(dev ? dev.remark : "") + '</textarea>', { span:true })
        + field("CycleTime 采集周期 (ms)", '<input class="input mono" id="f-cycle" type="number" min="100" step="100" value="' + (dev ? dev.cycleTime : 3000) + '">', { err:"周期小于 100ms 时服务端会回落到 1000ms" })
        + '<div class="span2"><div class="row" style="justify-content:space-between;margin-bottom:8px"><b style="font-size:13px;color:var(--text-sub)">连接参数</b><span class="tbl-sub" id="f-transport"></span></div><div class="form-grid" id="f-conn"></div></div>'
      + '</div>'
      + '<div class="note info" style="margin-top:8px">' + icon("info") + '<div>配置写入 <span class="mono">DriveConfig/' + esc(dev ? dev.code : "{编号}") + '.json</span>，字段与 ' + esc(curType) + ' 对应的配置类一致；点位在保存后到「点位配置」中维护。</div></div>'
    + '</div>'
    + '<div class="drawer-ft">'
      + '<button class="btn ghost" id="drawer-cancel" type="button">取消</button>'
      + (dev ? '<button class="btn" id="drawer-points" type="button">' + icon("list") + '<span>编辑点位</span></button>' : '')
      + '<button class="btn primary" id="drawer-save" type="button">' + icon("check") + '<span>保存并重启驱动</span></button>'
    + '</div></aside>';

  const ov = $("#ov"), drawer = $("#drawer");
  requestAnimationFrame(() => { ov.classList.add("show"); drawer.classList.add("show"); });

  function close(){
    ov.classList.remove("show"); drawer.classList.remove("show");
    setTimeout(() => { root.innerHTML = ""; }, 240);
  }
  function renderConn(type){
    const meta = driveMeta(type);
    const fields = !meta ? [] : meta.transport === "serial" ? SERIAL_FIELDS : meta.transport === "net" ? NET_FIELDS : [];
    $("#f-transport").innerHTML = transportTag(meta ? meta.transport : "none") + ' <span class="mono">' + esc(meta ? meta.configClass : "-") + '</span>';
    $("#f-conn").innerHTML = fields.length
      ? fields.map(fl => field(fl.label, fl.type === "select"
          ? '<select class="input' + (fl.mono ? " mono" : "") + '" data-conn="' + fl.key + '">' + fl.options.map(o => '<option' + (String(conn[fl.key]) === o ? " selected" : "") + '>' + esc(o) + '</option>').join("") + '</select>'
          : '<input class="input' + (fl.mono ? " mono" : "") + '" data-conn="' + fl.key + '" type="' + (fl.type || "text") + '" placeholder="' + esc(fl.ph || "") + '" value="' + esc(conn[fl.key] === undefined ? "" : conn[fl.key]) + '">',
          { err:"必填", hint: fl.hint })).join("")
      : '<div class="span2 tbl-sub">该驱动不需要外部连接参数（内置模拟驱动）。</div>';
  }
  renderConn(curType);

  const typeSel = $("#f-type");
  typeSel.addEventListener("change", () => renderConn(typeSel.value));

  ov.addEventListener("click", close);
  $("#drawer-close").addEventListener("click", close);
  $("#drawer-cancel").addEventListener("click", close);
  document.addEventListener("keydown", function onKey(e){ if (e.key === "Escape") { document.removeEventListener("keydown", onKey); close(); } });
  if (dev) $("#drawer-points").addEventListener("click", () => { close(); location.hash = "#/points?code=" + encodeURIComponent(dev.code); });

  $("#drawer-save").addEventListener("click", async () => {
    const codeEl = $("#f-code");
    const code = (dev ? dev.code : codeEl.value.trim());
    const payload = {
      DriveType: typeSel.value,
      ReMark: $("#f-remark").value.trim(),
      CycleTime: parseInt($("#f-cycle").value, 10),
      conn: {},
      pointKind: dev ? dev.pointKind : (driveMeta(typeSel.value) && driveMeta(typeSel.value).transport === "none" ? "none" : "results"),
      points: dev ? dev.points : []
    };
    $$("[data-conn]").forEach(i => { if (i.value.trim() !== "") payload.conn[i.dataset.conn] = (i.type === "number" ? parseInt(i.value, 10) : i.value.trim()); });

    let bad = false;
    if (!safeCode(code)) { markErr(codeEl.closest(".field")); bad = true; } else clearErr(codeEl.closest(".field"));
    if (!payload.DriveType) { markErr(typeSel.closest(".field")); bad = true; } else clearErr(typeSel.closest(".field"));
    if (bad) { toast("err", "表单校验未通过", "请修正标红的字段"); return; }

    const btn = $("#drawer-save");
    btn.classList.add("loading"); btn.disabled = true;
    try {
      await api.putDevice(code, payload);
      close();
      await refreshStatus(true);
      toast("ok", "已保存 " + code, "驱动进程已自动重启，新配置立即生效");
      route();
    } catch (e) {
      btn.classList.remove("loading"); btn.disabled = false;
      toast("err", "保存失败（" + (e.status || 500) + "）", e.message);
    }
  });
}

function field(label, control, o){
  o = o || {};
  return '<div class="field' + (o.span ? " span2" : "") + '">'
    + '<label>' + esc(label) + '</label>' + control
    + (o.hint ? '<span class="hint">' + esc(o.hint) + '</span>' : '')
    + '<span class="field-err">' + icon("alert","ic-sm") + esc(o.err || "必填") + '</span></div>';
}
function markErr(f){ if (f) f.classList.add("err"); }
function clearErr(f){ if (f) f.classList.remove("err"); }

function confirmDelete(code){
  const root = $("#modal-root");
  root.innerHTML = '<div class="overlay" id="mov"></div>'
    + '<div class="modal" id="modal" role="dialog" aria-modal="true" aria-label="删除设备">'
    + '<div class="modal-hd"><h3>删除设备 ' + esc(code) + '</h3>'
      + '<button class="btn icon ghost" id="modal-close" type="button" aria-label="关闭">' + icon("x") + '</button></div>'
    + '<div class="modal-bd">将删除 <span class="mono">DriveConfig/' + esc(code) + '.json</span> 并停止该设备的驱动进程；本地缓存中已采集的数据不会删除。此操作不可撤销。</div>'
    + '<div class="modal-ft"><button class="btn ghost" id="modal-cancel" type="button">取消</button>'
      + '<button class="btn danger" id="modal-ok" type="button">' + icon("trash") + '<span>删除并停止驱动</span></button></div></div>';
  const ov = $("#mov"), modal = $("#modal");
  requestAnimationFrame(() => { ov.classList.add("show"); modal.classList.add("show"); });
  function close(){ ov.classList.remove("show"); modal.classList.remove("show"); setTimeout(() => { root.innerHTML = ""; }, 220); }
  ov.addEventListener("click", close);
  $("#modal-close").addEventListener("click", close);
  $("#modal-cancel").addEventListener("click", close);
  $("#modal-ok").addEventListener("click", async () => {
    const b = $("#modal-ok"); b.classList.add("loading"); b.disabled = true;
    try { await api.deleteDevice(code); close(); await refreshStatus(true); toast("ok", "已删除 " + code); route(); }
    catch (e) { b.classList.remove("loading"); b.disabled = false; toast("err", "删除失败", e.message); }
  });
}

/* =============================================================
   视图 3：点位配置
   ============================================================= */
async function renderPoints(code){
  const devices = await api.getDevices();
  S.devices = devices;
  const list = devices.map(d => d.DriveCode);
  const cur = code && list.indexOf(code) >= 0 ? code : (S.points.code && list.indexOf(S.points.code) >= 0 ? S.points.code : list[0]);

  if (!cur) {
    $("#view").innerHTML = '<section' + reveal(0) + '><div class="card"><div class="card-bd">'
      + emptyState("cpu", "还没有任何设备配置，先创建设备", '<button class="btn primary" data-go="devices" type="button">' + icon("plus") + '<span>新增设备</span></button>')
      + '</div></div></section>';
    bindCommon(); return;
  }

  const dev = await api.getDevice(cur);
  if (S.points.loaded !== cur) {
    const orig = JSON.parse(JSON.stringify(dev.points || []));
    orig.forEach((r, i) => { r._oid = i; });
    S.points = { loaded:cur, code:cur, orig:orig, rows: JSON.parse(JSON.stringify(orig)), dirty:false };
  }
  const schema = POINT_SCHEMA[dev.pointKind || "results"];
  const meta = driveMeta(dev.driveType);
  const view = $("#view");

  const cols = schema.cols.map(c => '<th' + (c.num ? ' class="num"' : '') + (c.w ? ' style="width:' + c.w + '"' : '') + '>' + esc(c.label) + '</th>').join("");

  function cellInput(row, c){
    const id = uid("pt");
    if (c.type === "select") {
      return '<select class="input mono" data-k="' + c.key + '">' + c.options.map(o => '<option' + (String(row[c.key] || "").toUpperCase() === o ? " selected" : "") + '>' + o + '</option>').join("") + '</select>';
    }
    return '<input class="input mono" data-k="' + c.key + '" type="' + (c.type || "text") + '" value="' + esc(row[c.key] === undefined ? "" : row[c.key]) + '">';
  }

  const body = S.points.rows.map((r, i) => {
    const editing = !!r._edit;
    const cells = schema.cols.map(c => {
      if (editing) return '<td>' + cellInput(r, c) + '</td>';
      const v = r[c.key];
      return '<td' + (c.num ? ' class="num"' : ' class="code"') + '>' + (v === undefined || v === "" ? '<span class="tbl-sub">—</span>' : esc(v)) + '</td>';
    }).join("");
    return '<tr data-i="' + i + '"' + (editing ? ' class="editing"' : '') + '>'
      + '<td class="num">' + (i + 1) + '</td>' + cells
      + '<td class="acts">'
        + (editing
          ? '<button class="btn sm primary" data-row-save type="button">' + icon("check","ic-sm") + '<span>确定</span></button>'
            + '<button class="btn sm ghost" data-row-cancel type="button">取消</button>'
          : '<button class="btn sm ghost" data-row-edit type="button">' + icon("edit","ic-sm") + '<span>编辑</span></button>')
        + '<button class="btn sm danger" data-row-del type="button">' + icon("trash","ic-sm") + '</button>'
      + '</td></tr>';
  }).join("");

  view.innerHTML =
    '<section' + reveal(0) + '><div class="card">'
    + '<div class="toolbar">'
      + '<label class="tbl-sub" for="pt-dev">设备</label>'
      + '<select class="input mono" id="pt-dev" style="max-width:220px">' + list.map(c => '<option' + (c === cur ? " selected" : "") + '>' + esc(c) + '</option>').join("") + '</select>'
      + '<span class="tag">' + esc(meta ? meta.name : dev.driveType) + '</span>' + transportTag(meta ? meta.transport : "none")
      + '<span class="tbl-sub mono">周期 ' + dev.cycleTime + ' ms · ' + esc(schema.label) + '</span>'
      + '<span class="spacer"></span>'
      + (dev.pointKind !== "none" ? '<button class="btn sm ghost" id="pt-add" type="button">' + icon("plus","ic-sm") + '<span>新增点位</span></button>' : '')
      + '<button class="btn sm primary" id="pt-save" type="button">' + icon("check") + '<span>保存设备配置</span></button>'
    + '</div>'
    + (schema.cols.length
      ? (S.points.rows.length
        ? '<div class="table-wrap"><table class="tbl"><thead><tr><th class="num">#</th>' + cols + '<th class="num">操作</th></tr></thead><tbody>' + body + '</tbody></table></div>'
        : emptyState("list", "该设备还没有采集点位", '<button class="btn primary" id="pt-add-empty" type="button">' + icon("plus") + '<span>新增第一个点位</span></button>'))
      : '<div class="card-bd"><div class="note info">' + icon("info") + '<div>' + esc(schema.label) + '（例如 Haas CNC 由驱动按固定报文轮询，无需在配置中定义点位）。</div></div></div>')
    + '</div></section>'

    + '<section' + reveal(1) + ' style="margin-top:24px"><div class="grid grid-2">'
    + '<div class="card"><div class="card-hd"><h2>' + icon("file-code") + '生成的配置文件预览</h2>'
      + '<span class="sub mono">DriveConfig/' + esc(cur) + '.json</span></div>'
      + '<div class="card-bd"><pre class="code-view" id="pt-json"></pre>'
      + '<div class="row" style="margin-top:12px"><button class="btn sm ghost" id="pt-copy" type="button">' + icon("copy","ic-sm") + '<span>复制 JSON</span></button>'
      + '<span class="tbl-sub">保存即 PUT /api/devices/' + esc(cur) + '</span></div></div></div>'
    + '<div class="card"><div class="card-hd"><h2>' + icon("info") + '字段说明</h2></div><div class="card-bd">'
      + '<div class="note">' + icon("alert") + '<div>保存后服务端会 <b>停止并重新启动</b> 该设备的驱动进程，使新点位立即生效；采集周期低于 100ms 会被回落到 1000ms。</div></div>'
      + '<div style="margin-top:12px" class="tbl-sub">DataType 支持：BOOL / SHORT / USHORT / INT / FLOAT / DOUBLE / LONG / ULONG / STRING；Format 为输出格式化（如 F2 保留两位）。上报地址 Address 即 MQTT 报文与 InfluxDB measurement 中的字段名。</div>'
      + '<div class="row" style="margin-top:16px"><button class="btn ghost" data-go="devices" type="button">' + icon("cpu") + '<span>返回设备管理</span></button></div>'
    + '</div></div></div></section>';

  paintJson(dev);
  bindCommon();

  $("#pt-dev").addEventListener("change", e => { S.points = { loaded:null, code:null, rows:[], orig:[], dirty:false }; location.hash = "#/points?code=" + encodeURIComponent(e.target.value); });
  const addBtn = $("#pt-add") || $("#pt-add-empty");
  if (addBtn) addBtn.addEventListener("click", () => {
    const blank = {};
    schema.cols.forEach(c => { blank[c.key] = c.type === "number" ? (c.key === "len" ? 4 : 0) : (c.key === "dataType" ? "FLOAT" : ""); });
    blank._oid = -1;
    blank._edit = true;
    S.points.rows.push(blank); S.points.dirty = true;
    renderPoints(cur);
  });
  $("#pt-save").addEventListener("click", async () => {
    const btn = $("#pt-save"); btn.classList.add("loading"); btn.disabled = true;
    try {
      await api.putDevice(cur, { DriveType: dev.driveType, ReMark: dev.remark, CycleTime: dev.cycleTime, conn: dev.conn, pointKind: dev.pointKind, points: S.points.rows.map(stripEdit) });
      S.points.dirty = false;
      S.points.loaded = null;   /* 保存成功后以服务端返回的配置为准 */
      await refreshStatus(true);
      toast("ok", "点位已保存", cur + " · " + S.points.rows.length + " 个点位，驱动已重启");
      route();
    } catch (e) { toast("err", "保存失败", e.message); }
    btn.classList.remove("loading"); btn.disabled = false;
  });
  $("#pt-copy").addEventListener("click", () => {
    const txt = JSON.stringify(buildDeviceJson(dev, S.points.rows), null, 2);
    const ta = document.createElement("textarea");
    ta.value = txt; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); toast("ok", "已复制到剪贴板"); } catch (e2) { toast("err", "复制失败", "请手动选择 JSON 文本"); }
    ta.remove();
  });

  $$("tr[data-i]").forEach(tr => {
    const i = parseInt(tr.dataset.i, 10);
    const edit = tr.querySelector("[data-row-edit]");
    if (edit) edit.addEventListener("click", () => { S.points.rows[i]._edit = true; renderPoints(cur); });
    const del = tr.querySelector("[data-row-del]");
    if (del) del.addEventListener("click", () => { S.points.rows.splice(i, 1); S.points.dirty = true; renderPoints(cur); });
    const cancel = tr.querySelector("[data-row-cancel]");
    if (cancel) cancel.addEventListener("click", () => {
      const orig = S.points.orig[S.points.rows[i]._oid];
      if (orig) S.points.rows[i] = JSON.parse(JSON.stringify(orig)); else S.points.rows.splice(i, 1);
      renderPoints(cur);
    });
    const save = tr.querySelector("[data-row-save]");
    if (save) save.addEventListener("click", () => {
      const next = { _oid: S.points.rows[i]._oid };
      let bad = false;
      $$("[data-k]", tr).forEach(inp => {
        const k = inp.dataset.k;
        const col = schema.cols.filter(c => c.key === k)[0];
        let v = inp.value.trim();
        if (col.num) v = parseInt(v, 10);
        next[k] = v;
        const empty = col.num ? !(v >= 1) : !v;
        if (empty) { inp.style.borderColor = "var(--danger)"; bad = true; }
      });
      if (bad) { toast("err", "点位校验未通过", "名称、地址与长度不能为空"); return; }
      S.points.rows[i] = next;
      S.points.dirty = true;
      renderPoints(cur);
    });
  });
}

function stripEdit(r){ const c = JSON.parse(JSON.stringify(r)); delete c._edit; delete c._oid; return c; }

function buildDeviceJson(dev, rows){
  const out = { DriveCode: dev.code, DriveType: dev.driveType, ReMark: dev.remark, CycleTime: dev.cycleTime };
  Object.keys(dev.conn || {}).forEach(k => { out[k] = dev.conn[k]; });
  const kind = dev.pointKind || "results";
  if (kind === "results") {
    out.Results = rows.map(r => ({ Name:r.name, DB:r.db, Start:r.start, Len:Number(r.len), DataType:r.dataType, Format:r.format || "", Address:r.address, Unit:r.unit || "" }));
  } else if (kind === "tags") {
    out.Tags = rows.map(r => ({ Name:r.name, Address:r.address, Unit:r.unit || "", Min:Number(r.min), Max:Number(r.max), Decimals:Number(r.decimals) }));
  } else if (kind === "dlt645") {
    out.Commands = rows.map(r => ({ DevNO:r.devNO, Name:r.name, DataAddress:r.dataAddress, ByteCount:Number(r.byteCount), Xj:r.xj, Address:r.address, Unit:r.unit || "" }));
  } else if (kind === "modbus") {
    const groups = [];
    rows.forEach(r => {
      const key = [r.addr, r.gcode, r.startR, r.readLen].join("|");
      let g = groups.filter(x => x.key === key)[0];
      if (!g) { g = { key, cmd:{ Addr:r.addr, GCode:r.gcode, StartR:r.startR, ReadLen:Number(r.readLen), Results:[] } }; groups.push(g); }
      g.cmd.Results.push({ Name:r.name, Expressions:r.expressions || "[0]", Address:r.address, Unit:r.unit || "" });
    });
    out.Commands = groups.map(g => g.cmd);
  }
  return out;
}

function paintJson(dev){
  const txt = JSON.stringify(buildDeviceJson(dev, S.points.rows), null, 2);
  const html = esc(txt)
    .replace(/&quot;([^&]+)&quot;(\s*:)/g, '<span class="k">"$1"</span>$2')
    .replace(/:\s&quot;([^&]*)&quot;/g, ': <span class="s">"$1"</span>')
    .replace(/:\s(-?\d+(?:\.\d+)?)/g, ': <span class="n">$1</span>');
  $("#pt-json").innerHTML = html;
}

/* =============================================================
   视图 4：驱动与协议库（只读）
   ============================================================= */
async function renderDrives(){
  const drives = S.drives || await api.getDrives();
  S.drives = drives;
  const f = S.drivesFilter;
  const brands = {};
  drives.forEach(d => { (brands[d.DriveBrand] = brands[d.DriveBrand] || []).push(d); });
  const brandNames = Object.keys(brands).sort();

  const filtered = brandNames
    .filter(b => f.brand === "all" || f.brand === b)
    .map(b => ({ brand:b, items: brands[b].filter(d => !f.q || (d.DriveName + " " + d.DriveType + " " + d.ConfigClassName).toLowerCase().indexOf(f.q.toLowerCase()) >= 0) }))
    .filter(g => g.items.length);

  const groups = filtered.map(g =>
    '<details class="brand-group" open><summary>' + icon("chevron-right", "chev") + esc(g.brand) + '<span class="cnt">' + g.items.length + ' 个驱动</span></summary>'
    + '<div class="table-wrap"><table class="tbl"><thead><tr><th>驱动名称</th><th>DriveType</th><th>接入</th><th>配置类</th><th>启动文件</th><th class="num">版本</th><th class="num">操作</th></tr></thead><tbody>'
    + g.items.map(d => '<tr><td>' + esc(d.DriveName) + '</td><td class="code">' + esc(d.DriveType) + '</td><td>' + transportTag(d.transport) + '</td>'
      + '<td class="code tbl-sub">' + esc(d.ConfigClassName) + '</td><td class="code tbl-sub">' + esc(d.DriveStartFile) + '</td><td class="num mono">' + esc(d.Version) + '</td>'
      + '<td class="acts"><button class="btn sm ghost" data-newdev="' + esc(d.DriveType) + '" type="button">' + icon("plus","ic-sm") + '<span>建为新设备</span></button></td></tr>').join("")
    + '</tbody></table></div></details>').join("");

  $("#view").innerHTML =
    '<section' + reveal(0) + '><div class="card">'
    + '<div class="toolbar">'
      + '<div class="search">' + icon("search") + '<input class="input" id="dr-q" placeholder="搜索协议名称 / DriveType / 配置类" value="' + esc(f.q) + '"></div>'
      + '<label class="tbl-sub" for="dr-brand">品牌</label>'
      + '<select class="input" id="dr-brand" style="max-width:200px"><option value="all">全部（' + brandNames.length + ' 个品牌）</option>'
        + brandNames.map(b => '<option value="' + esc(b) + '"' + (f.brand === b ? " selected" : "") + '>' + esc(b) + ' · ' + brands[b].length + '</option>').join("") + '</select>'
      + '<span class="spacer"></span>'
      + '<span class="tbl-sub mono">GET /api/drives · 只读 · 共 ' + drives.length + ' 项</span>'
    + '</div>'
    + (filtered.length ? groups : emptyState("search", "没有匹配的驱动", '<button class="btn" id="dr-clear" type="button">清除筛选</button>'))
    + '</div></section>'
    + '<section' + reveal(1) + ' style="margin-top:24px"><div class="note info">' + icon("info")
      + '<div>驱动清单来自 <span class="mono">DriveList.json</span>，主服务按设备的 <span class="mono">DriveType</span> 拉起对应目录下的驱动进程（每个设备一个独立进程，单个驱动失败不影响其他设备）。新增设备时只能选择此清单中的 DriveType。</div></div></section>';

  const q = $("#dr-q");
  q.addEventListener("input", () => { S.drivesFilter.q = q.value; renderDrives(); });
  $("#dr-brand").addEventListener("change", e => { S.drivesFilter.brand = e.target.value; renderDrives(); });
  const clear = $("#dr-clear");
  if (clear) clear.addEventListener("click", () => { S.drivesFilter = { q:"", brand:"all" }; renderDrives(); });
  $$("[data-newdev]").forEach(b => b.addEventListener("click", () => { location.hash = "#/devices"; openDeviceDrawer(null, b.dataset.newdev); }));
}

/* =============================================================
   视图 5：系统参数（Config.json）
   ============================================================= */
async function renderSettings(){
  const cfg = await api.getConfig();
  S.config = cfg;
  renderSvcCluster();
  const view = $("#view");

  function sw(key, label, checked, hint){
    const id = uid("sw");
    return '<div class="field"><label for="' + id + '">' + esc(label) + '</label>'
      + '<label class="switch"><input type="checkbox" id="' + id + '" data-cfg="' + key + '"' + (checked ? " checked" : "") + '><span class="track"></span>'
      + '<span class="lbl">' + (checked ? "已启用" : "已停用") + '</span></label>'
      + (hint ? '<span class="hint">' + esc(hint) + '</span>' : '') + '</div>';
  }
  function inp(key, label, value, o){
    o = o || {};
    return field(label, '<input class="input' + (o.mono === false ? "" : " mono") + '" data-cfg="' + key + '" type="' + (o.type || "text") + '" value="' + esc(value === undefined ? "" : value) + '"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + '>', { err:o.err || "格式不正确", hint:o.hint });
  }

  view.innerHTML =
    '<section' + reveal(0) + '><div class="note">' + icon("alert")
      + '<div>MQTT、InfluxDB、UDP 发现等运行参数在 <b>重启主服务后生效</b>；设备配置（DriveConfig）保存后会自动重启对应驱动，无需重启服务。</div></div></section>'

    + '<section' + reveal(1) + ' style="margin-top:16px"><div class="grid grid-2e">'

    + '<div class="card"><div class="card-hd"><h2>' + icon("upload") + 'MQTT 上报</h2><span class="sub mono">MQTTEnable / Topic_IOTDATA</span></div><div class="card-bd">'
      + sw("MQTTEnable", "启用 MQTT 上报", cfg.MQTTEnable, "关闭后数据只写本地缓存 iot.db，恢复后按序补发")
      + '<div class="form-grid">'
        + inp("MQTTPort", "MQTTPort", cfg.MQTTPort, { type:"number", err:"端口需在 1-65535" })
        + inp("ClientId", "ClientId", cfg.ClientId)
        + inp("MQTTUsr", "MQTTUsr", cfg.MQTTUsr)
        + inp("MQTTPsw", "MQTTPsw", cfg.MQTTPsw, { type:"password", err:"密码不能为空" })
        + '<div class="span2">' + inp("MQTTerver", "MQTTerver 服务器地址", cfg.MQTTerver, { err:"请填写 IP 或域名" }) + '</div>'
        + '<div class="span2">' + inp("Topic_IOTDATA", "Topic_IOTDATA 上报主题", cfg.Topic_IOTDATA, { err:"主题不能为空" }) + '</div>'
      + '</div>'
      + '<div class="tbl-sub" style="margin-top:8px">InfluxService 订阅同一主题写库，两条链路互不影响。</div>'
    + '</div></div>'

    + '<div class="card"><div class="card-hd"><h2>' + icon("database") + 'InfluxDB 时序库</h2><span class="sub mono">InfluxEnable / InfluxBucket</span></div><div class="card-bd">'
      + sw("InfluxEnable", "启用 InfluxDB 落库", cfg.InfluxEnable, "写入采用有界队列异步批写，失败不阻塞采集")
      + '<div class="form-grid">'
        + inp("InfluxOrg", "InfluxOrg", cfg.InfluxOrg)
        + inp("InfluxBucket", "InfluxBucket", cfg.InfluxBucket)
        + '<div class="span2">' + inp("InfluxUrl", "InfluxUrl", cfg.InfluxUrl, { err:"需以 http:// 或 https:// 开头" }) + '</div>'
        + '<div class="span2">' + inp("InfluxToken", "InfluxToken", cfg.InfluxToken, { type:"password", err:"token 不能为空" }) + '</div>'
      + '</div>'
      + '<div class="row" style="margin-top:10px"><span class="tag">Grafana 可直接查询 bucket 做看板</span></div>'
    + '</div></div>'

    + '<div class="card"><div class="card-hd"><h2>' + icon("wifi") + 'UDP 网络发现</h2><span class="sub mono">UdpEnable / UdpListenPort</span></div><div class="card-bd">'
      + sw("UdpEnable", "启用 UDP 发现服务", cfg.UdpEnable, "端口被占用时只禁用该功能并记录日志，不影响主服务")
      + inp("UdpListenPort", "UdpListenPort 监听端口", cfg.UdpListenPort, { type:"number", err:"必须在 0-65535 之间", hint:"默认 5097；Linux 上 1024 以下为特权端口，需要 root" })
      + '<div class="tbl-sub">上位机通过广播发现网关，用于中心管理平台批量纳管。</div>'
    + '</div></div>'

    + '<div class="card"><div class="card-hd"><h2>' + icon("key") + 'Web 配置端</h2><span class="sub mono">WebUrl / WebApiKey</span></div><div class="card-bd">'
      + inp("WebUrl", "WebUrl 监听地址", cfg.WebUrl, { err:"需以 http:// 开头", hint:"绑定 0.0.0.0 时对外可访问，必须同时设置 WebApiKey" })
      + inp("WebApiKey", "WebApiKey 访问密钥", cfg.WebApiKey, { type:"password", ph:"留空表示不鉴权（仅适合 127.0.0.1）", err:"对外监听时必须设置" })
      + '<div class="note" style="margin-top:4px">' + icon("alert") + '<div>' + (cfg.WebApiKey
          ? '已启用鉴权：所有 <span class="mono">/api/*</span> 请求需携带 <span class="mono">X-API-Key</span>。'
          : '当前未设置密钥，任何能访问该端口的人都可以改配置、启停驱动，并读到 MQTT 密码与 InfluxDB token。') + '</div></div>'
    + '</div></div>'

    + '</div></section>'

    + '<section' + reveal(2) + ' style="margin-top:24px"><div class="card"><div class="card-hd"><h2>' + icon("file-code") + 'Config.json 预览</h2>'
      + '<span class="sub mono">PUT /api/config</span></div><div class="card-bd">'
      + '<pre class="code-view">' + highlightCfg(cfg) + '</pre>'
      + '<div class="row" style="margin-top:16px">'
        + '<button class="btn primary" id="cfg-save" type="button">' + icon("check") + '<span>保存 Config.json</span></button>'
        + '<button class="btn ghost" id="cfg-reset" type="button">' + icon("refresh") + '<span>放弃修改</span></button>'
        + '<span class="spacer"></span><span class="tbl-sub">请求体上限 64 KB</span>'
      + '</div></div></div></section>';

  $$("[data-cfg]").forEach(el => {
    el.addEventListener("change", () => {
      const swLbl = el.closest(".switch") && el.closest(".switch").querySelector(".lbl");
      if (swLbl) swLbl.textContent = el.checked ? "已启用" : "已停用";
      if (el.dataset.cfg === "UdpEnable") { const p = $("[data-cfg='UdpListenPort']"); if (p && !p.value) p.value = "5097"; }
    });
    el.addEventListener("input", () => clearErr(el.closest(".field")));
  });

  $("#cfg-save").addEventListener("click", async () => {
    const next = JSON.parse(JSON.stringify(cfg));
    let bad = false;
    $$("[data-cfg]").forEach(el => {
      const k = el.dataset.cfg;
      if (el.type === "checkbox") { next[k] = el.checked; return; }
      const v = el.value.trim();
      next[k] = (el.type === "number") ? parseInt(v, 10) : v;
      if (el.type === "number" && !(next[k] >= 0)) { markErr(el.closest(".field")); bad = true; }
      if (el.type === "text" || el.type === "password") { if (!v && k !== "WebApiKey") { markErr(el.closest(".field")); bad = true; } }
    });
    if (bad) { toast("err", "参数校验未通过", "请修正标红的字段后再保存"); return; }

    const btn = $("#cfg-save"); btn.classList.add("loading"); btn.disabled = true;
    try {
      const res = await api.putConfig(next);
      toast("ok", "Config.json 已保存", res.note);
      await refreshStatus(true);
      renderSettings();
    } catch (e) {
      toast("err", "保存失败（" + (e.status || 500) + "）", e.message);
      btn.classList.remove("loading"); btn.disabled = false;
    }
  });
  $("#cfg-reset").addEventListener("click", () => { renderSettings(); toast("info", "已放弃未保存的修改"); });
}

function highlightCfg(cfg){
  return esc(JSON.stringify(cfg, null, 2))
    .replace(/&quot;([^&]+)&quot;(\s*:)/g, '<span class="k">"$1"</span>$2')
    .replace(/:\s&quot;([^&]*)&quot;/g, ': <span class="s">"$1"</span>')
    .replace(/:\s(-?\d+)/g, ': <span class="n">$1</span>')
    .replace(/:\s(true|false)/g, ': <span class="n">$1</span>');
}

/* =============================================================
   视图 6：数据与告警
   ============================================================= */
let liveTimer = null;
function stopLiveTimer(){ if (liveTimer) { clearInterval(liveTimer); liveTimer = null; } }

async function renderData(){
  const st = stats();
  const view = $("#view");
  const d = S.data;

  const all = DB.dataRows.filter(r => {
    if (d.code !== "all" && r.driveCode !== d.code) return false;
    if (d.q && (r.dataName + " " + r.dataCode + " " + r.driveCode).toLowerCase().indexOf(d.q.toLowerCase()) < 0) return false;
    return true;
  });
  const pages = Math.max(1, Math.ceil(all.length / d.size));
  if (d.page > pages) d.page = pages;
  const pageRows = all.slice((d.page - 1) * d.size, d.page * d.size);

  const rows = pageRows.map(r =>
    '<tr><td class="code">' + esc(r.driveCode) + '</td><td>' + esc(r.dataName) + '<div class="tbl-sub mono">' + esc(r.dataCode) + '</div></td>'
    + '<td class="num"><b>' + esc(r.dataValue) + '</b> <span class="tbl-sub">' + esc(r.unit) + '</span></td>'
    + '<td class="num mono">' + esc(fmtDateTime(r.gTime)) + '</td>'
    + '<td>' + (r.sended ? '<span class="tag ok">已上报</span>' : '<span class="tag warn">待上报</span>') + '</td></tr>').join("");

  view.innerHTML =
    '<section' + reveal(0) + '><div class="grid grid-kpi">'
    + kpi("数据流", all.length + '<small>条可见</small>', "缓存总量 " + num(st.cached) + " 行 / iot.db", "")
    + kpi("待上报", num(st.pending), "断网或 MQTT 变慢时在此观察积压", st.pending > 20 ? "warn" : "")
    + kpi("异常事件", st.errors + '<small>错误</small>', st.warns + " 条告警待确认", st.errors ? "danger" : "warn")
    + kpi("上报速率", st.rate + '<small>行/分钟</small>', "Topic " + S.config.Topic_IOTDATA, "")
    + '</div></section>'

    + '<section' + reveal(1) + ' style="margin-top:24px"><div class="grid grid-2">'
    + '<div class="card"><div class="toolbar">'
      + '<button class="btn ' + (d.paused ? "primary" : "ghost") + '" id="dt-pause" type="button">' + icon(d.paused ? "play" : "pause") + '<span>' + (d.paused ? "继续" : "暂停") + '实时推送</span></button>'
      + '<label class="tbl-sub" for="dt-code">设备</label>'
      + '<select class="input mono" id="dt-code" style="max-width:180px"><option value="all">全部</option>'
        + DB.devices.map(x => '<option value="' + esc(x.code) + '"' + (d.code === x.code ? " selected" : "") + '>' + esc(x.code) + '</option>').join("") + '</select>'
      + '<div class="search">' + icon("search") + '<input class="input" id="dt-q" placeholder="搜索点位 / 数据代码" value="' + esc(d.q) + '"></div>'
      + '<span class="spacer"></span>'
      + '<button class="btn sm ghost" id="dt-export" type="button">' + icon("download","ic-sm") + '<span>导出 CSV</span></button>'
    + '</div>'
    + (pageRows.length
      ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>设备编号</th><th>点位 / 数据代码</th><th class="num">数值</th><th class="num">采集时间</th><th>上报状态</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        + '<div class="pager"><span class="mono">第 ' + d.page + ' / ' + pages + ' 页 · 每页 ' + d.size + ' 条</span><span class="spacer"></span>'
          + '<button class="btn sm ghost" id="dt-prev" type="button"' + (d.page === 1 ? " disabled" : "") + '>上一页</button>'
          + '<button class="btn sm ghost" id="dt-next" type="button"' + (d.page === pages ? " disabled" : "") + '>下一页</button></div>'
      : emptyState("activity", "没有符合条件的数据行", '<button class="btn" id="dt-clear" type="button">清除筛选</button>'))
    + '</div>'

    + '<div class="stack">'
      + '<div class="card"><div class="card-hd"><h2>' + icon("database") + '积压与补发</h2><span class="sub">每 5 分钟窗口</span></div>'
        + '<div class="card-bd">' + barChart(DB.trend.pending)
        + '<div class="row" style="justify-content:space-between;margin-top:8px"><span class="tbl-sub">峰值 ' + Math.max.apply(null, DB.trend.pending) + ' 条</span><span class="tbl-sub">当前待上报 ' + num(st.pending) + ' 条</span></div>'
        + '<div class="meter ' + (st.pending > 20 ? "warn" : "") + '" style="margin-top:12px"><i style="width:' + Math.min(100, (st.pending / 200) * 100).toFixed(1) + '%"></i></div>'
        + '<div class="tbl-sub" style="margin-top:6px">阈值 200 条；超过时优先排查 MQTT 连通性</div></div></div>'
      + '<div class="card"><div class="card-hd"><h2>' + icon("alert") + '驱动异常与重启退避</h2><span class="sub">1s → 3s → 9s → 30s 上限</span></div>'
        + '<div class="card-bd">' + timeline(DB.events.filter(e => e.level !== "info").slice(0, 8)) + '</div></div>'
    + '</div></section>';

  $("#dt-pause").addEventListener("click", () => { S.data.paused = !S.data.paused; renderData(); });
  $("#dt-code").addEventListener("change", e => { S.data.code = e.target.value; S.data.page = 1; renderData(); });
  const q = $("#dt-q");
  q.addEventListener("input", () => { S.data.q = q.value; S.data.page = 1; renderData(); });
  const prev = $("#dt-prev"), next = $("#dt-next");
  if (prev) prev.addEventListener("click", () => { S.data.page--; renderData(); });
  if (next) next.addEventListener("click", () => { S.data.page++; renderData(); });
  const clear = $("#dt-clear");
  if (clear) clear.addEventListener("click", () => { S.data = Object.assign(S.data, { q:"", code:"all", page:1 }); renderData(); });
  const exp = $("#dt-export");
  if (exp) exp.addEventListener("click", () => {
    const head = "DriveCode,DataName,DataCode,DataValue,Unit,GTime,Sended";
    const body = all.map(r => [r.driveCode, r.dataName, r.dataCode, r.dataValue, r.unit, fmtDateTime(r.gTime), r.sended ? 1 : 0].join(","));
    const blob = new Blob(["\uFEFF" + head + "\n" + body.join("\n")], { type:"text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "betteriot-data-" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    toast("ok", "已导出 " + all.length + " 行 CSV");
  });

  if (!S.data.paused) startLiveTimer();
}

function startLiveTimer(){
  stopLiveTimer();
  liveTimer = setInterval(async () => {
    if (S.view !== "data" || S.data.paused) { stopLiveTimer(); return; }
    await api.pollLatest();
    S.status = await api.getStatus();
    renderSvcCluster();
    /* 只更新表格与计数，避免整页重绘打断阅读 */
    const tbody = $("#view table.tbl tbody");
    if (!tbody) return;
    const fresh = DB.dataRows.filter(r => {
      if (S.data.code !== "all" && r.driveCode !== S.data.code) return false;
      if (S.data.q && (r.dataName + " " + r.dataCode + " " + r.driveCode).toLowerCase().indexOf(S.data.q.toLowerCase()) < 0) return false;
      return true;
    }).slice(0, S.data.size);
    if (S.data.page !== 1 || !fresh.length) return;
    tbody.innerHTML = fresh.map(r =>
      '<tr><td class="code">' + esc(r.driveCode) + '</td><td>' + esc(r.dataName) + '<div class="tbl-sub mono">' + esc(r.dataCode) + '</div></td>'
      + '<td class="num"><b>' + esc(r.dataValue) + '</b> <span class="tbl-sub">' + esc(r.unit) + '</span></td>'
      + '<td class="num mono">' + esc(fmtDateTime(r.gTime)) + '</td>'
      + '<td>' + (r.sended ? '<span class="tag ok">已上报</span>' : '<span class="tag warn">待上报</span>') + '</td></tr>').join("");
  }, 3200);
}

/* =============================================================
   启动
   ============================================================= */
(async function boot(){
  await refreshStatus(true);
  window.addEventListener("hashchange", route);
  $("#btn-refresh").addEventListener("click", () => { $("#btn-refresh").classList.add("loading"); refreshStatus(false).then(() => { $("#btn-refresh").classList.remove("loading"); route(); }); });
  if (!location.hash) location.hash = "#/overview";
  route();
})();
