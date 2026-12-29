# Slime Diagnostics 字体与第三方素材说明

本清单列出随 Slime Diagnostics 提供的界面资源。下文的文件路径以源码仓库根目录为准。Windows 桌面版将本说明与许可原文放在安装目录的 `resources/licenses/assets/`，可以离线查看。再分发时请一并保留本说明和对应的许可文件。

## 字体

`gui/public/fonts/` 中的 7 个字体文件与 [SlimeVR Server 21.1.0 的字体目录](https://github.com/SlimeVR/SlimeVR-Server/tree/c11dc54ed1a745ffc4b15db7f820d8d0c1993990/gui/public/fonts) 逐个一致。另有默认字体 Poppins，由构建依赖提供。本版未修改字形。

| 字体与版本 | 实际使用的文件或入口 | 版权声明与许可原文 |
|---|---|---|
| [Poppins](https://github.com/itfoundry/Poppins) · 软件包 5.2.7 | `gui/src/index.tsx` 引入 `@fontsource/poppins` 的 `500.css` 和 `700.css` | Copyright 2020 The Poppins Project Authors · [SIL OFL 1.1](Poppins-OFL.txt) |
| [Lexend](https://github.com/googlefonts/lexend/blob/0a77facc65ff4022b7bac706c6278609d2c46299/OFL.txt) · 1.008 | `Lexend[HEXP,wght].woff2` | Copyright 2019 The Lexend Project Authors · [SIL OFL 1.1](Lexend-OFL.txt) |
| [Noto Sans](https://github.com/notofonts/latin-greek-cyrillic/blob/4bc63d7ebca1faed49c6c685f380ba0abc2c1941/OFL.txt) · 2.015 | `noto-sans-v42-latin-regular.woff2`，拉丁字符子集 | Copyright 2022 The Noto Project Authors · [SIL OFL 1.1](NotoSans-OFL.txt) |
| [OpenDyslexic](https://github.com/antijingoist/opendyslexic/tree/fd3cc35dd150c3e970042f241d85340635b5ca80/compiled) · 0.005 | `OpenDyslexic-Regular.woff`、`OpenDyslexic-Italic.woff`、`OpenDyslexic-Bold.woff`、`OpenDyslexic-Bold-Italic.woff` | Copyright © 2019 by Abbie Gonzalez. All rights reserved. · [SIL OFL 1.1](OpenDyslexic-OFL.txt) |
| [Ubuntu](https://canonical.com/legal/font-licence) · 0.83 | `Ubuntu-R.woff2` | Copyright 2011 Canonical Ltd. Licensed under the Ubuntu Font Licence 1.0 · [Ubuntu Font Licence 1.0](Ubuntu-UFL.txt) |

- Lexend 字体内部标注 2019 年，项目许可文件标注 2018 年并保留名称 “RevReading Lexend”。本清单同时保留两处声明。
- OpenDyslexic 的四个 WOFF 文件与作者 2019 年 9 月 16 日提交中的文件逐一匹配。随附[同一提交的许可](https://github.com/antijingoist/opendyslexic/blob/fd3cc35dd150c3e970042f241d85340635b5ca80/OFL.txt)，保留名称 “OpenDyslexic”。
- Ubuntu 署名取自字体内部，许可正文取自 [Google Fonts 收录的 UFL 文件](https://github.com/google/fonts/blob/90abd17b4f97671435798b6147b698aa9087612f/ufl/ubuntu/UFL.txt)。Poppins 许可来自锁定版本的 `@fontsource/poppins/LICENSE`。系统提供的候选字体（如 Noto Sans CJK）不随这些文件分发。

## 语言选择与界面图标

`gui/src/i18n/names.ts` 通过 `@twemoji/svg` 15.0.0 引入 25 个 SVG，用于显示旗帜、地球等语言选项。界面按需选取及缩放这些图形。

- [Twemoji 图形](https://github.com/twitter/twemoji) © 2019 Twitter, Inc. and other contributors，另见 [Twemoji 社区项目](https://github.com/jdecked/twemoji)。图形使用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，附[完整条款](CC-BY-4.0.txt)。
- [@twemoji/svg 软件包](https://www.npmjs.com/package/@twemoji/svg/v/15.0.0) Copyright (c) 2023 Samuel Kopp，附[软件包 MIT 许可](Twemoji-SVG-MIT.txt)。图形的署名和许可单独适用。

下列图形随 SlimeVR 的 React 组件引入，主要位于 `gui/src/components/commons/icon/`。组件将 SVG 路径嵌入界面，按场景调整大小、颜色、方向或叠加状态标记。表中列出可与公开图形对应的例子，链接用于核对来源，未将图标库的版本当作最初引入时间。

| 图形来源与署名 | 对应组件示例 | 随附许可 |
|---|---|---|
| [Heroicons](https://github.com/tailwindlabs/heroicons/tree/v2.2.0) · Copyright (c) Tailwind Labs, Inc. | `BellIcon`、`TrackerArrow`、`ExtensionArrow` | [MIT](Heroicons-MIT.txt) |
| [Ionicons](https://github.com/ionic-team/ionicons/tree/v7.4.0) · Copyright (c) 2015-present Ionic | `HumanIcon` 和 `PawIcon` 的身体与爪印图形 | [MIT](Ionicons-MIT.txt) |
| [Font Awesome Free](https://fontawesome.com/license/free) · Fonticons, Inc. | `BulbIcon` 的 [lightbulb](https://github.com/FortAwesome/Font-Awesome/blob/5.15.4/svgs/solid/lightbulb.svg) 和 `HeadsetIcon` 的 [vr-cardboard](https://github.com/FortAwesome/Font-Awesome/blob/6.4.0/svgs/solid/vr-cardboard.svg)，头显状态可叠加斜线 | [图形 CC BY 4.0](CC-BY-4.0.txt) · [分项声明](FontAwesome-Free.txt) |
| [Material Symbols](https://github.com/google/material-design-icons) · Google | `HomeIcon`、`ChecklistIcon`、`PercentIcon`、`SkiIcon` | [Apache 2.0](Material-Apache-2.0.txt) |
| [Material Design Icons](https://github.com/Templarian/MaterialDesign) · Pictogrammers 及贡献者 | `ArrowIcons` 中的上下箭头对应 `chevron-down`，`RecordIcon` 对应 `movie-open` | [图标集声明](Pictogrammers.txt) · [Apache 2.0](Material-Apache-2.0.txt)，另有署名的图形遵循各自许可 |

## 上游插图、音效、视频和模型

下表列出与 [SlimeVR Server 21.1.0 固定提交](https://github.com/SlimeVR/SlimeVR-Server/tree/c11dc54ed1a745ffc4b15db7f820d8d0c1993990/gui/public) 一致的资源。上游项目署名为 Copyright (c) 2020 Eiren Rain and SlimeVR Contributors。项目的 `LICENSE-MIT`、`LICENSE-APACHE` 和 [商标说明](https://github.com/SlimeVR/SlimeVR-Server/blob/c11dc54ed1a745ffc4b15db7f820d8d0c1993990/TRADEMARK.md) 随源码保留。

| 源码位置 | 内容 |
|---|---|
| `gui/public/images/`，不含 `rf-guide/` | 39 张插图和动图，包括安装、佩戴、校准和状态引导 |
| `gui/public/models/` | 姿态预览模型 `tracker.gltf` 和 `extension.gltf` |
| `gui/public/sounds/` | 14 个 OGG 音效，涵盖重置、暂停、恢复与提示音 |
| `gui/public/videos/` | `autobone.webm` 和 `turn-on-tracker.webm` 两段引导视频 |
| `assets/img/onboarding.png`、`gui/src/logo.svg` | 上游文档截图及源码中的 React 标志。两者均未用作本版应用图标 |

另有 `gui/src/sounds/xylophone.ts` 的提示音生成代码，Copyright (c) 2019 Justin Taddei。保留源文件头，并附[原 MIT 声明](Xylophone-MIT.txt)。

上表记录文件的直接来源。对于上游没有逐项标明作者或独立许可的插画、音视频、模型和其他内嵌图形，本项目不另行授予独立素材许可。Steam、VRChat、SlimeVR 等名称或标识用于说明兼容对象，权利归相应持有人。若要单独提取、改作宣传或用作品牌标志，请另行核实相应权利。

## 本版新增图形

- **双板无线测试**　`gui/public/images/rf-guide/pose-1.png` 至 `pose-6.png` 来自动捕教程的摆法示意图，经裁剪和整理。前三张展示贴近摆法，后三张使用 AI 辅助制作的 7 cm 间隔示意图。
- **应用标识**　手持扳手的史莱姆由本项目使用 AI 辅助制作，导出为网页图标、桌面及托盘图标、安装程序图标和移动端启动图标。它与 SlimeVR 官方标志分开使用。

本清单只覆盖界面素材和相关署名。协议、服务端、运行时与构建依赖的说明见源码根目录的 `UPSTREAM.md` 和 `server/core/resources/ThirdPartyNotices.txt`。
