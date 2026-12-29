<h1 align="center">Slime Diagnostics</h1>

<p align="center">DIY 动捕教程配套工具 · 基于 SlimeVR Server 21.1.0 的非官方修改版</p>

<h2 align="center"><a href="https://github.com/xFsaily/Slime-Diagnostics/releases/download/v21.1.7/Slime-Diagnostics-21.1.7-Portable-x64.zip">↓ 下载 Windows 绿色版</a></h2>

<p align="center"><strong>21.1.7 · Windows x64 · ZIP · 约 217 MB</strong><br><a href="https://github.com/xFsaily/Slime-Diagnostics/releases/tag/v21.1.7">查看发布页</a></p>

**先完整解压到可写文件夹** → 双击 `Slime Diagnostics.exe` → 打开左侧「测试调试」。

电脑端免安装，已内置 Java 17。

## 固件下载

以下固件适用于教程中的 nRF52840 ProMicro / SuperMini 开发板。本期 **LSM6DSV 全孔版** 虽然采用叠焊，仍用普通 I²C 固件。其他模块请按[硬件项目](https://oshwhub.com/ranqiu/project_rbqrdlkk)说明选择。

| 固件（点击下载） | 用途 |
| :--- | :--- |
| [双板测试 0.3.3 · UF2](https://github.com/xFsaily/Slime-Diagnostics/releases/download/v21.1.7/SuperMini_Dual_RF_Test_Universal_0.3.3_Sailwindy.uf2) | 焊接前测试两块开发板之间的无线信号和丢包率 |
| [追踪器 I²C · UF2](https://github.com/jitingcn/SlimeVR-Tracker-nRF/releases/download/261223/SlimeNRF_ProMicro_Tracker_I2C.uf2) | 制作追踪器，教程中的 LSM6DSV 全孔版选这一份 |
| [接收器 · UF2](https://github.com/jitingcn/SlimeVR-Tracker-nRF/releases/download/261223/SlimeNRF_ProMicro_Receiver.uf2) | 让备用开发板临时当接收器使用。成品接收器请按卖家说明操作 |

上表中的 UF2 下载后可直接刷入，无需解压。双板测试时，**两块板刷同一份测试固件**，无需接收器。测试固件不提供姿态数据，**测完后按上表用途换刷固件**。

[双板测试完整包（ZIP）](https://github.com/xFsaily/Slime-Diagnostics/releases/download/v21.1.7/RF-Test-0.3.3-Sailwindy.zip)包含同一份 UF2、源码、构建说明和许可文件。只刷固件时无需下载完整包。

追踪器和接收器固件由 [jitingcn](https://github.com/jitingcn/SlimeVR-Tracker-nRF/releases/tag/261223) 发布，版本标签 `261223`。

## 常见问题

<details>
<summary><strong>第一次刷固件，怎么确认选对了？</strong></summary>

- 打开「测试调试」，展开[设备卡片](docs/guide/使用手册.md#检查一块开发板)，按[刷入固件说明](docs/guide/使用手册.md#串口和刷入固件)操作。
- 需要 StackedSmol 固件的模块请另选对应版本。
- 从测试固件换到追踪器或接收器固件时，可能提示「文件目标与当前固件不同」。核对板型、用途和接线后再继续。**如果提示板型、设备身份或刷机盘应用区不匹配，请停止刷写。**
- 上表的追踪器固件显示 `0.0.0-unknown+0` 属正常。展开「硬件与固件」，确认「固件目标」以 `default_i2c` 结尾，且「固件提交号」为 `d952661af114`。

</details>

<details>
<summary><strong>双板信号偏弱，或配对了却没有姿态？</strong></summary>

- [双板无线测试](docs/guide/使用手册.md#双板无线测试)先选「三姿态初测」。单次只反映两块板之间的链路情况，结果可疑时换第三块板交叉复测。
- 裸板或测试固件都没有姿态数据。请先断电装好传感器模块，确认已换刷追踪器固件，靠近接收器[配对](docs/guide/使用手册.md#指定配对与无线确认)后再转动查看。
- 串口占用时，先关闭其他串口工具，再打开[多串口调试](docs/guide/使用手册.md#多串口调试)。同一台电脑一次只运行一个服务端。

</details>

<details>
<summary><strong>要装 SteamVR 吗？换版本怎么保留设置？</strong></summary>

只测开发板、刷固件和使用串口都不需要 SteamVR。电脑里已有 SlimeVR 驱动可直接沿用；若已运行过 SteamVR 但缺少驱动，启动绿色版会提示注册（点「暂不注册」只跳过本次，点「以后不再提醒」会记在 `data` 中，随时可从托盘重新操作）。手动操作时，先退出 SteamVR，右键托盘图标选「SteamVR 驱动 → 注册驱动」，完成后重启 SteamVR。

**如果注册过本目录的驱动**，升级、移动、删除本目录或换回官方版前，先退出 SteamVR，再右键 Slime Diagnostics 的托盘图标，选「SteamVR 驱动 → 取消注册」。使用其他目录的驱动时可跳过这一步。

升级时，从托盘退出旧版 Slime Diagnostics，将新版解压到可写的新文件夹，**只复制旧版的 `data` 文件夹**到新版程序旁。启动新版后按需重新注册驱动。绿色版不会自动导入安装版配置。详见[更新与保留设置](docs/guide/使用手册.md#更新与保留设置)。

</details>

<details>
<summary><strong>遇到问题怎么反馈？</strong></summary>

- 请在本项目提 Issue，附操作步骤、软件与固件版本及错误提示。日志位于程序旁的 `data\logs`（也可右键托盘点「打开绿色版数据目录」查看）。
- 日常追踪器日志默认每秒采样一次，保留最近 7 天。可在「设置 → 追踪器日志」调整保留天数。[深度调试](docs/guide/使用手册.md#深度调试模式)默认关闭。
- [诊断日志](docs/guide/使用手册.md#导出诊断日志)可能含动作和设备信息。请勿公开上传诊断包、原始串口记录、录制文件、未遮挡编号的截图或个人 `data` 文件夹。

</details>

## 资料与源码

[操作手册](docs/guide/使用手册.md) · [更新说明](docs/releases/RELEASE-21.1.7.md) · [版本文件与对应源码](https://github.com/xFsaily/Slime-Diagnostics/releases/tag/v21.1.7) · [从源码构建](docs/development/BUILD-WINDOWS.md)

<details>
<summary>开发、来源与许可</summary>

本项目由 Sailwindy 负责功能设计、硬件实测与日常维护，ChatGPT 和 Gemini 辅助完成代码开发、调试及审核。

Slime Diagnostics 是一款基于 [SlimeVR Server 21.1.0](https://github.com/SlimeVR/SlimeVR-Server/tree/c11dc54ed1a745ffc4b15db7f820d8d0c1993990) 开发的 DIY 动捕调试工具。本版调整了设备识别和追踪器配对流程，并新增了「测试调试」页面。

感谢 SlimeVR 社区的开源贡献。

- [上游与修改范围](docs/UPSTREAM.md) · [贡献说明](.github/CONTRIBUTING.md) · [回归测试](docs/refactor/README.md#如何复测)
- [分发说明与 Java 源码](docs/licenses/DISTRIBUTION-21.1.7.md) · [软件依赖](docs/licenses/SOFTWARE.md) · [版本清单](tools/software-inventory.json)
- [字体与第三方素材](gui/public/licenses/assets/README.md) · [MIT](LICENSE-MIT) · [Apache 2.0](LICENSE-APACHE) · [商标说明](TRADEMARK.md)

</details>
