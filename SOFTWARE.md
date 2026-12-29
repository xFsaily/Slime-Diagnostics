# Slime Diagnostics · Windows 软件依赖与许可

本说明覆盖 Windows x64 桌面程序。源码内的审核清单为 `tools/software-inventory.json`，补充的许可原文位于 `tools/notices/`。应用安装目录下的 `resources/licenses/software/` 预留三个文件供离线查阅。

| 文件 | 内容 |
|---|---|
| `README.md` | 本说明和需要单独关注的许可差异 |
| `inventory.json` | 以包名和版本区分的 Java 与 npm 依赖、补充声明校验值和汇总文本校验值 |
| `NOTICES.txt` | 逐项标注包名和原文件名的许可、版权和致谢，内容相同的文本仅保存一份 |

## 核对范围

- **服务端**　按 Gradle 的 `runtimeClasspath` 收录裁剪前的第三方 JAR，提取各自的 LICENSE、NOTICE、COPYING 等文本，避免合并 JAR 时同名文件相互覆盖。清单可能包含裁剪后没有执行代码的模块。项目自身、SolarXR 和 ktmath 的许可另见 `resources/licenses/`，上游声明另存于 `resources/ThirdPartyNotices.txt`。
- **界面和桌面进程**　检查 Electron 主进程、预加载脚本和渲染进程实际输出的模块，以及应用声明的外部运行依赖和已安装的可选依赖。包括构建时内联到界面的开发依赖。工具链中只参与编译、测试和安装程序制作的组件不计入此表。
- **图形、字体与音效**　参见 `resources/licenses/assets/README.md`。例如 Twemoji 图形与包装代码分别采用 CC BY 4.0 和 MIT。
- **原生组件**　OpenVR 和 FlatBuffers 的许可分别随 `resources/licenses/OpenVR.txt`、`resources/licenses/FlatBuffers.txt` 提供。两份文件从构建时校验过的 SDK 源码复制。
- **SteamVR 驱动**　Windows x64 开发分支使用 [SlimeVR-OpenVR-Driver v6.0.0](https://github.com/SlimeVR/SlimeVR-OpenVR-Driver/releases/tag/v6.0.0) 官方预编译文件。原始 `LICENSE-MIT` 和 `LICENSE-APACHE` 位于 `resources/licenses/SlimeVR-OpenVR-Driver/`，下载地址和校验值见 `tools/windows-tools.json`。
- **运行时**　Electron 40.9.1 的许可和 Chromium 第三方声明见程序目录的 `LICENSE.electron.txt` 和 `LICENSES.chromium.html`。Temurin 17.0.21.1+2 保留 `resources/jre/legal/` 下各模块的许可、例外和附加声明。该版本运行时记录的 [OpenJDK 源码](https://github.com/adoptium/jdk17u/tree/41b754a57540) 和 [Temurin 构建脚本](https://github.com/adoptium/temurin-build/tree/8d9fd6fa96e5066571a13823b07c2934e5958d8b) 可用于定位对应源码。对外分发二进制前还应核对实际运行时版本、对应源码的取得方式和发布渠道。

## 补充声明与选择依据

| 对象 | 依据和处理 |
|---|---|
| jSerialComm 2.11.3、JNA / JNA Platform 5.19.1 | 使用 [jSerialComm](https://github.com/Fazecast/jSerialComm/blob/v2.11.3/NOTICE) 和 [JNA](https://github.com/java-native-access/jna/blob/5.19.1/LICENSE) 各自提供的 Apache 2.0 选项，保留原声明。另附 [JNA 内的 libffi 许可](https://github.com/java-native-access/jna/blob/5.19.1/native/libffi/LICENSE) |
| hid4java 0.8.0 | 附 [hid4java 的 MIT 原文](https://github.com/gary-rowe/hid4java/blob/hid4java-0.8.0/LICENSE)。该包中 Windows DLL 的版本字符串为 0.14.0，另附 [HIDAPI 许可选项](https://github.com/libusb/hidapi/blob/hidapi-0.14.0/LICENSE.txt)并采用 [BSD 条款](https://github.com/libusb/hidapi/blob/hidapi-0.14.0/LICENSE-bsd.txt) |
| Netty 4.1.106.Final | 按[该标签的 NOTICE](https://github.com/netty/netty/blob/netty-4.1.106.Final/NOTICE.txt)保存主许可、声明及所引用的 30 份文本。这里保留上游完整说明，部分条目对应其他平台或可选组件 |
| Kache 2.1.0 | [Maven POM](https://repo.maven.apache.org/maven2/com/mayakapps/kache/kache-jvm/2.1.0/kache-jvm-2.1.0.pom) 声明 MIT，[同版本源码许可](https://github.com/MayakaApps/Kache/blob/v2.1.0/LICENSE)和 [README](https://github.com/MayakaApps/Kache/tree/v2.1.0#license) 标注 Apache 2.0。两项来源在清单中分别标记，保留 MayakaApps 署名并附该标签的许可原文。此差异仍需在对外分发二进制前复核 |
| Protobuf Java、Java-WebSocket 和 SLF4J | 保留上游声明，补充 [Protobuf 4.31.1 对应许可证](https://github.com/protocolbuffers/protobuf/blob/v31.1/LICENSE)、[Java-WebSocket 1.6.0 许可](https://github.com/TooTallNate/Java-WebSocket/blob/v1.6.0/LICENSE)和 [SLF4J 1.7.25 许可](https://github.com/qos-ch/slf4j/blob/v_1.7.25/LICENSE.txt)。新版 SLF4J API 的许可随 JAR 提取 |
| Fluent、cached-iterable | 对未单列许可文件的四个 Mozilla 软件包，按各包元数据保留 Apache 2.0 正文 |
| Sapphire 和 tiny-case | 两个 Sapphire 包使用[项目 MIT 原文](https://github.com/sapphiredev/utilities/blob/835b408e8e/LICENSE.md)。[tiny-case 1.0.3](https://github.com/jquense/tiny-case/blob/5685dec5b69ced78766d12561a4e7a0ae6d4b75d/package.json) 仅提供作者 Jason Quense 和 MIT 声明，另附 [MIT 通用条款](https://spdx.org/licenses/MIT.html)，未补写未知的版权年份 |
| css-mediaquery、flatbuffers | 按锁定软件包中的 LICENSE 文件核对，分别记录为 BSD-3-Clause 和 Apache-2.0 |

## 更新依赖时

在 Windows 源码根目录运行 `python -I -B tools/build_windows.py verify`，会编译和比对清单，不组装桌面程序或生成安装包。单独复核已编译的模块可运行 `python -I -B tools/build_windows.py notices`。

新增依赖、版本或许可声明发生变化时，先检查实际包的源码许可、作者和 NOTICE，再运行 `python -I -B tools/software_notices.py --candidate` 生成 `build/reports/software-candidate.json` 供比较。新的 JVM 条目标为 `REVIEW`。人工核实后再更新仓库清单和补充原文，运行验证。候选文件不会自动成为分发依据。

编译时生成的 Gradle 和 Rollup 原始报告包含本机绝对路径，仅保存在构建目录。请勿将这些原始报告发布。自动核对只验证记录的包、许可和文本变化，无法判定所有嵌入代码的版权归属或代替发布复核。
