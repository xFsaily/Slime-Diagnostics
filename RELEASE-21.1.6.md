# Slime Diagnostics 21.1.6

**Windows x64 · 预发布版**。这是基于 SlimeVR Server 21.1.0 的非官方社区修改版，配套自制动捕追踪器教程。

## 安装只选一个文件

| 你目前的情况 | 在 Assets 中下载 |
|---|---|
| 第一次安装，或已用常规 NSIS 版 | **`Slime-Diagnostics-21.1.6-Setup-x64.exe`** |
| Windows 已安装应用里显示 SlimeVR Diagnostics 21.1.0.1，或上次用 WiX 捆绑版 | `Slime-Diagnostics-21.1.6-Upgrade-WiX-x64.exe` |
| 以前单独运行过 MSI 安装 | `Slime-Diagnostics-21.1.6-Setup-x64.msi` |

先退出 SteamVR、其他 SlimeVR 服务端和系统托盘里的旧版。升级前备份 `%APPDATA%\dev.slimevr.SlimeVR.Beginner`，沿用原安装目录。安装包内含 Java。安装后在开始菜单搜索 **Slime Diagnostics**，打开「测试调试」。仅做开发板测试无需安装 SteamVR。

## 本次变化

- Windows 版随附 SlimeVR OpenVR 驱动 v6.0.0。遇到已安装的同名驱动时保留原驱动。若之后才安装 SteamVR，请先运行一次 SteamVR 并退出，再重开本软件和 SteamVR。
- 配对时区分已保存、收到无线数据和有效姿态。未安装 IMU 的裸板会显示相应提示。
- 双板无线测试支持 0.3.3 通用测试固件的自检、回包校验、错误计数和结果补查。教程推荐两块板刷同一版测试固件，完成后再刷回适配板型的追踪器固件。此软件安装包不包含 UF2。

## 验证范围

常规 EXE 在 Windows 11 x64 上通过全新安装、21.1.5 升级、同版覆盖、快速重开和卸载测试。SteamVR 使用隔离的虚拟头显环境验证。WiX 版核对了升级标识和内嵌 MSI，解出的桌面程序已验证启动、重开和驱动命令。旧 WiX 版实际覆盖安装、真实头显和双板射频表现待实测。

安装包未签名。可在 PowerShell 运行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\Slime-Diagnostics-21.1.6-Setup-x64.exe`，将文件名换成所选文件并核对下表。校验值不一致时请停止安装。

| 安装文件 | SHA-256 |
|---|---|
| `Slime-Diagnostics-21.1.6-Setup-x64.exe` | `1e4a1b2617df468e8a3d7fbbcf09f43ad48c14cba49eaf33eea9b179334a63f4` |
| `Slime-Diagnostics-21.1.6-Upgrade-WiX-x64.exe` | `592e81a70d1e08d729be560baae1663204cea97a0debcbd257094c0596c2c32b` |
| `Slime-Diagnostics-21.1.6-Setup-x64.msi` | `21bffcf8248fab31015dd036a5c04f2b7f7262d54ca4fa3da443caab06a03d93` |

其余源码、Java 构建资料和校验文件供开发者查阅。详情见 `DISTRIBUTION-21.1.6.md`。反馈问题前请检查截图和导出日志中的隐私信息。
