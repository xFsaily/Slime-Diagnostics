# 调试模块与上游对接

本版基于 [SlimeVR Server 21.1.0](../UPSTREAM.md)。升级前先核对[协议](../../diagnostics-protocol/README.md)和[回归基线](baseline.json)。改动后按[复测清单](README.md#如何复测)检查。

## 串口与配对

[串口服务](../../server/core/src/main/java/dev/slimevr/diagnostics/serial/DiagnosticSerialService.kt)通过 [SerialLink](../../server/core/src/main/java/dev/slimevr/diagnostics/serial/SerialLink.kt)访问设备。[桌面适配器](../../server/desktop/src/main/java/dev/slimevr/desktop/diagnostics/serial/DesktopPort.kt)负责实际串口。

- 同一个端口一次只允许一个任务操作。换板后即使 COM 号相同，旧会话也必须失效。另一端口应能继续收发。
- 区分信道 0 和未知值，保留新旧固件的配对格式。登记后先回读，再用目标接收器的新姿态确认无线连接。
- 用[串口模拟](../../server/core/src/test/java/dev/slimevr/diagnostics/SerialSimulation.kt)检查拔插、占用和错误恢复。

## HID 与追踪器

[桌面 HID 管理器](../../server/desktop/src/main/java/dev/slimevr/desktop/tracking/trackers/hid/DesktopHIDManager.kt)负责读取。[输入解析](../../server/core/src/main/java/dev/slimevr/diagnostics/hid/HidInput.kt)、[槽位绑定](../../server/core/src/main/java/dev/slimevr/diagnostics/hid/HidBinding.kt)和[无线姿态确认](../../server/core/src/main/java/dev/slimevr/diagnostics/hid/WirelessPoseMonitor.kt)分开处理。

接收器可以复用配对编号。换板时要使旧绑定失效，按硬件 ID 关联名称和状态。[前端](../../gui/src/diagnostics/tracker-state.ts)还会核对当前服务的设备 ID。测试时覆盖编号复用、断线重连、不同接收器和 USB 直连，避免把旧数据当成新姿态。

## 前端与桌面

[页面入口](../../gui/src/diagnostics/entry.ts)和[路由](../../gui/src/diagnostics/routes.ts)保留旧快捷方式、设置路径和存储键。[界面](../../gui/src/diagnostics/ui)通过[宿主适配层](../../gui/src/diagnostics/host)取得实时状态，通过[调试连接](../../gui/src/diagnostics/provider.tsx)发起请求。

Electron 的[桥接层](../../gui/electron/diagnostics/bridge.ts)校验窗口和调用来源，[桌面服务](../../gui/electron/diagnostics/services.ts)处理 USB、刷写与日志操作。操作失败时报告错误，避免自动重复刷写。修改[启动流程](../../gui/electron/diagnostics/startup.ts)或[托盘](../../gui/electron/diagnostics/tray.ts)后，验证单实例、端口冲突、快速重开和绿色版数据目录。

## 日志与监控

[日常采样](../../server/core/src/main/java/dev/slimevr/diagnostics/SlimeTrackerMonitor.kt)读取追踪器状态，[动作观察](../../server/core/src/main/java/dev/slimevr/diagnostics/SlimeMotionObserver.kt)和 [HID 适配器](../../server/core/src/main/java/dev/slimevr/diagnostics/SlimeHidAdapter.kt)提供深度录制数据。保留原有姿态计算和数据通路。

[记录与归档](../../server/core/src/main/java/dev/slimevr/diagnostics/logging)应区分零值与缺失值，分开管理日常采样和深度录制。修改字段时，同步检查导出说明、设备代号和旧格式兼容性。用 [JVM 样本](../../tools/DiagnosticLogSmoke.java)和[桌面导出测试](../../gui/scripts/diagnostic-log-smoke.mjs)验证完整链路。
