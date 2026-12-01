# BetterIOT Web 配置端 测试执行报告

- 测试计划总数：**50000**（生成器：`Front/tests/plans/generate-plans.mjs`）
- 被测后端（api 类计划）：**http://192.168.8.203:5080**
- 已执行：**50000** 条；未执行：**0** 条
- 通过：**50000** 条（100.00%）
- 失败：**0** 条
- 页面操作类（type=ui）：26000 条，占计划总数 52.00%（要求 ≥ 50%）

## 按测试类型

| 类型 | 说明 | 计划 | 通过 | 失败 | 通过率 |
| --- | --- | ---: | ---: | ---: | ---: |
| ui | 页面操作（Vue 组件 + jsdom 真实交互） | 26000 | 26000 | 0 | 100.00% |
| unit | 前端领域逻辑（校验/转换/归一化） | 22500 | 22500 | 0 | 100.00% |
| api | 后端接口契约（真实 HTTP 调用） | 1500 | 1500 | 0 | 100.00% |

## 按功能模块

| 模块 | 计划 | 通过 | 失败 | 通过率 |
| --- | ---: | ---: | ---: | ---: |
| unit | 22500 | 22500 | 0 | 100.00% |
| devices | 16686 | 16686 | 0 | 100.00% |
| drives | 2978 | 2978 | 0 | 100.00% |
| overview | 2880 | 2880 | 0 | 100.00% |
| points | 2130 | 2130 | 0 | 100.00% |
| api | 1500 | 1500 | 0 | 100.00% |
| data | 708 | 708 | 0 | 100.00% |
| settings | 518 | 518 | 0 | 100.00% |
| auth | 100 | 100 | 0 | 100.00% |

## 按用例种类

| 种类 | 计划 | 通过 | 失败 |
| --- | ---: | ---: | ---: |
| ui.formFill | 15012 | 15012 | 0 |
| unit.validateDeviceForm | 13184 | 13184 | 0 |
| unit.validatePointRow | 5214 | 5214 | 0 |
| ui.search | 4468 | 4468 | 0 |
| ui.render | 3330 | 3330 | 0 |
| unit.validateConfig | 1834 | 1834 | 0 |
| api.request | 1500 | 1500 | 0 |
| ui.pointEdit | 1490 | 1490 | 0 |
| unit.normalizeKeys | 840 | 840 | 0 |
| unit.format | 630 | 630 | 0 |
| ui.formSave | 476 | 476 | 0 |
| unit.transportOf | 315 | 315 | 0 |
| unit.pointKindOf | 315 | 315 | 0 |
| ui.navigate | 288 | 288 | 0 |
| ui.rowAction | 170 | 170 | 0 |
| unit.roundTrip | 168 | 168 | 0 |
| ui.selectDevice | 144 | 144 | 0 |
| ui.paginate | 136 | 136 | 0 |
| ui.auth | 100 | 100 | 0 |
| ui.brandFilter | 72 | 72 | 0 |
| ui.export | 72 | 72 | 0 |
| ui.filter | 66 | 66 | 0 |
| ui.drawerClose | 48 | 48 | 0 |
| ui.confirm | 48 | 48 | 0 |
| ui.expand | 24 | 24 | 0 |
| ui.pause | 24 | 24 | 0 |
| ui.copyJson | 16 | 16 | 0 |
| ui.toggle | 16 | 16 | 0 |

## 失败明细

无失败用例。
