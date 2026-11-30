/* =============================================================
   mock.js — 原型唯一数据源（模拟数据，不接真实后端）
   字段命名与 BetterIOT 仓库保持一致：
     DriveList.json  -> DB.drives
     Config.json     -> DB.config
     DriveConfig/*.json -> DB.devices（conn 为协议连接参数，points 为采集点位）
     /api/status     -> DB.status
     IOTData         -> DB.dataRows
   ============================================================= */
"use strict";

/* ---------- 工具 ---------- */
function pad(n){ return n < 10 ? "0" + n : "" + n; }
function agoISO(sec){ return new Date(Date.now() - sec * 1000).toISOString(); }
/* 轻量随机游走，保证数值在合理区间内连续变化 */
function walk(prev, min, max, step){
  let v = prev + (Math.random() * 2 - 1) * step;
  if (v < min) v = min; if (v > max) v = max;
  return v;
}

/* ---------- 驱动与协议库（来源：BetterIOT.Service/DriveList.json 全量 45 项） ---------- */
/* [brand, name, type, version, path, startFile, configClass, transport] */
const DRIVE_ROWS = [
  ["AllenBradley","AllenBradley PLC Logix Tcp","AllenBradley_PLC_Logix_Tcp","1.0.1","AllenBradley.PLC.LogixTcp","Drive.AllenBradley.PLC.LogixTcp.dll","AllenBradleyNetConfig","net"],
  ["AllenBradley","AllenBradley PLC MicroCip","AllenBradley_PLC_MicroCip","1.0.1","AllenBradley.PLC.MicroCip","Drive.AllenBradley.PLC.MicroCip.dll","AllenBradleyMicroCipConfig","serial"],
  ["FATEK(永宏)","FATEK(永宏)编程口转TCP","FATEK_PLC_ProgrameOverTcp","1.0.1","FATEK.PLC.ProgrameOverTcp","Drive.FATEK.PLC.ProgrameOverTcp.dll","FatekProgramOverTcpConfig","net"],
  ["FATEK(永宏)","FATEK(永宏)编程口","FATEK_PLC_ProgramPort","1.0.1","FATEK.PLC.ProgramPort","Drive.FATEK.PLC.ProgramPort.dll","FatekProgramConfig","serial"],
  ["Fuji(富士)","Fuji(富士)SPB接口","Fuji_PLC_SPB","1.0.1","Fuji.PLC.SPB","Drive.Fuji.PLC.SPB.dll","FujiSPBConfig","serial"],
  ["Fuji(富士)","Fuji(富士)SPB转TCP","Fuji_PLC_SPBOverTcp","1.0.1","Fuji.PLC.SPBOverTcp","Drive.Fuji.PLC.SPBOverTcp.dll","FujiSPBOverTcpConfig","net"],
  ["Haas(哈斯)","Haas(哈斯) CNC 串口","Haas_CNC_Serial","1.0.1","Haas.CNC.Serial","Drive.Haas.CNC.Serial.dll","HaasCncConfig","serial"],
  ["Internal","模拟测试驱动","TestSimulator","1.0.1","TestDrive","TestDrive.dll","ConfigBase","none"],
  ["Keyence(基恩士)","基恩士 MC-3E (ASCII)","Keyence_PLC_MC_3E_ASCII","1.0.1","Keyence.PLC.MC_3E_ASCII","Drive.Keyence.PLC.MC_3E_ASCII.dll","KeyenceMcAsciiNetConfig","net"],
  ["Keyence(基恩士)","基恩士 MC-3E (Binary)","Keyence_PLC_MC_3E_Binary","1.0.1","Keyence.PLC.MC_3E_Binary","Drive.Keyence.PLC.MC_3E_Binary.dll","KeyenceMcNetConfig","net"],
  ["Keyence(基恩士)","基恩士 Nano(ASCII)","Keyence_PLC_Nano_ASCII","1.0.1","Keyence.PLC.Nano_ASCII","Drive.Keyence.PLC.Nano_ASCII.dll","KeyenceNanoSerialConfig","serial"],
  ["Keyence(基恩士)","基恩士 Nano(ASCII) 转TCP","Keyence_PLC_Nano_SerialOverTcp","1.0.1","Keyence.PLC.Nano_SerialOverTcp","Drive.Keyence.PLC.Nano_SerialOverTcp.dll","KeyenceNanoSerialOverTcpConfig","net"],
  ["LSIS","LSIS XGB Cnet","LSIS_PLC_XGBC_net","1.0.1","LSIS.PLC.XGBC_net","Drive.LSIS.PLC.XGBC_net.dll","XGBCnetConfig","serial"],
  ["LSIS","LSIS XGB CnetOverTcp","LSIS_PLC_XGBC_netOverTcp","1.0.1","LSIS.PLC.XGBC_netOverTcp","Drive.LSIS.PLC.XGBC_netOverTcp.dll","XGBCnetOverTcpConfig","net"],
  ["LSIS","LSIS XGB Fast Enet","LSIS_PLC_XGB_FastEnet","1.0.1","LSIS.PLC.XGBFastEnet","Drive.LSIS.PLC.XGB_FastEnet.dll","XGBFastEnetConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC A1EAsciiNet","Mitsubishi_PLC_A1EAsciiNet","1.0.1","Mitsubishi.PLC.A1EAsciiNet","Drive.Mitsubishi.PLC.A1EAsciiNet.dll","MelsecA1EAsciiNetConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC A1ENetBinary","Mitsubishi_PLC_A1ENetBinary","1.0.1","Mitsubishi.PLC.A1ENetBinary","Drive.Mitsubishi.PLC.A1ENetBinary.dll","MelsecA1ENetConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC Melsec 串口","Mitsubishi_PLC_Melsec_Serial","1.0.1","Mitsubishi.PLC.Melsec_Serial","Drive.Mitsubishi.PLC.Melsec_Serial.dll","MelsecSerialConfig","serial"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC Melsec3C","Mitsubishi_PLC_Melsec3C","1.0.1","Mitsubishi.PLC.Melsec3C","Drive.Mitsubishi.PLC.Melsec3C.dll","Melsec3CConfig","serial"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC Melsec3COverTcp","Mitsubishi_PLC_Melsec3COverTcp","1.0.1","Mitsubishi.PLC.Melsec3COverTcp","Drive.Mitsubishi.PLC.Melsec3COverTcp.dll","Melsec3COverTcpConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC MelsecFx Links","Mitsubishi_PLC_MelsecFx_Links","1.0.1","Mitsubishi.PLC.MelsecFx_Links","Drive.Mitsubishi.PLC.MelsecFx_Links.dll","MelsecLinksConfig","serial"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC MelsecFx_LinksOverTcp","Mitsubishi_PLC_MelsecFx_LinksOverTcp","1.0.1","Mitsubishi.PLC.MelsecFx_LinksOverTcp","Drive.Mitsubishi.PLC.MelsecFx_LinksOverTcp.dll","MelsecLinksOverTcpConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC MelsecFx_SerialOverTcp","Mitsubishi_PLC_MelsecFx_SerialOverTcp","1.0.1","Mitsubishi.PLC.MelsecFx_SerialOverTcp","Drive.Mitsubishi.PLC.MelsecFx_SerialOverTcp.dll","MelsecFxSerialOverTcpConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC MelsecMc Udp","Mitsubishi_PLC_MelsecMc_Udp","1.0.1","Mitsubishi.PLC.MelsecMc_Udp","Drive.Mitsubishi.PLC.MelsecMc_Udp.dll","MelsecMcUdpConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC MelsecMcAscii Udp","Mitsubishi_PLC_MelsecMcAscii_Udp","1.0.1","Mitsubishi.PLC.MelsecMcAscii_Udp","Drive.Mitsubishi.PLC.MelsecMcAscii_Udp.dll","MelsecMcAsciiUdpConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC MelsecMcAsciiNet","Mitsubishi_PLC_MelsecMcAsciiNet","1.0.1","Mitsubishi.PLC.MelsecMcAsciiNet","Drive.Mitsubishi.PLC.MelsecMcAsciiNe.dll","MelsecMcAsciiNetConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC MelsecR Binary","Mitsubishi_PLC_MelsecR_Binary","1.0.1","Mitsubishi.PLC.MelsecR_Binary","Drive.Mitsubishi.PLC.MelsecR_Binary.dll","MelsecRBinaryConfig","net"],
  ["Mitsubishi(三菱)","Mitsubishi(三菱) PLC Melsec_Binary","Mitsubishi_PLC_Melsec_Binary","1.0.1","Mitsubishi.PLC.Melsec_Binary","Drive.Mitsubishi.PLC.Melsec_Binary.dll","MelsecBinaryConfig","net"],
  ["Omron(欧姆龙)","Omron(欧姆龙)PLC CipNet","Omron_PLC_CipNet","1.0.1","Omron.PLC.CipNet","Drive.Omron.PLC.CipNet.dll","OmronCipNetConfig","net"],
  ["Omron(欧姆龙)","Omron(欧姆龙)PLC FinsHostLink","Omron_PLC_FinsHostLink","1.0.1","Omron.PLC.FinsHostLink","Drive.Omron.PLC.FinsHostLink.dll","OmronHostLinkConfig","serial"],
  ["Omron(欧姆龙)","Omron(欧姆龙)PLC FinsHostLinkOverTCP","Omron_PLC_FinsHostLinkOverTCP","1.0.1","Omron.PLC.FinsHostLinkOverTCP","Drive.Omron.PLC.FinsHostLinkOverTCP.dll","OmronHostLinkOverTcpConfig","net"],
  ["Omron(欧姆龙)","Omron(欧姆龙)PLC FinsTcp","Omron_PLC_FinsTcp","1.0.1","Omron.PLC.FinsTcp","Drive.Omron.PLC.FinsTcp.dll","OmronFinsNetConfig","net"],
  ["Omron(欧姆龙)","Omron(欧姆龙)PLC FinsUdp","Omron_PLC_FinsUdp","1.0.1","Omron.PLC.FinsUdp","Drive.Omron.PLC.FinsUdp.dll","OmronFinsUdpConfig","net"],
  ["Other","DLT645 2007","DLT645_2007","1.0.1","DLT645","Drive.DLT645.dll","DLT645Config","serial"],
  ["Other","ModbusRTU","ModBusRTU","1.0.1","ModbusRTU","Drive.ModbusRTU.dll","ModBusRTUConfig","serial"],
  ["Other","消防远程监控系统报警传输网络通信协议","GBxfxy","1.0.1","GBxfxy","Drive.GBxfxy.dll","GBxfxyConfig","net"],
  ["Panasonic(松下)","Panasonic(松下)PLC MC_3E_Binary","Panasonic_PLC_MC_3E_Binary","1.0.1","Panasonic.PLC.MC_3E_Binary","Drive.Panasonic.PLC.MC_3E_Binary.dll","PanasonicMcNetConfig","net"],
  ["Panasonic(松下)","Panasonic(松下)PLC Mewtocol","Panasonic_PLC_Mewtocol","1.0.1","Panasonic.PLC.Mewtocol","Drive.Panasonic.PLC.Mewtocol.dll","PanasonicMewtocolConfig","serial"],
  ["Panasonic(松下)","Panasonic(松下)PLC MewtocolOverTcp","Panasonic_PLC_MewtocolOverTcp","1.0.1","Panasonic.PLC.MewtocolOverTcp","Drive.Panasonic.PLC.MewtocolOverTcp.dll","PanasonicMewtocolOverTcpConfig","net"],
  ["Siemens(西门子)","Siemens PLC FetchWrite","Siemens_PLC_FetchWrite","1.0.1","Siemens.FetchWrite","Drive.Siemens.PLC.FetchWrite.dll","SiemensFetchWriteConfig","net"],
  ["Siemens(西门子)","Siemens(西门子)PLC MPI","Siemens_PLC_MPI","1.0.1","Siemens.PLC.MPI","Drive.Siemens.PLC.MPI.dll","SiemensMPIConfig","serial"],
  ["Siemens(西门子)","Siemens(西门子)PLC OPCUA","Siemens_PLC_OPCUA","1.0.1","Siemens.PLC.OPCUA","Drive.Siemens.PLC.OPCUA.dll","OPCUAConfig","net"],
  ["Siemens(西门子)","Siemens(西门子)PLC PPI","Siemens_PLC_PPI","1.0.1","Siemens.PLC.PPI","Drive.Siemens.PLC.PPI.dll","SiemensPPIConfig","serial"],
  ["Siemens(西门子)","Siemens(西门子)PLC PPIOverTcp","Siemens_PLC_PPIOverTcp","1.0.1","Siemens.PLC.PPIOverTcp","Drive.Siemens.PLC.PPIOverTcp.dll","SiemensPPIOverTcpConfig","net"],
  ["Siemens(西门子)","Siemens(西门子)PLC S7Net","Siemens_PLC_S7Net","1.0.1","Siemens.PLC.S7Net","Drive.Siemens.PLC.S7Net.dll","S7NetConfig","net"]
];

/* ---------- 点位表结构：不同协议的 Results/Commands 字段不同，按 kind 切换列 ---------- */
const POINT_SCHEMA = {
  results: {
    label: "Results（Hsl / S7Net 类驱动）",
    cols: [
      { key:"name", label:"名称 Name", w:"18%" },
      { key:"db", label:"数据块 DB", w:"9%" },
      { key:"start", label:"起始位 Start", w:"10%" },
      { key:"len", label:"长度 Len", num:true },
      { key:"dataType", label:"数据类型 DataType", type:"select", options:["BOOL","SHORT","USHORT","INT","FLOAT","DOUBLE","LONG","ULONG","STRING"] },
      { key:"format", label:"格式 Format", w:"9%" },
      { key:"address", label:"上报地址 Address" },
      { key:"unit", label:"单位 Unit", w:"8%" }
    ]
  },
  tags: {
    label: "Tags（TestSimulator 模拟驱动）",
    cols: [
      { key:"name", label:"名称 Name", w:"20%" },
      { key:"address", label:"数据代码 Address", w:"14%" },
      { key:"unit", label:"单位 Unit", w:"10%" },
      { key:"min", label:"下限 Min", num:true, type:"number" },
      { key:"max", label:"上限 Max", num:true, type:"number" },
      { key:"decimals", label:"小数位", num:true, type:"number" }
    ]
  },
  modbus: {
    label: "Commands → Results（ModBusRTU）",
    cols: [
      { key:"name", label:"结果名称 Name", w:"16%" },
      { key:"addr", label:"从站地址 Addr", w:"9%" },
      { key:"gcode", label:"功能码 GCode", w:"9%" },
      { key:"startR", label:"起始寄存器 StartR", w:"11%" },
      { key:"readLen", label:"读取长度 ReadLen", num:true },
      { key:"expressions", label:"换算表达式 Expressions" },
      { key:"address", label:"上报地址 Address", w:"12%" },
      { key:"unit", label:"单位 Unit", w:"8%" }
    ]
  },
  dlt645: {
    label: "Commands（DLT645 2007 电表数据标识）",
    cols: [
      { key:"name", label:"名称 Name", w:"18%" },
      { key:"devNO", label:"表地址 DevNO", w:"14%" },
      { key:"dataAddress", label:"数据标识 DataAddress", w:"14%" },
      { key:"byteCount", label:"字节数 ByteCount", num:true },
      { key:"xj", label:"项次 Xj", w:"8%" },
      { key:"address", label:"上报地址 Address" },
      { key:"unit", label:"单位 Unit", w:"8%" }
    ]
  },
  none: { label: "该协议为固定报文，无需配置点位", cols: [] }
};

/* ---------- 设备（对应 DriveConfig/{设备编号}.json） ---------- */
const DB = {
  config: {
    MQTTEnable: true,
    MQTTerver: "192.168.3.158",
    MQTTPort: 1883,
    ClientId: "betteriot-edge-01",
    MQTTUsr: "betteriot",
    MQTTPsw: "iot@2026#edge",
    Topic_IOTDATA: "betteriot/iotdata",

    InfluxEnable: true,
    InfluxUrl: "http://127.0.0.1:8086",
    InfluxToken: "bIot-edge-01-token-9f3c27",
    InfluxOrg: "betteriot",
    InfluxBucket: "iotdata",

    UdpEnable: true,
    UdpListenPort: 5097,

    WebUrl: "http://127.0.0.1:5080",
    WebApiKey: ""
  },

  devices: [
    {
      code:"CNC-HAAS-02", driveType:"Haas_CNC_Serial",
      remark:"2# 加工中心 Haas Mini-Mill，主轴负载与运行状态",
      cycleTime:2000, running:true, lastSeen:agoISO(6), pointKind:"none",
      conn:{ PortName:"COM2", BaudRate:9600, Parity:"None", DataBits:8, StopBits:"One", Timeout:3000 },
      points:[]
    },
    {
      code:"METER-A1", driveType:"DLT645_2007",
      remark:"A 栋总进电表，DLT645-2007 规约，用于能耗分摊",
      cycleTime:10000, running:true, lastSeen:agoISO(11), pointKind:"dlt645",
      conn:{ PortName:"COM3", BaudRate:2400, Parity:"Even", DataBits:8, StopBits:"One" },
      points:[
        { name:"正向有功总电量", devNO:"000000000001", dataAddress:"00 01 00 00", byteCount:4, xj:"01", address:"ENERGY_TOTAL", unit:"kWh" },
        { name:"A 相电压", devNO:"000000000001", dataAddress:"02 01 01 00", byteCount:2, xj:"01", address:"VOLT_A", unit:"V" },
        { name:"A 相电流", devNO:"000000000001", dataAddress:"02 01 02 00", byteCount:3, xj:"01", address:"CURR_A", unit:"A" },
        { name:"总有功功率", devNO:"000000000001", dataAddress:"02 02 01 00", byteCount:4, xj:"01", address:"POWER_TOTAL", unit:"kW" }
      ]
    },
    {
      code:"MODBUS-RTU-07", driveType:"ModBusRTU",
      remark:"7# 注塑机冷却水流量计 + 温控仪表（RS485 总线，3 个从站）",
      cycleTime:3000, running:true, lastSeen:agoISO(4), pointKind:"modbus",
      conn:{ PortName:"COM4", BaudRate:9600, Parity:"None", DataBits:8, StopBits:"One" },
      points:[
        { name:"冷却水瞬时流量", addr:"0x03", gcode:"0x03", startR:"40001", readLen:2, expressions:"([0]+[1])/10", address:"FLOW_COOL", unit:"m³/h" },
        { name:"模温机设定温度", addr:"0x04", gcode:"0x03", startR:"40010", readLen:1, expressions:"[0]/10", address:"TEMP_SET", unit:"C" },
        { name:"模温机实际温度", addr:"0x04", gcode:"0x03", startR:"40011", readLen:1, expressions:"[0]/10", address:"TEMP_ACT", unit:"C" },
        { name:"液压系统压力", addr:"0x05", gcode:"0x03", startR:"40020", readLen:2, expressions:"([0]*256+[1])/100", address:"PRESS_HYD", unit:"MPa" },
        { name:"设备运行状态", addr:"0x05", gcode:"0x01", startR:"00012", readLen:1, expressions:"[0]", address:"RUN_FLAG", unit:"" }
      ]
    },
    {
      code:"PRESS-OMR-03", driveType:"Omron_PLC_FinsTcp",
      remark:"3# 冲压线欧姆龙 CP2H，压力与模具计数（检修中已停用）",
      cycleTime:5000, running:false, lastSeen:null, pointKind:"results",
      conn:{ IP:"192.168.3.62", Port:9600, IoControl:"0", CpuNetwork:"9", NodeId:"1" },
      points:[
        { name:"冲压压力", db:"D100", start:"0", len:2, dataType:"FLOAT", format:"F1", address:"PRESS_MAIN", unit:"kN" },
        { name:"模具累计次数", db:"D120", start:"0", len:2, dataType:"INT", format:"", address:"DIE_COUNT", unit:"次" },
        { name:"安全门状态", db:"200", start:"5", len:1, dataType:"BOOL", format:"", address:"SAFETY_DOOR", unit:"" }
      ]
    },
    {
      code:"S7TEST01", driveType:"Siemens_PLC_S7Net",
      remark:"离线故障隔离测试：网络中无真实 PLC，验证单个驱动失败不影响整体",
      cycleTime:5000, running:true, lastSeen:null, pointKind:"results",
      conn:{ IP:"192.168.3.250", Port:102, PLCModel:"S1500" },
      points:[
        { name:"炉温", db:"DB1", start:"0", len:4, dataType:"FLOAT", format:"F2", address:"DB1.0", unit:"C" },
        { name:"腔压", db:"DB1", start:"4", len:4, dataType:"FLOAT", format:"F3", address:"DB1.4", unit:"MPa" },
        { name:"循环周期", db:"DB1", start:"8", len:4, dataType:"INT", format:"", address:"DB1.8", unit:"s" },
        { name:"运行状态", db:"DB1", start:"12", len:1, dataType:"BOOL", format:"", address:"DB1.12", unit:"" },
        { name:"批次号", db:"DB2", start:"0", len:16, dataType:"STRING", format:"", address:"DB2.0", unit:"" }
      ]
    },
    {
      code:"SIM001", driveType:"TestSimulator",
      remark:"模拟测试设备，用于验证全链路",
      cycleTime:3000, running:true, lastSeen:agoISO(3), pointKind:"tags",
      conn:{},
      points:[
        { name:"温度", address:"TEMP01", unit:"C", min:20, max:80, decimals:2 },
        { name:"压力", address:"PRES01", unit:"MPa", min:0.1, max:1.2, decimals:3 },
        { name:"转速", address:"RPM01", unit:"rpm", min:800, max:3000, decimals:0 }
      ]
    },
    {
      code:"WELD-MEL-11", driveType:"Mitsubishi_PLC_Melsec_Binary",
      remark:"11# 焊接机器人三菱 FX5U，焊接电流与工位节拍",
      cycleTime:2000, running:true, lastSeen:agoISO(8), pointKind:"results",
      conn:{ IP:"192.168.3.41", Port:5000, Network:0, Station:1 },
      points:[
        { name:"焊接电流", db:"D500", start:"0", len:2, dataType:"FLOAT", format:"F1", address:"WELD_CURR", unit:"A" },
        { name:"焊接电压", db:"D502", start:"0", len:2, dataType:"FLOAT", format:"F1", address:"WELD_VOLT", unit:"V" },
        { name:"工位节拍", db:"D510", start:"0", len:2, dataType:"INT", format:"", address:"CYCLE_TIME", unit:"s" },
        { name:"报警代码", db:"D520", start:"0", len:1, dataType:"SHORT", format:"", address:"ALARM_CODE", unit:"" }
      ]
    }
  ],

  /* /api/status 形状 */
  status: {
    serverTime: new Date().toISOString(),
    mqttEnable: true,
    influxEnable: true,
    udpEnable: true,
    udpPort: 5097,
    runningDrives: ["CNC-HAAS-02","METER-A1","MODBUS-RTU-07","S7TEST01","SIM001","WELD-MEL-11"],
    online: {
      "CNC-HAAS-02": agoISO(6),
      "METER-A1": agoISO(11),
      "MODBUS-RTU-07": agoISO(4),
      "SIM001": agoISO(3),
      "WELD-MEL-11": agoISO(8)
    },
    cachedRows: 1284,
    pendingRows: 37
  },

  dataRows: [],
  events: [],

  /* 近 24 个 5 分钟窗口的上报速率（行/分钟）与未发送积压，用于总览与数据页趋势 */
  trend: {
    rate:   [18,19,20,21,20,22,23,24,23,25,26,24,21,19,17,18,20,22,24,26,27,26,25,24],
    pending:[0,0,1,0,2,3,5,4,2,1,0,0,3,9,17,24,21,12,6,3,1,0,2,1]
  }
};

/* ---------- 生成实时数据流（IOTData 形状：DriveCode/DriveType/DataName/DataCode/DataValue/Unit/GTime/Sended） ---------- */
(function seedDataRows(){
  const live = DB.devices.filter(d => d.running && d.points.length);
  const cursor = {};
  live.forEach(d => d.points.forEach(p => { cursor[p.address] = (p.min !== undefined ? (p.min + p.max) / 2 : 42); }));

  let t = Date.now();
  for (let i = 0; i < 64; i++) {
    const d = live[i % live.length];
    const p = d.points[(i * 3) % d.points.length];
    const base = cursor[p.address];
    let val;
    if (p.dataType === "BOOL") val = Math.random() > 0.25 ? "1" : "0";
    else if (p.dataType === "STRING") val = "B-2026-11" + (28 - (i % 6));
    else {
      const step = Math.max(Math.abs((p.max !== undefined ? p.max : base) - (p.min !== undefined ? p.min : 0)) * 0.03, 0.4);
      const next = walk(base, p.min !== undefined ? p.min : base * 0.6, p.max !== undefined ? p.max : base * 1.4, step);
      cursor[p.address] = next;
      const dec = p.decimals !== undefined ? p.decimals : (String(p.format || "").match(/\d/) ? parseInt(String(p.format).match(/\d/)[0], 10) : 2);
      val = next.toFixed(dec);
    }
    t -= (2500 + Math.random() * 4000);
    DB.dataRows.push({
      id: "d" + i,
      driveCode: d.code,
      driveType: d.driveType,
      dataName: p.name,
      dataCode: p.address,
      dataValue: val,
      unit: p.unit || "",
      gTime: new Date(t).toISOString(),
      sended: i > 3   /* 最近几条模拟为尚未上报，对应 pendingRows */
    });
  }
  DB.dataRows.reverse();
})();

/* ---------- 事件与告警（驱动退出 / 重启退避 / MQTT 重连 / Influx 写入） ---------- */
DB.events = [
  { time: agoISO(14),  level:"warn",  source:"DriveStatusService", code:"S7TEST01", text:"驱动进程退出（退出码 1），连接 192.168.3.250:102 超时；进入重启退避 1s" },
  { time: agoISO(45),  level:"info",  source:"MqttService",        code:"",         text:"MQTT 已上报 3 条数据 → betteriot/iotdata" },
  { time: agoISO(46),  level:"info",  source:"InfluxService",      code:"",         text:"InfluxDB 写入 3 条数据点（bucket=iotdata）" },
  { time: agoISO(78),  level:"warn",  source:"DriveStatusService", code:"S7TEST01", text:"重启退避 3s 后再次尝试连接，仍失败" },
  { time: agoISO(126), level:"error", source:"MqttService",        code:"",         text:"MQTT 连接中断（192.168.3.158:1883），本地缓存继续累积，恢复后按序补发" },
  { time: agoISO(150), level:"info",  source:"MqttService",        code:"",         text:"MQTT 重连成功，补发积压 24 条" },
  { time: agoISO(214), level:"info",  source:"Udp_Discovery",      code:"",         text:"UDP 5097 收到广播：EDGE-01 192.168.3.21 已被上位机发现" },
  { time: agoISO(320), level:"info",  source:"ConfigApi",          code:"MODBUS-RTU-07", text:"设备配置已保存，驱动自动重启（PUT /api/devices/MODBUS-RTU-07）" },
  { time: agoISO(410), level:"warn",  source:"IOTDataService",     code:"PRESS-OMR-03", text:"设备停机 12 分钟，该设备无数据上报，已跳过空点位" },
  { time: agoISO(520), level:"info",  source:"DriveStatusService", code:"WELD-MEL-11", text:"驱动启动成功：Drive.Mitsubishi.PLC.Melsec_Binary.dll" },
  { time: agoISO(640), level:"error", source:"InfluxService",      code:"",         text:"InfluxDB 写入失败（401 unauthorized），已切换为有界队列重试，未丢数据" },
  { time: agoISO(720), level:"info",  source:"ConfigApi",          code:"SIM001",   text:"新增设备配置 DriveConfig/SIM001.json（TestSimulator，周期 3000ms）" }
];

/* ---------- 派生统计（跨视图一致，全部由 DB 计算，不硬编码） ---------- */
function stats(){
  const totalPoints = DB.devices.reduce((s, d) => s + d.points.length, 0);
  const online = Object.keys(DB.status.online).length;
  const running = DB.status.runningDrives.length;
  const silent = DB.status.runningDrives.filter(c => !DB.status.online[c]);
  const rate = DB.trend.rate[DB.trend.rate.length - 1];
  return {
    devices: DB.devices.length,
    drives: DRIVE_ROWS.length,
    totalPoints,
    online, running, silent,
    rate,
    cached: DB.status.cachedRows,
    pending: DB.status.pendingRows,
    errors: DB.events.filter(e => e.level === "error").length,
    warns: DB.events.filter(e => e.level === "warn").length
  };
}

/* 供 api.js / app.js 使用 */
window.DB = DB;
window.DRIVE_ROWS = DRIVE_ROWS;
window.POINT_SCHEMA = POINT_SCHEMA;
window.stats = stats;
