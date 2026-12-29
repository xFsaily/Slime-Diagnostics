# 第五阶段　前端调试界面与 Electron 桌面功能

基于第四阶段 `ddca47d8`。Slime Diagnostics 仍为 21.1.3，基于 SlimeVR 21.1.0。测试调试和追踪器日志继续在同一个应用中打开。旧快捷方式、设置入口、设备名称和配对快照的存储键保持不变。

## 从哪里接入

| 范围 | 入口与职责 |
| --- | --- |
| 页面和导航 | [entry.ts](../../gui/src/diagnostics/entry.ts) 导出两个页面。[routes.ts](../../gui/src/diagnostics/routes.ts) 管理 `/beginner-usb`、`/settings/tracker-logs`、导航翻译键和启动参数。路由、侧栏、自动串口提示和启动布局引用这里。 |
| 调试界面 | [ui](../../gui/src/diagnostics/ui) 包含 USB、配对、多串口、双板测试、固件和日志设置。设备卡片的数据处理、卡片分组与展开、通用字段展示已从主页面拆出。 |
| 追踪器和姿态 | [host](../../gui/src/diagnostics/host) 接入主程序连接状态、设备列表、USB 姿态设置、实时表格和 3D 预览。硬件身份关联沿用[第四阶段](hid.md)的独立逻辑。 |
| 调试通信 | [provider.tsx](../../gui/src/diagnostics/provider.tsx) 接收主程序连接状态，按[独立协议](../../diagnostics-protocol/README.md)连接。USB 单页预览跳过调试连接。 |
| 本地能力 | [client.ts](../../gui/src/diagnostics/client.ts) 注入环境，[platform.ts](../../gui/src/diagnostics/platform.ts) 区分网页本机接口与桌面接口。桌面操作失败后直接报告错误，避免通过网页再次刷写。 |
| Electron | [desktop-api.ts](../../gui/src/diagnostics/desktop-api.ts) 声明 11 项能力。[bridge.ts](../../gui/electron/diagnostics/bridge.ts) 负责预加载方法、通道名和窗口校验。[services.ts](../../gui/electron/diagnostics/services.ts) 处理 USB、刷写和日志调用。 |
| 桌面生命周期 | [desktop.ts](../../gui/electron/diagnostics/desktop.ts) 挂接窗口、日志、服务和子进程。[startup.ts](../../gui/electron/diagnostics/startup.ts) 处理单实例、端口、Java 选择、参数和退出。[tray.ts](../../gui/electron/diagnostics/tray.ts) 管理托盘、图标和关于窗口。 |

## 合并新上游时

1. 先对接路由、导航和设置布局。保留 USB 预览参数 `usb-only=1`、`start=home` 以及 `ip` 和 `port`。桌面版仍连接本机端口 `21112`。主程序负责窗口、配置存储和通用菜单，配置标识 `dev.slimevr.SlimeVR.Beginner` 仍在 `electron/main/paths.ts` 定义。
2. 对照新版本实际的设备结构、追踪器编号、在线枚举和姿态字段更新 `host`。保留“硬件 ID 跟随同一追踪器，USB 接入时间和序列号区分同端口换板”的规则。实时表格的 USB 标记、优先排序、姿态预览和读数仍复用主程序组件，升级时要检查这些组件的参数。
3. 调试页只通过调试客户端和协议调用。主程序连接和 USB 姿态开关通过适配器读取。若上游改动了 WebSocket 地址或认证，需同时核对主程序连接、独立握手和本机服务绑定。
4. 桌面版保留原有 `window.electronAPI` 方法和 `beginner-` 通道。主进程只接受当前窗口主框架，发行环境锁定 `app://./index.html`，开发环境校验配置的协议、主机和端口。接入新的桌面框架时可按同一份类型声明实现对应方法。保留普通导出与深度流式导出分离、禁止覆盖同名文件的行为。

## 如何复测

从仓库根目录运行 `python -I -B -X utf8 tools/check_refactor.py --full`。静态检查会拦截调试视图直接使用 Electron、SolarXR、主程序设备仓库或本地 HTTP 调试地址，也会检查专用 IPC 注册是否回流通用入口。

[新加的 8 项模拟](../../gui/scripts/diagnostic-desktop.test.mjs)覆盖旧路由、换板与名称、主窗口权限、UF2 错误处理、两类日志导出、浏览器路径、正常退出和启动失败。完整回归通过 562 项 JVM、70 项 Node、6 种 UF2 身份模拟及本机双通道测试。

另用临时配置的无头 Edge 检查了 USB 单页的模拟接收器和追踪器卡片。完整页面连接使用串口替身的 Java 服务，确认双板弹窗无设备时三种和六种摆法均禁用，日志设置显示模拟的 7 天保留期，返回调试页能重连。编译后的预加载脚本也在模拟 Electron 环境中核对了 11 个方法。这些额外检查独立于常规命令。

本轮未接入实体硬件，未执行刷写、实际射频收发、安装升级或 v22 实际构建。发布前仍需按[手动检查清单](README.md)验证真实桌面窗口、托盘和硬件行为。
