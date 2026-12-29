# 第六阶段　日志与追踪器监控

从第五阶段 `45c50bbf` 继续。Slime Diagnostics 21.1.3 仍以 SlimeVR 21.1.0 为基础。此次保留每秒一次的日常采样、默认七天的保留策略、独立的深度日志和原有文件名。深度记录默认关闭，单独开启后可在日常监控关闭时工作。

## 代码边界

| 位置 | 负责内容 |
| --- | --- |
| [SlimeTrackerMonitor.kt](../../server/core/src/main/java/dev/slimevr/diagnostics/SlimeTrackerMonitor.kt) | 接收主循环和状态通知，筛选实体传感器，转换在线状态，读取设备、滤波、安装角、漂移和校准设置。 |
| [SlimeMotionObserver.kt](../../server/core/src/main/java/dev/slimevr/diagnostics/SlimeMotionObserver.kt) | 观察 UDP 原始姿态、加速度、磁场。深度记录在入队前取得硬件标识、来源和槽位。HID 仍由 [SlimeHidAdapter](../../server/core/src/main/java/dev/slimevr/diagnostics/SlimeHidAdapter.kt) 只计入校验过的姿态，避免填充帧和重复计数。 |
| [logging](../../server/core/src/main/java/dev/slimevr/diagnostics/logging) | 处理窗口统计、掉线与恢复、同接收器集中掉线、队列、采样、保留策略和深度文件。只接收读数、已交接的统计窗口或原始字节副本。可使用其他设备模型提供读数。 |
| [桌面入口](../../server/desktop/src/main/java/dev/slimevr/desktop/Main.kt) 和 [Android 服务入口](../../server/android/src/main/java/dev/slimevr/android/Main.kt) | 提供原有日志根目录。双板历史和监控由同一目录派生，分别使用 `rf-tests` 和 `test-debug`。官方 `LogManager.java` 已恢复为 21.1.0 的内容。 |

采样时先在锁内交换统计窗口，松锁后再读取宿主的校准与滤波信息。后台写入线程使用已捕获的值。关闭时先停止接收新事件，再处理队列和结束深度记录。日常监控关闭时，后台线程继续轮询深度记录的控制文件和过期策略。

## 对接其他版本

1. 核对入口的日志根目录、服务启动、状态回调和停止时机。只有桌面入口注册每秒采样。Android 仅维持原有目录传递。
2. 逐项映射宿主状态到 `SampleStatus`，核对各状态是否允许发送数据。采样按实体传感器 ID 区分位置和同接收器掉线，进程内使用 `Long`。不得用接收器槽位代替传感器 ID。导出仍经过 JavaScript，若以后数值超出其安全整数范围，应先设计字符串标识的兼容方案。
3. 对照 `Tracker.reading` 和 `Tracker.profile` 检查单位、空值和枚举含义。没有提供的可选值保留为空，避免无数据被误判为正常。确认 `Tracker.kt` 的输入回调、重置事件以及滤波、漂移的只读字段仍能提供相同含义的数据。
4. 保留 v4 采样位序。现有 40 项顺序记录在 [baseline.json](baseline.json) 的 `tracker_metrics_v4`。当前编码最多容纳 53 位。增加指标需追加在末尾，同步修改 JVM 写入、前端 CSV 解码、字段说明和回归用例。
5. 升级后重跑完整检查，再用真实追踪器验证换接收器、切换 USB 与无线、掉线恢复、深度采集及两类日志导出。替代模型用于验证接口设计，本轮未编译或运行 v22。

## 验证

在仓库根目录运行 `python -I -B -X utf8 tools/check_refactor.py --full`。静态检查会阻止日志模块重新依赖宿主类型，检查 v4 字段次序、重复字段和容量。

- [替代设备模型](../../server/core/src/test/java/dev/slimevr/diagnostics/logging/TrackerSourceTest.kt) 模拟两个低 32 位相同的 ID、慢写入、字段缺失和重复关闭。
- [宿主接入测试](../../server/core/src/test/java/dev/slimevr/diagnostics/SlimeTrackerMonitorTest.kt) 核对状态、动作输入和停止后收到的迟到事件，验证日常采样关闭时仍能独立记录 UDP 深度帧。
- [Java 模拟写入](../../tools/DiagnosticLogSmoke.java) 在临时目录生成日常采样、会话标记、模拟串口和双板记录。[Node 导出检查](../../gui/scripts/diagnostic-log-smoke.mjs) 验证真实导出代码生成的 ZIP，核对完整与稀疏行、零值、布尔值、设备代号和字段说明。

另用第五、第六阶段编译结果各回放 60,000 帧合成输入。模拟 3 个经接收器连接的 HID 设备、1 个 USB 设备和 1 个 UDP 设备，使用随机种子 `46137`，每轮每设备输入 100 帧，共 120 轮。每版得到 600 条采样，记录 48,000 份 HID 报告和 60,000 次姿态。48 个字段中有 45 个逐条相同，差异为 `tps`、`pose_age_ms`、`max_gap_ms`。回放推进了采样时间，帧到达时间取自实际运行时钟。这项单独对照不衡量延迟、长期性能或无线质量。

常规回归不需要旧构建。本次通过 568 项 JVM 测试、70 项 Node 测试、6 种 UF2 身份模拟、13 项检查器测试，以及日志跨端导出和本机双通道验证。未使用实体设备或用户日志，未测试 Android 编译、安装或升级。
