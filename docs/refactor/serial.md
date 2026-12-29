# 第三阶段串口业务拆分

Slime Diagnostics 21.1.3 仍以 SlimeVR Server 21.1.0 为基础。这次把串口业务移进现有 core 模块内的独立 Kotlin 包。没有新增进程、监听端口、Gradle 子项目或运行时依赖。

## 从哪里读代码

| 位置 | 职责 |
| --- | --- |
| [DiagnosticHost.kt](../../server/core/src/main/java/dev/slimevr/diagnostics/DiagnosticHost.kt) | 连接官方服务端，识别串口能力和 HID 产品类型。平台未实现调试接口时仅提供基础端口列表。 |
| [DiagnosticHandler.kt](../../server/core/src/main/java/dev/slimevr/diagnostics/DiagnosticHandler.kt) | 处理独立调试协议的请求和响应，控制会话、停止请求和无线姿态确认。 |
| [DiagnosticSerialService.kt](../../server/core/src/main/java/dev/slimevr/diagnostics/serial/DiagnosticSerialService.kt) | 统一检查设备身份、缓存、串口占用和借用归还。调用同包的固件读取、指定配对和双板测试流程。 |
| [SerialLink.kt](../../server/core/src/main/java/dev/slimevr/diagnostics/serial/SerialLink.kt) | 定义串口读写接口和计时接口。桌面使用系统时钟，模拟测试使用虚拟时钟。 |
| [DesktopPort.kt](../../server/desktop/src/main/java/dev/slimevr/desktop/diagnostics/serial/DesktopPort.kt) | 通过 jSerialComm 枚举、打开和读写串口。Windows 设备补充信息、独立控制台也在该目录。 |
| [DesktopSerialHandler.kt](../../server/desktop/src/main/java/dev/slimevr/desktop/serial/DesktopSerialHandler.kt) | 保留普通 SlimeVR 串口操作，向调试模块提供同一把锁、设备扫描和关闭通知。 |
| [diagnostics/logging](../../server/core/src/main/java/dev/slimevr/diagnostics/logging) | 日常采样、深度记录、保留策略和调试事件。追踪器采样仍要访问当前服务端的追踪器对象。 |

与官方提交 `c11dc54e` 相比，core 的 `serial` 目录已恢复原样。桌面端 `DesktopSerialHandler.kt` 在第二阶段结束时为增加 239 行、删除 22 行，第三阶段为增加 51 行、删除 23 行。这里统计的是该文件相对官方的差异。

## 适配新宿主时要保留的约定

1. 在宿主端实现 `DiagnosticSerialProvider`，让普通串口与 `ConsoleHub` 共享互斥机制。普通串口打开前检查调试占用，调试模块检查普通串口占用。双端口操作一起申请，遇到退出、拔线和异常都要释放。阻塞式读写在锁外执行。
2. 枚举设备不会打开串口。复用宿主的周期扫描，把同一次扫描的结果交给 `onScan`。端口名、USB 序列号和接入时间共同标记一次接入。自动读不打断控制台，手动操作结束后重新确认设备身份。成功发出 DFU 命令后不恢复旧会话。
3. 区分可见的 HID 产品和支持 Smol 命令的产品。只有精确匹配的追踪器及接收器才能执行 Smol 固件读写指令和指定配对。USB 序列号用于核对接入设备，硬件 ID 用于关联追踪器。配对时通过 `onVerifiedSlot` 通知 HID 管理器，释放串口后再验证目标接收器的新姿态。
4. 保留[独立调试协议](../../diagnostics-protocol/README.md)和原有设备列表字段。迁移到其他版本时先核对宿主的设备 ID 宽度、槽位变化、配置读写和事件生命周期。此轮未移植或运行 v22。

## 复测

在源码根目录运行 `python -I -B -X utf8 tools/check_refactor.py`，可以检查官方串口层与调试串口层的依赖方向、协议和升级标识。追加 `--full` 可执行编译、回归和本机 WebSocket 联调。

本阶段完整回归通过 552 项 JVM 测试（新增 11 项）、59 项 Node 测试、6 种 UF2 身份模拟、9 项重构检查器测试和 6 项许可测试。隐私检查使用 36 条应排除和 10 条应保留的模拟路径。两个协议的生成结果均无差异。本机 WebSocket 测试覆盖握手、普通 SolarXR 请求、独立配对请求、旧编号隔离和错误路径拒绝。

[串口模拟器](../../server/core/src/test/java/dev/slimevr/diagnostics/SerialSimulation.kt) 按字节分段应答，运行实际的命令和解析代码。新增用例覆盖端口枚举与协议回传、自动读取、DFU、复用 COM 口、接收器名单、重复配对、端口占用和异常释放。射频测试覆盖快速模式、新旧固件实时模式、取消、固件超时、信道不一致及三姿态 → 六姿态 → 三姿态。虚拟时钟检查每步准备 3 秒、采样 5 秒。模拟结果不反映真实天线性能、Windows 驱动时序或硬件刷写成功率。发布前按[实机清单](README.md#仍需实机验收)复核。
