# Slime Diagnostics 调试协议 v1

测试调试页面通过独立的 WebSocket 连接访问 [diagnostics.fbs](diagnostics.fbs)。普通 SlimeVR 的跟踪、校准、设置和数据流沿用 SolarXR。服务端继续使用原监听端口，无需增加端口或启动第二个服务。

## 使用范围

- 同一台服务的根路径仍处理 SolarXR 和原有 VR 桥接消息。调试连接使用 `/slime-diagnostics/v1`，不加入原来的广播列表。打开完整模式的测试调试页面才建立连接，离开后关闭。仅 USB 预览模式沿用原有路径。
- 服务端先发出文本 `slime-diagnostics/1`。客户端等到完全匹配后才发送二进制请求。5 秒内没有匹配的握手、断线或版本不匹配时停止发送，页面提示重新连接。此握手用于识别协议版本，不提供认证。
- 后续每帧包含一个 FlatBuffers `DiagnosticFrame`，文件标识为 `SDG1`，`version` 为 1。客户端发请求，服务端只回复发起请求的连接。服务端限制单个请求为 64 KiB。请求 ID 或串口会话 ID 由各消息自身携带。
- 旧版调试客户端与新版服务端不能跨版本使用调试功能。请同时更新前端和服务端。不会把旧的 87–99 消息重新发往普通通道。

## 消息表

编号仅在调试连接内部有效。修改时按顺序追加，不改动已发布编号、字段类型或默认值。需要改变现有含义时，升版并同时调整路径、握手和消息标识。

| 编号 | 操作 | 识别与状态 |
| --- | --- | --- |
| 1、2 | 读取固件、请求进入 DFU、刷后回读、切换磁力计 | 请求 ID、端口、USB 序列号、接入时间。磁力计操作默认只读，启用和关闭均独占本次请求，只有收到新状态才确认成功 |
| 3、4、5 | 开始射频测试、停止、回传进度与结果 | 连接和请求 ID 限定停止权限，保留双向值与摆法编号 |
| 6、7 | 查询或移除测试记录 | 请求 ID、日志 ID |
| 8、9 | 指定接收器配对 | 两端端口及序列号、阶段、信道、姿态确认。信道 0 有效，未读到为 -1 |
| 10、11 | 读取或保存名称 | 硬件 ID、接收器标记、名称 |
| 12、13 | 多串口控制台 | 会话 ID、端口、设备身份和接入时间 |
| 14、15 | 查询设备和 HID 来源 | USB 设备属性、运行时设备 ID、硬件 ID、来源序列号及槽位 |

姿态继续使用官方实时数据流。设备枚举保留原来每 3 秒一次的刷新节奏，同时带回 HID 来源。前端同时匹配当前服务的设备 ID 与硬件 ID，避免将过期来源附到另一台设备。更换接收器或刚插入设备时，来源标记可能等到下一次枚举才更新。设备列表不包含逐帧姿态。

## 维护与复测

1. 修改 [调试定义](diagnostics.fbs)，运行 `python tools/build_windows.py regenerate`。独立生成器维护 `diagnostics-protocol/java` 和 `gui/src/diagnostics/generated`，不依赖 SolarXR 表。
2. 在源码根目录运行 `python -I -B -X utf8 tools/check_refactor.py --full`。除协议、服务端和前端测试外，最后在临时目录启动一个本机随机端口的 VR 桥，使用模拟串口测试握手、旧编号、同时收发和错误路径。测试不会启动实际串口、追踪器 UDP 循环或安装程序。
3. 修改已确认的协议约定或测试集时，同时审查[回归基线](../docs/refactor/baseline.json)。[第一阶段清单](../docs/refactor/changes.tsv)保留为拆分前的历史快照。

## 将来迁移 v22

保留调试定义及[前端收发器](../gui/src/diagnostics/wire.ts)。接入新服务端时，先适配 [WebSocket 入口](../server/core/src/main/java/dev/slimevr/websocketapi/WebsocketAPI.java) 和 [DiagnosticHost](../server/core/src/main/java/dev/slimevr/diagnostics/DiagnosticHost.kt)。当前适配器把 v21 的设备 ID 对齐为无符号 8 位，调试协议自身保留了更宽的字段。

配对、固件读取和射频测试已经通过 [SerialLink 和串口服务](../docs/refactor/serial.md) 与桌面串口库分开。[HID 数据处理和状态关联](../docs/refactor/hid.md)也已独立。迁移 v22 时仍需对接串口占用、HID 输入与追踪器对象、配置和界面数据源。v1 的消息编号与官方独立，并不代表整个 21.1.3 客户端可以连接原版 v22 服务端。
