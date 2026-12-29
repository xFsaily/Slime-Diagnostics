# Slime Diagnostics 21.1.6 分发说明

本地预发布候选，Windows x64。三种安装入口共享同一份桌面程序。下表限定本次核对范围。

| 安装文件 | SHA-256 |
|---|---|
| `Slime-Diagnostics-21.1.6-Setup-x64.exe` | `1e4a1b2617df468e8a3d7fbbcf09f43ad48c14cba49eaf33eea9b179334a63f4` |
| `Slime-Diagnostics-21.1.6-Upgrade-WiX-x64.exe` | `592e81a70d1e08d729be560baae1663204cea97a0debcbd257094c0596c2c32b` |
| `Slime-Diagnostics-21.1.6-Setup-x64.msi` | `21bffcf8248fab31015dd036a5c04f2b7f7262d54ca4fa3da443caab06a03d93` |

程序随附 [SlimeVR OpenVR Driver v6.0.0](https://github.com/SlimeVR/SlimeVR-OpenVR-Driver/releases/tag/v6.0.0)。35 个驱动文件与构建清单指定的压缩包逐个核对。原始许可位于 `resources/licenses/SlimeVR-OpenVR-Driver/`，下载地址和 SHA-256 记录在 `tools/windows-tools.json`。本说明不覆盖独立的 PCB、模型、教程资料或 UF2 固件。

以下沿用 21.1.5 未变更依赖的来源记录。已重新核对本版随附的运行时、依赖清单、许可文本和对应源码归档。Kache 上游许可元数据的差异保留供查阅。

## 应用和素材

Slime Diagnostics 是 [SlimeVR Server 21.1.0](https://github.com/SlimeVR/SlimeVR-Server/tree/c11dc54ed1a745ffc4b15db7f820d8d0c1993990) 的非官方社区修改版。上游著作权声明为 Copyright (c) 2020 Eiren Rain and SlimeVR Contributors。本项目保留原始 `LICENSE-MIT` 和 `LICENSE-APACHE`，桌面版同时保留在 `resources/licenses/`。修改范围及引入的协议见应用源码中的 `UPSTREAM.md`。另请参阅[上游分发说明](https://github.com/SlimeVR/SlimeVR-Server#license-clarification)和[商标说明](https://github.com/SlimeVR/SlimeVR-Server/blob/c11dc54ed1a745ffc4b15db7f820d8d0c1993990/TRADEMARK.md)。

本版沿用 21.1.5 的界面素材清单。两版的 gui/public 目录只有中英文翻译文件变化，字体、图标、音效和图像未更换。

本版应用、系统托盘与安装器使用独立的扳手图标。字体、Twemoji、图标及上游图像、音效、模型和视频的来源与署名见 `resources/licenses/assets/README.md`。本次检查覆盖随程序分发的声明。单独提取上游素材做宣传或授权给第三方使用时，需要按具体素材另行确认权利。

## Eclipse Temurin 对应源码

程序随附 [Eclipse Temurin 17.0.21.1+2](https://github.com/adoptium/temurin17-binaries/releases/tag/jdk-17.0.21.1%2B2) Windows x64 HotSpot JRE。核对了 JRE 的 `release` 文件、上游发布元数据和归档 SHA-256。安装用的 316 个运行时文件与官方 JRE ZIP 中对应文件内容相同。原始运行时包的 SHA-256 为 `739d8f2fd286dc2736d55cc8c9260980baefd275ad48cda242335bb0f08e0795`。

本版已备好以下两个附件，发布时请与安装包放在同一页。只运行应用的用户可以跳过它们。

| 附件 | 对应内容 | SHA-256 |
|---|---|---|
| `OpenJDK17U-jdk-sources_17.0.21.1_2.tar.gz` | Adoptium 发布的[源码归档](https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk-sources_17.0.21.1_2.tar.gz)，对应 [OpenJDK 提交 41b754a57540](https://github.com/adoptium/jdk17u/commit/41b754a575400c3a2caa2685b0edabbd1f7c6e68) | `8f1f079f28e006318c4f79f0736dbc1300cb4a07f8b7e3ff4d8efc3ef914ea73` |
| `temurin-build-8d9fd6fa96e5066571a13823b07c2934e5958d8b.tar.gz` | Windows 运行时记录的 [Temurin 构建脚本提交](https://github.com/adoptium/temurin-build/tree/8d9fd6fa96e5066571a13823b07c2934e5958d8b) 的源码快照 | `0c9489a96b3c58c463327af7b33c147f2855da79a032ccad7aca2b9f377e5eea` |

Temurin 使用 GPLv2 及适用的 Classpath Exception。运行时内部组件和例外见 `resources/jre/legal/` 各模块，尤其是 `java.base/LICENSE`、`ADDITIONAL_LICENSE_INFO` 与 `ASSEMBLY_EXCEPTION`。再次提供二进制下载时，请一并保留对应源码与构建脚本的同等下载途径、现有许可和声明。参见 [Adoptium 许可说明](https://adoptium.net/docs/faq/)及 [GPLv2 第 3 条](https://opensource.org/license/gpl-2.0)。

## Kache 2.1.0 的元数据差异

[Maven Central 的 POM](https://repo.maven.apache.org/maven2/com/mayakapps/kache/kache-jvm/2.1.0/kache-jvm-2.1.0.pom) 中许可名称写作 MIT，但该版本的 [LICENSE](https://github.com/MayakaApps/Kache/blob/cba110c9e4233f9e3e229da215aed78658ad445a/LICENSE) 和 [README](https://github.com/MayakaApps/Kache/blob/cba110c9e4233f9e3e229da215aed78658ad445a/README.md#license) 标明 Apache 2.0。核对结果如下。

- 本次 Gradle 使用的 `kache-jvm` 文件与 Maven Central 的同版本 JAR 一致，SHA-256 为 `42762e5d398619e13a2598f511c5dcd94b96e1d0fa4feb76f9ef98b5e161d787`。
- [同版本源码包](https://repo.maven.apache.org/maven2/com/mayakapps/kache/kache-jvm/2.1.0/kache-jvm-2.1.0-sources.jar) 的 11 个 Kotlin 文件与标签源码对应文件逐个相同。全部带有 Apache 2.0 文件头。署名包括 Copyright 2023-2024 MayakaApps、Copyright 2023 The Android Open Source Project 和 Copyright (C) 2015 The Android Open Source Project。
- 桌面构建裁剪后的 `resources/slimevr.jar` 保留 `META-INF/kache.kotlin_module`。没有发现原始 71 个 Kache 类文件路径或 `com/mayakapps/kache/` 下的类文件。此项检查无法排除编译器内联的代码。
- 本次按源码一侧的 [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) 保留原文和署名。许可正文已收入 `resources/licenses/software/NOTICES.txt` 的 `Kache-Apache.txt` 条目。清单保留 POM 差异供追溯，不据此推定另有 MIT 授权。以后更换依赖或改用其他版本时请重新核对。

## 其他组件

- `resources/licenses/software/` 中的清单、声明和说明覆盖构建清单内 70 个 JVM 依赖、193 个 npm 依赖和 12 份补充文本。清单包含裁剪前的依赖。安装目录还保留 `resources/ThirdPartyNotices.txt`。
- Electron 和 Chromium 的许可在安装目录的 `LICENSE.electron.txt` 与 `LICENSES.chromium.html`。SolarXR、ktmath、OpenVR、FlatBuffers 的许可在 `resources/licenses/` 对应目录或文件。
- 以上核对仅对应本次分发文件。未逐项调查上游所有历史素材的独立权属。若重新打包、替换运行时或改变分发方式，请据实更新版本、校验值与声明。
