# Slime Diagnostics 21.1.7 分发记录

[正式发布页](https://github.com/xFsaily/Slime-Diagnostics/releases/tag/v21.1.7)提供 Windows x64 绿色版、双板测试固件和配套资料。该版程序的源码对应标签 [v21.1.7](https://github.com/xFsaily/Slime-Diagnostics/tree/v21.1.7)。原始构建提交为 `13533b71`，导入发布仓库后提交号不同，源码文件及其内容保持一致。核对已发布软件时请使用该标签或附件 `Slime-Diagnostics-21.1.7-source.zip`。当前分支包含发布后的文档和目录整理。

## 组件与声明

- [上游来源与修改范围](../UPSTREAM.md)列出了应用及协议的来源。源码中保留 [MIT](../../LICENSE-MIT)、[Apache 2.0](../../LICENSE-APACHE) 和[商标说明](../../TRADEMARK.md)。
- [素材说明](../../gui/public/licenses/assets/README.md)记录字体、图标、模型、视频和音效。依赖版本和 Kache 2.1.0 的许可元数据差异见[软件依赖与许可](SOFTWARE.md)。
- 绿色版内置 SlimeVR OpenVR 驱动 v6.0.0 和 [Eclipse Temurin 17.0.21.1+2](https://github.com/adoptium/temurin17-binaries/releases/tag/jdk-17.0.21.1%2B2)。双板测试固件另行下载。

## 对应 Java 源码

下列两份文件与应用程序在同一发布页。原始校验值、组件说明和验证范围见该页附件 [DISTRIBUTION-21.1.7.md](https://github.com/xFsaily/Slime-Diagnostics/releases/download/v21.1.7/DISTRIBUTION-21.1.7.md)。

| 发布附件 | 对应来源 |
| --- | --- |
| `OpenJDK17U-jdk-sources_17.0.21.1_2.tar.gz` | [Adoptium 源码归档](https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk-sources_17.0.21.1_2.tar.gz)与 [OpenJDK 提交](https://github.com/adoptium/jdk17u/commit/41b754a575400c3a2caa2685b0edabbd1f7c6e68) |
| `temurin-build-8d9fd6fa96e5066571a13823b07c2934e5958d8b.tar.gz` | [Temurin 构建脚本提交](https://github.com/adoptium/temurin-build/tree/8d9fd6fa96e5066571a13823b07c2934e5958d8b) |

## 重新构建时

按 [Windows 构建说明](../development/BUILD-WINDOWS.md)核对绿色版标记、内置运行时、使用说明、驱动和第三方声明。确认压缩包不含个人设置、日志、卸载器或 UF2。对照[构建工具清单](../../tools/windows-tools.json)检查实际 JRE 版本，变更运行时后重新匹配源码及构建脚本。发布时重新生成附件校验值。
