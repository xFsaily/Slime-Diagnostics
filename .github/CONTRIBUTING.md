# 参与本项目

## 反馈问题

请先查阅[使用手册](../docs/guide/使用手册.md)。提 Issue 时写明版本、设备型号、复现步骤和错误提示。用 A、B 代称设备，遮住编号、配对码和本机路径。请勿公开上传诊断包、串口原文或动作记录。

## 提交改动

1. 从本仓库 `main` 新建分支。使用模拟数据，个人设置放在 `.env.local`。提交前检查暂存内容，排除日志、凭据、固件和构建产物。
2. 参照[模块说明](../docs/refactor/modules.md)和[调试协议](../diagnostics-protocol/README.md)修改。更换依赖时核对[软件许可](../docs/licenses/SOFTWARE.md)。
3. 按 [Windows 构建说明](../docs/development/BUILD-WINDOWS.md)准备环境，在源码根目录运行以下命令。在提交说明里区分模拟测试、实机验证和未覆盖的场景。

```powershell
git status --short
git diff --cached --check
python -I -B -X utf8 tools/check_refactor.py --full
```

请确认有权提交相关内容，保留[上游署名](../docs/UPSTREAM.md)及第三方声明。新增代码沿用 [MIT](../LICENSE-MIT) 和 [Apache 2.0](../LICENSE-APACHE) 双许可贡献规则。向 SlimeVR 官方提交时请参阅[上游指南](https://github.com/SlimeVR/SlimeVR-Server/blob/c11dc54ed1a745ffc4b15db7f820d8d0c1993990/CONTRIBUTING.md)。
