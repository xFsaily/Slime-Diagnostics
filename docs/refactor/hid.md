# 第四阶段 HID 数据处理与追踪器状态关联

本次以 `04775b02` 为对照。应用仍使用 SlimeVR 21.1.0 宿主、Slime Diagnostics 21.1.3 设置和调试协议 v1。服务端沿用现有 core 模块，界面沿用原入口。没有新进程或额外的 HID 读取线程。

## 输入和身份

| 位置 | 职责 |
| --- | --- |
| [DesktopHIDManager](../../server/desktop/src/main/java/dev/slimevr/desktop/tracking/trackers/hid/DesktopHIDManager.kt) | 枚举并打开设备，读取整批字节，转交串口配对核验结果，通知移除。 |
| [HidInput](../../server/core/src/main/java/dev/slimevr/diagnostics/hid/HidInput.kt) | 每次接入建立独立会话。深度模式下先保留原始读取结果，再校验整批长度、处理地址登记、按槽位查找追踪器。每个会话复用解码缓冲区。 |
| [LegacyHidReport](../../server/core/src/main/java/dev/slimevr/diagnostics/hid/LegacyHidReport.kt) | 解析 16 字节报告，处理字节序、姿态坐标、单位与状态计数。输出只在当前回调中有效，异步保存应复制所需值。 |
| [HidBinding 与 HidSlots](../../server/core/src/main/java/dev/slimevr/diagnostics/hid/HidBinding.kt) | 管理设备重新接入、槽位复用和冲突失效。主界面设备流和调试页来源列表共用 `published` 条件。 |
| [WirelessPoseMonitor](../../server/core/src/main/java/dev/slimevr/diagnostics/hid/WirelessPoseMonitor.kt) | 在本次验证窗口内确认无线姿态，区分设备登记、普通报告、其他接收器的姿态和槽位冲突。 |
| [SlimeHidAdapter](../../server/core/src/main/java/dev/slimevr/diagnostics/SlimeHidAdapter.kt) | 创建宿主设备，把有效报告写入追踪器，通知配对和日志模块。保留 [HIDCommon](../../server/core/src/main/java/dev/slimevr/tracking/trackers/hid/HIDCommon.kt) 的共用调用入口。 |
| [前端状态关联](../../gui/src/diagnostics/tracker-state.ts) | 按设备 ID 与硬件 ID 核对来源，选择在线的实体传感器，关联接收器名单。由 [SolarXR 适配器](../../gui/src/diagnostics/host/tracker-connection.ts) 提供字段和状态判定。 |

接收器的槽位可以重复使用。相同槽位换了硬件 ID 时，旧设备先断开，新设备独立登记。串口核验只能使冲突的旧映射失效，不能单独建立 HID 路由。移除设备会关闭本次输入会话，旧会话迟到的数据不起作用。重新插入时，即使接收器序列号相同，也要等到新的登记与实际报告。

主界面和调试页都只列出槽位有效且已有追踪器的 HID 来源。设备可列出、追踪器在线和无线姿态已证实是三个不同状态。配对验证要求目标接收器、硬件 ID 和槽位同时匹配，并在验证开始后收到有效的新姿态。USB 直连、空旋转、填充和接收器定期登记都不能确认无线连接。

## 将来适配新宿主

1. 先核对原生读取的帧布局。当前解码器只支持这里的 16 字节格式。若上游更改帧结构，应显式选择对应的解码器，并复核各类报告的单位和状态字段。没有根据数据长度猜测新协议。
2. 通过 `HidBinding` 对接新设备对象。重点检查创建、复用、断开、传感器更新、计时与数据推送。当前统一使用硬件地址关联用户配置，USB 序列号只标记来源，不跨无线和直连复用同一个设备对象。
3. 在 [DiagnosticHost](../../server/core/src/main/java/dev/slimevr/diagnostics/DiagnosticHost.kt) 对齐主数据流的设备 ID。现有 SolarXR 21 的 8 位转换只在宿主出口使用，独立调试协议保留 32 位无符号设备 ID 和 16 位无符号槽位。新宿主的 ID 规则需按实测配置。
4. 更新前端适配器的在线状态、主传感器和姿态字段。重跑回归，另用实体接收器测试热插拔和换槽。宽 ID 和替代数据结构用例是模拟验证，本次未编译或运行 v22。

## 复测

从源码根目录运行 `python -I -B -X utf8 tools/check_refactor.py --full`。包括 [HID 接入模拟](../../server/core/src/test/java/dev/slimevr/diagnostics/HidInputTest.kt)、[解码测试](../../server/core/src/test/java/dev/slimevr/diagnostics/LegacyHidReportTest.kt)、[调试协议测试](../../server/core/src/test/java/dev/slimevr/diagnostics/DiagnosticWireTest.kt)和[前端状态模拟](../../gui/scripts/tracker-state.test.mjs)。另有依赖检查，防止原生 HID 库和宿主追踪器类型重新进入独立的 HID 包。

本阶段完整回归通过 562 项 JVM 测试、62 项 Node 测试、6 种 UF2 身份模拟和本机 WebSocket 联调。与第三阶段相比新增 10 项 JVM 和 3 项 Node 测试，两个协议的生成结果均无差异。

本次还用固定种子 `47103` 在第三、第四阶段的编译结果上各回放 8,192 帧合成数据。按 0 到 7 循环选择报告类型，轮换一批 64 字节中的四个偏移。比较旋转、加速度、磁力计、状态、电池、温度、信号、丢包、固件信息、IMU 和解码数组，所比字段逐帧一致。这项对照使用本地上一阶段的编译结果，常规回归无需旧版本。实际 USB 驱动行为、无线质量和长期运行性能仍需实机复核。
