# 上游来源与修改说明

Slime Diagnostics 21.1.7 是基于 SlimeVR Server 21.1.0 的非官方修改版，提供 Windows x64 绿色版。上游名称用于说明来源与兼容范围，本项目独立维护和发布。

## 源码基线

| 组件 | 固定来源 | 本项目中的处理 |
|---|---|---|
| SlimeVR Server | [v21.1.0 · c11dc54](https://github.com/SlimeVR/SlimeVR-Server/tree/c11dc54ed1a745ffc4b15db7f820d8d0c1993990) | 公开仓库以该提交的源码为基线导入，完整上游历史保留在本地维护仓库。新增设备卡片、串口管理、固件检查、无线测试、指定配对、诊断日志和 Windows 桌面构建 |
| SolarXR Protocol | [00c38a6](https://github.com/SlimeVR/SolarXR-Protocol/tree/00c38a6dc28070b30850a89c26b17928e56245d4) | 保留原有协议定义和五种语言的生成结果。调试扩展另见 [独立调试协议](../diagnostics-protocol/README.md) |
| SlimeVR OpenVR 驱动 | [v6.0.0](https://github.com/SlimeVR/SlimeVR-OpenVR-Driver/releases/tag/v6.0.0) | 绿色版附带驱动、模型、配置和许可。通过托盘菜单可注册或取消注册本目录的驱动，其他目录的同名驱动会保留 |
| OpenVR SDK | [9182530](https://github.com/ValveSoftware/openvr/tree/91825305130f446f82054c1ec3d416321ace0072) | 构建时下载固定 SDK，链接导入库，随 Windows 桌面目录附带 DLL 和许可 |
| FlatBuffers | [203241e](https://github.com/google/flatbuffers/tree/203241ed3275625c8a25c4a1e7b86e3c0289c488) | 构建时获取 C++ 头文件，协议校验使用 flatc 22.10.26 |

使用 [Windows 构建流程](development/BUILD-WINDOWS.md) 时，官方仓库的两个子模块已分别替换为源码目录和按版本获取的 SDK。请不要将上游子模块直接覆盖到本项目。上游的版本更新提示、部分错误收集代码、自动发布和翻译同步流程没有在本版启用。

## 许可和署名

- SlimeVR Server 的版权归 Eiren Rain 和 SlimeVR 贡献者所有。保留 [MIT 原文](../LICENSE-MIT)、[Apache 2.0 原文](../LICENSE-APACHE)、[服务端目录许可说明](../server/LICENSE.md)及[上游分发说明](https://github.com/SlimeVR/SlimeVR-Server/tree/c11dc54ed1a745ffc4b15db7f820d8d0c1993990#license-clarification)。
- SolarXR 保留 Ryan Butler 的版权声明及其 [MIT](../solarxr-protocol/LICENSE-MIT) 和 [Apache 2.0](../solarxr-protocol/LICENSE-APACHE) 许可文件。
- [软件依赖与许可](licenses/SOFTWARE.md)说明 Windows 版实际检查的前端、服务端与运行时组件。构建在合并前提取第三方声明，按[本地审核清单](../tools/software-inventory.json)核对，另存到 `resources/licenses/software/`。
- [字体与第三方素材说明](../gui/public/licenses/assets/README.md)列出字体、界面图标、上游插图、音效、模型、视频及本版新增图形的来源。Windows 构建将说明和对应许可原文一起放入 `resources/licenses/assets/`。
- 第三方代码和素材依其各自许可使用。服务端已有[第三方声明](../server/core/resources/ThirdPartyNotices.txt)，ktmath 另附 [MIT](../server/core/src/main/java/io/github/axisangles/ktmath/LICENSE-MIT) 与 [Apache 2.0](../server/core/src/main/java/io/github/axisangles/ktmath/LICENSE-APACHE) 原文。Windows 构建会将项目、协议及两个 SDK 的许可放入桌面目录的 `resources/licenses`。Java 和 Electron 保留各自的许可文件。
- SlimeVR 名称及标志适用[上游商标说明](../TRADEMARK.md)。绿色版应用和托盘使用[手持扳手的史莱姆图标](../gui/public/logo512.png)。为兼容旧版，部分安装标识和配置路径保留原名。界面中仍有上游素材，源码许可不等于官方产品标识的使用授权。发布定制二进制前需复核对外名称、标识、素材和依赖的分发条件。
