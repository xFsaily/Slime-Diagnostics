# Slime Diagnostics 21.1.7 分发核对范围

本文件对应 21.1.7 绿色免安装版候选源码。面向观众的发布附件仅为 Windows x64 免安装绿色 ZIP（`Slime-Diagnostics-21.1.7-Portable-x64.zip`），具体文件校验值与最终提交号以同组发布附件中的 `DISTRIBUTION-21.1.7.md` 和 `SHA256SUMS.txt` 为准。上一版的 [21.1.6 分发记录](DISTRIBUTION-21.1.6.md) 仅用于追溯。

## 源码和素材

- 上游版本、修改范围、协议与第三方组件见 [UPSTREAM.md](UPSTREAM.md)。仓库保留 [MIT](LICENSE-MIT)、[Apache 2.0](LICENSE-APACHE) 和[商标说明](TRADEMARK.md)。
- 字体、图像、模型及音效的来源见[素材说明](gui/public/licenses/assets/README.md)。依赖清单及 Kache 许可元数据差异见 [SOFTWARE.md](SOFTWARE.md) 和[上一版的核对记录](DISTRIBUTION-21.1.6.md)。
- 此次相对 21.1.6 的修改集中在双板无线测试、Windows x64 绿色免安装版打包与数据隔离、托盘按需注册/取消 SteamVR 驱动、翻译、测试和文档，未更换上游源码基线、构建依赖、SteamVR 驱动（v6.0.0）或 Java 运行时（Temurin 17.0.21.1+2）。应用源码不包含教程 PCB、打印件、测试数据或刷写固件。

## Windows 绿色版二进制分发前

1. 从最终提交重新构建绿色版 ZIP（`python -I -B -u tools\build_windows.py portable`）。检查压缩包顶层目录 `Slime Diagnostics/`、内置 JRE、`resources/portable.flag`、`使用说明.txt`、项目、协议、驱动、第三方软件、素材和运行时许可，以及 Electron 和 Chromium 声明，确认不含 `data/`、日志、配置、`Uninstall.exe` 或 `.uf2`。依赖核对方式见 [Windows 构建说明](BUILD-WINDOWS.md)。
2. 依据 [工具清单](tools/windows-tools.json) 和实际压缩包内 JRE 版本复核 Java 对应源码。继续使用 Eclipse Temurin 17.0.21.1+2 时，将 `OpenJDK17U-jdk-sources_17.0.21.1_2.tar.gz` 和 `temurin-build-8d9fd6fa96e5066571a13823b07c2934e5958d8b.tar.gz` 与绿色 ZIP 一同提供。来源及原始校验值见[运行时记录](DISTRIBUTION-21.1.6.md)。运行时变化时重新匹配。
3. 校验附件清单、绿色 ZIP 和源码归档版本，更新本版验证范围及 `SHA256SUMS.txt`。只发布实际核验过的附件，不混用旧安装包及其校验值。
