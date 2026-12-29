# 参与本项目

本项目维护的是非官方教程配套版本。有关本版测试调试功能的问题，先查阅 [使用说明](新手版说明.md)。反馈时写明复现步骤和固件版本，使用 A、B 等代号区分设备。请移除真实设备 ID、序列号、配对码、个人名称、文件路径和动作记录。

## 提交修改

1. 以本项目的 `main` 为起点，在独立分支修改。保留[上游许可和署名](UPSTREAM.md)。涉及上游项目的贡献，请另行遵守[上游贡献规则](https://github.com/SlimeVR/SlimeVR-Server/blob/c11dc54ed1a745ffc4b15db7f820d8d0c1993990/CONTRIBUTING.md)。
2. 编译和测试按 [Windows 构建说明](BUILD-WINDOWS.md) 进行。前端改动运行 `gui`，服务端改动运行 `server`，原生组件改动运行 `native`。提交前可执行下方命令核对模拟提交、依赖声明和各模块编译结果。默认没有推送、发版、上传构建产物或同步翻译的工作流。
3. 调试通信只修改 [独立调试协议](diagnostics-protocol/README.md)。普通 SolarXR 定义随上游同步。运行 `python tools/build_windows.py regenerate` 后审阅生成文件，再运行 `python tools/build_windows.py protocol`。定义与生成结果一起提交。
4. 使用虚构的测试设备和可复现的模拟输入。区分模拟测试、桌面操作和硬件实测，写明未覆盖的场景。请勿提交日志、配置、固件二进制、凭据、个人设备记录或构建输出。

```powershell
git status --short
git diff --cached --check
python -I -B tools\test_privacy.py
python -I -B tools\test_notices.py
python -I -B -u tools\build_windows.py verify
```

隐私测试在独立的临时 Git 仓库中用虚构文件执行 `git add -A`。忽略规则无法保护已跟踪的文件、强制添加的文件和任意改名的导出数据。请在仓库外解压诊断包。受版本管理的 `gui/.env` 仅存放公开默认值，个人设置使用 `.env.local`。提交前仍要检查暂存区的内容。

更换运行依赖时，按[软件依赖与许可](SOFTWARE.md)核对版本和原始声明。原始构建报告包含本地路径，不要随源码提交。

## 同步上游与拆分模块

先查阅[重构基线](docs/refactor/README.md)中的改动清单、协议兼容要求和手工验收项目。可在源码根目录运行 `python -I -B -X utf8 tools/check_refactor.py --full` 复测。该命令只编译和测试，不制作安装包。

## 许可

请确认有权提交相关代码、文档和素材，并遵守所在目录的许可要求。新增代码沿用项目的 [MIT](LICENSE-MIT) 与 [Apache 2.0](LICENSE-APACHE) 双许可贡献规则。请保留第三方作者信息、使用条件和来源记录。
