# Slime Diagnostics 21.1.7 · Windows x64 构建

Slime Diagnostics 是基于 [SlimeVR Server 21.1.0](https://github.com/SlimeVR/SlimeVR-Server/tree/c11dc54ed1a745ffc4b15db7f820d8d0c1993990) 的非官方修改版。构建时使用仓库内的 SolarXR 源码和生成文件。取得完整源码目录即可，无需 Git 历史、初始化子模块或复制已有安装目录。

## 首次构建

1. 在 Windows x64 上准备 Python 3.10 或更新版本、PowerShell 7（`pwsh.exe`）、支持解压 tgz 和 7z 的 `tar.exe`，以及 Visual Studio 2022 或 Build Tools 2022。安装「使用 C++ 的桌面开发」中的 MSVC v143、Windows SDK 和 C++ CMake 工具，CMake 至少 3.26。脚本可通过 Visual Studio 的 vswhere 找到自带的 CMake。
2. 使用可写、路径较短的源码目录，例如 `D:\src\svr`。预留至少 10 GB 可用空间用于依赖和中间文件。避开受保护的系统目录。首次构建需要访问 GitHub 下载与 codeload、Gradle、Maven、JitPack、Node.js 和 npm 仓库。
3. 在含 `gradlew.bat` 的源码根目录打开 PowerShell，运行下方命令。Windows 上也可以把 `python` 换成 `py -3`。

```powershell
python -I -B -u tools\build_windows.py portable
```

命令依次校验协议，运行后端测试并编译服务端，构建 SteamVR 辅助程序，安装和测试前端依赖，组装 Electron，再打包 Windows x64 免安装绿色 ZIP。程序使用软件包内的 Java 17 做主类加载检查。全程不需要连接动捕设备。脚本未配置发布和代码签名，不会执行安装、启动服务或刷写设备。

- 默认生成绿色免安装 ZIP：`build\portable\Slime-Diagnostics-<版本>-Portable-x64.zip`，旁边有对应的 `.zip.sha256`。ZIP 内顶层目录为 `Slime Diagnostics/`，自动写入 `resources/portable.flag` 和根目录 `使用说明.txt`（来自 `gui/electron/resources/portable-readme.txt`），并拒绝混入 `data/`、日志、配置、`Uninstall.exe` 或 `.uf2`。版本来自 [gui/package.json](../../gui/package.json)。同一版本号下的本地测试包也可能有不同的内容，用校验值区分。
- 完整桌面目录在 `build\diagnostics\windows-installer\artifacts\win-unpacked\`。需保留整个目录，单独复制主程序会缺少依赖。
- 21.1.7 面向观众只分发绿色免安装 ZIP，详见[绿色版使用说明](../guide/使用手册.md#绿色版)。如需为内部兼容目的构建传统 NSIS 安装包，可改用 `installer` 目标（输出在 `build\diagnostics\windows-installer\nsis\`）；早期 WiX 和独立 MSI 升级步骤仅保留在下方作历史参考。
- 首次编译需要联网。离线指用户解压运行绿色版时无需联网装 Java。构建脚本会在本地 `build\tools`、`build\cache`、`build\native` 和各工程的输出目录保存依赖或中间文件。不要将这些目录提交为源码或附到发布包里。

若测试时报 `ClassNotFoundException: worker.org.gradle.process.internal.worker.GradleWorkerMain`，请检查源码目录和自定义 `GRADLE_OPTS`。在系统 ANSI 代码页为 936 且源码路径含非 ASCII 字符时，脚本只对 Gradle 子进程设置 `-Dfile.encoding=GBK`，并保留用户显式指定的编码。路径含当前代码页无法表示的字符时，可以改用纯英文短目录再试。

## 历史参考：仅供旧 WiX 安装升级

（21.1.7 面向观众只发布绿色免安装 ZIP，不提供 WiX / MSI 附件；以下仅保留供维护旧安装兼容。）先完成上面的桌面构建。另备 WiX Toolset 3.14.1，将 `candle.exe`、`light.exe`、配套扩展和其他文件按原目录结构放在 `build\diagnostics\windows-installer\wix\` 下。使用 PowerShell 7 在仓库根目录执行以下命令。

```powershell
$node = (Get-ChildItem -Path '.\build\tools\node-*\node.exe' | Select-Object -First 1).FullName
& $node .\gui\dev\build-diagnostics-msi.mjs
if ($LASTEXITCODE -ne 0) { throw 'MSI build failed' }
pwsh.exe -NoProfile -NonInteractive -File .\gui\dev\build-tracker-diagnostics-exe.ps1
```

两个文件均在 `build\diagnostics\windows-installer\final\`。早期通过 WiX 捆绑安装的用户只运行 `Upgrade-WiX-x64.exe` 结尾的文件。以前单独安装 MSI 的用户只运行 MSI。请保留原有两组 WiX 升级码、NSIS 登记项、应用 ID 和配置目录。安装程序会检查原安装方式，避免在已装另一种版本时重复登记。

## 按需执行

保持命令前半部分不变，把最后的 `portable` 替换为下表中的目标。分步命令只运行指定部分。

| 目标 | 作用 |
|---|---|
| `protocol` | 在临时目录生成五种语言的代码并与仓库核对，不写入源码 |
| `regenerate` | 编辑协议定义后，按差异写回生成文件。提交前检查改动并再运行 `protocol` |
| `server` | 下载 JDK 和 JRE，用 Gradle 运行核心测试、生成 `server\desktop\build\libs\slimevr.jar` 并检查 Java 17 加载 |
| `native` | 编译 x64 绑定服务和安装前文件占用检查工具 `DiagnosticsFileCheck.exe`，准备 OpenVR DLL 和许可文件 |
| `gui` | 安装锁定依赖，编译协议 TypeScript，运行 Node 和 UF2 模拟测试、类型检查及 Electron 前端构建 |
| `notices` | 在 `server` 和 `gui` 成功后，离线生成并核对[软件依赖和许可](../licenses/SOFTWARE.md)，输出到 `build/software-licenses/` |
| `verify` | 不打包的完整编译验证。依次运行协议、服务端、原生组件、前端和许可检查，到此停止 |
| `desktop` | 执行完整桌面构建，跳过 ZIP 与安装包打包 |
| `portable` | 默认目标，执行完整桌面构建并生成 Windows x64 免安装绿色 ZIP 及 SHA-256 校验值 |
| `installer` | 完整桌面构建，加上传统离线 NSIS EXE 和 SHA-256 校验值（历史兼容用） |

只编译和测试时可选 `verify`。如需同时核对协议、模块依赖和兼容标识，运行 `python -I -B -X utf8 tools/check_refactor.py --full`。详见[回归检查](../refactor/README.md#如何复测)。

桌面构建产物写入 `build\diagnostics\`。构建和回归测试只依赖本仓库的源码、工具及下列构建依赖。

桌面构建会将 [USB 检测脚本](../../gui/dev/diagnostics-usb.ps1)和 [UF2 刷写脚本](../../gui/dev/diagnostics-uf2.ps1)放入 `resources\diagnostics\`，并逐个比对 SHA-256。更新 Electron 时请同步核对[资源清单](../../gui/electron-builder.diagnostics.yml)与[主进程的加载路径](../../gui/electron/diagnostics/desktop.ts)。

## 单独验证 Windows 启动、退出和文件占用

Windows 安装版仅使用 `resources\jre\bin\java.exe`。开发版在内置运行时不可用时仍可用 `JAVA_HOME`。安装和卸载前，NSIS 与 WiX 会检查目标目录的程序文件是否仍在使用。NSIS 还检查 `Uninstall.exe` 的删除权限和占用情况。预检工具不会删除文件或结束用户进程。

完成 `verify` 后，在仓库根目录用 PowerShell 7 执行下面的测试。它会复制 JRE 到带中文和空格的临时目录，启动只监听本机临时端口的测试进程，验证关闭、管道中断及新旧版本文件占用。不会连接设备或启动安装程序。

```powershell
$versions = Get-Content -Raw .\tools\windows-tools.json | ConvertFrom-Json
function Get-DiagnosticsToolPath([string]$name) {
    Join-Path $PWD ('build\tools\' + $name + '-' + $versions.$name.sha256.Substring(0,12))
}
$node = Join-Path (Get-DiagnosticsToolPath 'node') 'node.exe'
& $node .\gui\scripts\windows-lifecycle-smoke.mjs (Get-DiagnosticsToolPath 'jdk')
if ($LASTEXITCODE -ne 0) { throw 'Windows lifecycle smoke test failed' }
```

本地已有锁定版本的 Electron 运行时后，用 PowerShell 7 运行下面的脚本。需要可用的 Windows 桌面和空闲的本机 21112 端口。脚本在 `build` 下为每个场景创建独立配置和日志目录，使用本机 WebSocket 模拟连接状态。

```powershell
& .\gui\scripts\test-windows-tray.ps1
```

完整测试包括托盘独立退出、首次选择退出、首次连接中、连接超时、连接后断线、前端无响应和退出中重开。只测快速重开时可加 `-Scenario reopen`。该场景在测试进程中延迟一次窗口配置写入 2.2 秒，启动第二个真实 Electron 进程，以便在退出期间验证单实例锁和重开流程。

快速重开测试会在替代窗口加载前及退出后分别解析桌面设置、内层配置、缓存和窗口状态，并核对测试配置的 UUID 与托盘偏好。它核对第二次启动的进程退出码，并等待原进程、第二次启动和替代进程对应的三个 PID 全部退出。失败时仅报告，不终止进程。若要重复三遍，请使用 `-Scenario reopen,reopen,reopen`。

发布绿色版前，请在干净的 Windows 环境中解压 ZIP，验证首次启动、从托盘退出和[迁移旧版设置](../guide/使用手册.md#更新与保留设置)。在已配置 SteamVR 的测试环境中，另行验证随包驱动的注册和取消注册。只有构建传统安装包时，才需额外验证安装、升级回滚和卸载流程。

## 通信协议

协议基于 [SolarXR 00c38a6](https://github.com/SlimeVR/SolarXR-Protocol/tree/00c38a6dc28070b30850a89c26b17928e56245d4)。普通通信使用官方协议。测试调试独立使用 [diagnostics.fbs](../../diagnostics-protocol/diagnostics.fbs)，沿用同一个监听端口，前端和服务端需要配套使用。见[调试协议与兼容说明](../../diagnostics-protocol/README.md)。

运行 `regenerate` 后，审阅定义和生成代码的改动。SolarXR 生成 Java、C++、TypeScript、Rust 和 Kotlin 文件，独立调试协议生成 Java 和 TypeScript 文件。旧文件失去对应定义时脚本会列出路径并停止。校验仅忽略 CRLF 与 LF 的差异。

`python -I -B -X utf8 tools/check_refactor.py --full` 还会在临时目录用模拟串口启动本机回环连接测试，使用系统分配的临时端口。它不会打开硬件或生成安装包。

## 依赖来源

| 层次 | 版本和维护位置 |
|---|---|
| 便携工具 | [windows-tools.json](../../tools/windows-tools.json) 固定 Temurin JDK 21.0.13.1+2、JRE 17.0.21.1+2、Node 24.18.0、pnpm 10.33.0、flatc 22.10.26、Electron 40.9.1、NSIS 3.0.4.1 的下载地址与 SHA-256。初次解包前核对哈希，后续复用本机构建目录 |
| 服务端 | [Gradle Wrapper](../../gradle/wrapper/gradle-wrapper.properties) 校验 Gradle 8.14.4 分发包。[桌面设置](../../settings.core.gradle.kts) 无需 Android SDK。Java-WebSocket 1.6.0、jintellitype 1.5.6、JNA 和 jna-platform 5.19.1 在模块内固定 |
| 前端 | 使用 [pnpm-lock.yaml](../../pnpm-lock.yaml) 和 `--frozen-lockfile --ignore-scripts`。协议构建、运行时下载和各项测试由脚本显式调用 |
| 原生组件 | [CMakeLists.txt](../../bindings-provider/CMakeLists.txt) 按上游精确提交及压缩包 SHA-256 获取 [OpenVR](https://github.com/ValveSoftware/openvr/tree/91825305130f446f82054c1ec3d416321ace0072) 与 [FlatBuffers](https://github.com/google/flatbuffers/tree/203241ed3275625c8a25c4a1e7b86e3c0289c488)。使用 OpenVR SDK 的导入库和 DLL，编译本项目辅助程序。 |
| SteamVR 驱动 | [SlimeVR-OpenVR-Driver v6.0.0](https://github.com/SlimeVR/SlimeVR-OpenVR-Driver/releases/tag/v6.0.0) 的 win64 包与两份许可按 SHA-256 锁定。`native` 准备完整目录，`desktop` 逐文件复核 `resources/slimevr-openvr-driver-win64` 和许可。 |

Windows 绿色版启动服务端时会自动注入 `SLIME_SERVER_DISABLE_INSTALLER=1`，不会自动注册 SteamVR 驱动；窗口打开后仅执行一次只读检测 `slimevr.jar --check-bundled-driver`，仅当确认已安装并初始化 SteamVR 且尚无任何 SlimeVR 驱动时弹出一次可跳过/可关闭提醒的引导；实际注册或取消仅在用户确认后调用内置 Java 执行 `slimevr.jar --install` 或 `--remove-bundled-driver`，并在标准输出返回 `SLIMEVR_DRIVER_RESULT=...` 供界面核对。底层使用 SteamVR 的 `vrpathreg.exe`（含中文路径安全的 `openvrpaths.vrpath` 更新）检查与操作驱动：已有内置或外部驱动时保留原状，查找结果明确为缺少时才注册，取消注册只按当前目录路径移除，不影响其他 SlimeVR 安装。SteamVR 不可用时跳过。编译和模拟测试无需安装或运行 SteamVR。

升级工具时同步维护版本声明、锁文件与校验值。下载校验失败时先核对来源和版本，切勿直接跳过校验。验证首次编译时另取一份纯源码，使用新的可写路径，避免复用旧 `node_modules`、`.gradle`、`build` 或 `gui/out`。此流程只针对 Windows x64 桌面端，不覆盖 Android、固件工具链或其他平台，也不承诺不同机器生成的文件逐字节相同。

## 发行目录复核

教程配套版采用配置文件 [electron-builder.diagnostics.yml](../../gui/electron-builder.diagnostics.yml)。通用的 electron-builder.yml 属于上游构建流程。制作本项目的 Windows 桌面目录或本地安装包时，请使用本页的 Python 命令。此版本不提供自动发布工作流。

桌面构建会检查项目、SolarXR、ktmath、OpenVR 与 FlatBuffers 的许可文件，核对 JAR、辅助程序和 DLL 的内容摘要，并用随包 Java 17 进行主类加载检查。这些检查无法替代桌面交互、硬件收发和绿色版实测。发布前请同时核对[上游来源与修改说明](../UPSTREAM.md)。

桌面构建还会逐份比对[字体与第三方素材说明及许可](../../gui/public/licenses/assets/README.md)和 `resources/licenses/assets/` 中的文件。若文件缺失或内容不符，构建会在打包前停止。增添素材时，请同步更新清单和 `tools/build_windows.py` 中的 `verify_asset_notices`。
