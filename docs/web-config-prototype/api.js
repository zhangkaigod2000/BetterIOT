/* =============================================================
   api.js — 接口占位层（形状 = BetterIOT.Service 真实 Minimal API）
   只返回 mock 数据，不接后端；接真实后端时把 delay() 换成 fetch()，
   函数名、参数、返回结构保持不变即可（见每个函数上的 TODO）。
   ============================================================= */
"use strict";

function delay(ms){ return new Promise(r => setTimeout(r, ms)); }
function clone(o){ return JSON.parse(JSON.stringify(o)); }
function findDevice(code){ return DB.devices.find(d => d.code === code); }
function driveByType(t){ return DRIVE_ROWS.find(d => d[2] === t); }

/* 设备编号校验，与后端 SafeCode 一致：仅字母数字下划线连字符，禁止路径穿越 */
function safeCode(code){
  if (!code) return null;
  if (/[\\/:*?"<>|]/.test(code) || code !== code.trim()) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return null;
  return code;
}

const api = {

  /* GET /api/config */
  async getConfig(){
    await delay(220);
    // TODO: replace with fetch('/api/config').then(r=>r.json())
    return clone(DB.config);
  },

  /* PUT /api/config —— 返回后端同样的 note */
  async putConfig(cfg){
    await delay(420);
    if (cfg.UdpListenPort < 0 || cfg.UdpListenPort > 65535) {
      const err = new Error("UdpListenPort 必须在 0-65535 之间"); err.status = 400; throw err;
    }
    if (!cfg.WebUrl || !/^https?:\/\//.test(cfg.WebUrl)) {
      const err = new Error("WebUrl 必须是 http:// 或 https:// 开头的监听地址"); err.status = 400; throw err;
    }
    if (!/^(0\.0\.0\.0|\[::\])/.test((cfg.WebUrl.match(/\/\/([^:]+)/) || [])[1] || "") && !cfg.WebApiKey) {
      // 仅本机监听时允许不鉴权，与 README 中的安全约定一致
    } else if (!cfg.WebApiKey) {
      const err = new Error("对外监听必须设置 WebApiKey，否则任何人都能改配置并读到 MQTT 密码与 InfluxDB token");
      err.status = 400; throw err;
    }
    DB.config = clone(cfg);
    DB.status.mqttEnable = cfg.MQTTEnable;
    DB.status.influxEnable = cfg.InfluxEnable;
    DB.status.udpEnable = cfg.UdpEnable;
    DB.status.udpPort = cfg.UdpListenPort;
    // TODO: replace with fetch('/api/config',{method:'PUT',body:JSON.stringify(cfg)})
    return { ok:true, config: clone(DB.config), note:"MQTT / InfluxDB / UDP 等运行参数需重启服务后生效" };
  },

  /* GET /api/drives */
  async getDrives(){
    await delay(260);
    // TODO: replace with fetch('/api/drives')
    return DRIVE_ROWS.slice().sort((a,b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
      .map(r => ({ DriveBrand:r[0], DriveName:r[1], DriveType:r[2], Version:r[3], DrivePath:r[4], DriveStartFile:r[5], ConfigClassName:r[6], transport:r[7] }));
  },

  /* GET /api/devices —— DeviceInfo 视图模型 */
  async getDevices(){
    await delay(300);
    // TODO: replace with fetch('/api/devices')
    return DB.devices.map(d => ({
      DriveCode: d.code, DriveType: d.driveType, ReMark: d.remark,
      CycleTime: d.cycleTime, Running: d.running, LastSeen: d.lastSeen
    }));
  },

  /* GET /api/devices/{code} —— 配置文件原文 */
  async getDevice(code){
    await delay(240);
    const d = findDevice(code);
    if (!d) { const e = new Error("设备配置不存在"); e.status = 404; throw e; }
    // TODO: replace with fetch('/api/devices/' + code)
    return clone(d);
  },

  /* PUT /api/devices/{code} —— 保存后后端会自动重启该驱动 */
  async putDevice(code, data){
    await delay(520);
    const safe = safeCode(code);
    if (!safe) { const e = new Error("设备编号不合法（仅允许字母、数字、下划线、连字符）"); e.status = 400; throw e; }
    if (!data.DriveType) { const e = new Error("配置缺少 DriveType"); e.status = 400; throw e; }
    if (!driveByType(data.DriveType)) { const e = new Error("DriveType 不在 DriveList.json 中: " + data.DriveType); e.status = 400; throw e; }

    let cycle = Number(data.CycleTime) || 1000;
    if (cycle < 100) cycle = 1000;   // 与后端一致：过小周期回落到 1000ms

    const d = findDevice(safe) || { code: safe };
    d.code = safe;
    d.driveType = data.DriveType;
    d.remark = data.ReMark || "";
    d.cycleTime = cycle;
    d.conn = data.conn || {};
    if (data.points) { d.points = data.points; d.pointKind = data.pointKind || d.pointKind || "results"; }
    if (!findDevice(safe)) DB.devices.push(d);
    DB.devices.sort((a,b) => a.code.localeCompare(b.code));

    /* 模拟后端 status.StopDevice + status.StartDevice */
    d.running = true;
    d.lastSeen = null;
    if (!DB.status.runningDrives.includes(safe)) DB.status.runningDrives.push(safe);
    DB.events.unshift({ time:new Date().toISOString(), level:"info", source:"ConfigApi", code:safe,
      text:"设备配置已保存，驱动自动重启（PUT /api/devices/" + safe + "）" });

    // TODO: replace with fetch('/api/devices/' + safe,{method:'PUT',body:JSON.stringify(payload)})
    return { ok:true, started:true, device:{ DriveCode:safe, DriveType:d.driveType, ReMark:d.remark, CycleTime:d.cycleTime, Running:d.running, LastSeen:d.lastSeen } };
  },

  /* DELETE /api/devices/{code} */
  async deleteDevice(code){
    await delay(360);
    const safe = safeCode(code);
    if (!safe) { const e = new Error("设备编号不合法"); e.status = 400; throw e; }
    const idx = DB.devices.findIndex(d => d.code === safe);
    if (idx < 0) { const e = new Error("设备配置不存在"); e.status = 404; throw e; }
    DB.devices.splice(idx, 1);
    DB.status.runningDrives = DB.status.runningDrives.filter(c => c !== safe);
    delete DB.status.online[safe];
    // TODO: replace with fetch('/api/devices/' + safe,{method:'DELETE'})
    return { ok:true };
  },

  /* POST /api/devices/{code}/start */
  async startDevice(code){
    await delay(480);
    const d = findDevice(code);
    if (!d) { const e = new Error("设备配置不存在"); e.status = 404; throw e; }
    if (d.running) { const e = new Error("该设备的驱动进程已在运行"); e.status = 409; throw e; }
    d.running = true;
    if (!DB.status.runningDrives.includes(code)) DB.status.runningDrives.push(code);
    DB.events.unshift({ time:new Date().toISOString(), level:"info", source:"DriveStatusService", code,
      text:"驱动启动成功：" + (driveByType(d.driveType) ? "Drive." + driveByType(d.driveType)[4] + ".dll" : "驱动进程") });
    // TODO: replace with fetch('/api/devices/' + code + '/start',{method:'POST'})
    return { ok:true, started:true };
  },

  /* POST /api/devices/{code}/stop */
  async stopDevice(code){
    await delay(420);
    const d = findDevice(code);
    if (!d) { const e = new Error("设备配置不存在"); e.status = 404; throw e; }
    if (!d.running) { const e = new Error("该设备当前没有运行中的驱动进程"); e.status = 409; throw e; }
    d.running = false;
    d.lastSeen = null;
    DB.status.runningDrives = DB.status.runningDrives.filter(c => c !== code);
    delete DB.status.online[code];
    DB.events.unshift({ time:new Date().toISOString(), level:"warn", source:"DriveStatusService", code, text:"驱动进程已停止（POST /api/devices/" + code + "/stop）" });
    // TODO: replace with fetch('/api/devices/' + code + '/stop',{method:'POST'})
    return { ok:true, stopped:true };
  },

  /* GET /api/status */
  async getStatus(){
    await delay(200);
    // TODO: replace with fetch('/api/status')
    DB.status.serverTime = new Date().toISOString();
    DB.status.runningDrives = DB.devices.filter(d => d.running).map(d => d.code);
    return clone(DB.status);
  },

  /* 原型专用：模拟一次数据推送（真实系统由 NetMQ 总线驱动，Web 端只读 /api/status 与缓存） */
  async pollLatest(){
    await delay(120);
    // TODO: replace with fetch('/api/status') + 本地缓存查询接口（规划中的 GET /api/data?limit=）
    const live = DB.devices.filter(d => d.running && d.points.length);
    if (!live.length) return [];
    const d = live[Math.floor(Math.random() * live.length)];
    const p = d.points[Math.floor(Math.random() * d.points.length)];
    const val = p.dataType === "BOOL" ? (Math.random() > .3 ? "1" : "0")
      : p.dataType === "STRING" ? "B-2026-1128"
      : (function(){
          const lo = p.min !== undefined ? p.min : 1, hi = p.max !== undefined ? p.max : 100;
          const dec = p.decimals !== undefined ? p.decimals : 2;
          return (lo + Math.random() * (hi - lo)).toFixed(dec);
        })();
    const row = { id:"live" + Date.now(), driveCode:d.code, driveType:d.driveType, dataName:p.name,
      dataCode:p.address, dataValue:val, unit:p.unit || "", gTime:new Date().toISOString(), sended:false };
    DB.dataRows.unshift(row);
    if (DB.dataRows.length > 200) DB.dataRows.length = 200;
    DB.status.pendingRows += 1;
    if (d.running) DB.status.online[d.code] = new Date().toISOString();
    return [row];
  }
};

window.api = api;
