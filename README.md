# The TickTale

[在线体验](https://ticktale.online/) · [注册账号](https://ticktale.online/#register) · [线下说书](https://ticktale.online/storyteller/) · [用户手册](docs/submission/03-用户手册与部署指南.md) · [四份项目文档与 PDF](docs/submission/README.md)

The TickTale 是一款支持真人与 AI 同桌的《血染钟楼》应用。朋友们可以远程连麦开局，也可以围坐一桌，由说书人用一台设备主持。想独自熟悉角色时，可以让 AI 补齐空位，或在单人模拟里切换视角，检查同一次行动在各席位留下的线索。

<a href="docs/submission/assets/manual-workbench.png"><img src="docs/submission/assets/manual-workbench.png" width="49%" alt="占卜师在工作台选择两名玩家，当前已选中 4 号"></a>
<a href="docs/submission/assets/manual-vote.png"><img src="docs/submission/assets/manual-vote.png" width="49%" alt="白天表决，2 号已举手，等待计票指针经过"></a>

同一场对局中，2 号在夜里查验两名玩家，白天又参与了对其中一人的表决。[手册第五章](docs/submission/03-用户手册与部署指南.md)用这场对局串起选人、说书人裁决、提名和计票。

## 开始体验

| 场景 | 从这里开始 |
| --- | --- |
| 和朋友在线开一局 | 在登录页选择「游客联机」，创建真人房间后分享邀请链接或六位房号。 |
| 让 AI 补位或主持 | 登录后配置可用的模型，在「联机对局」创建房间，选好说书人并安排 AI 席位。[操作步骤](docs/guides/gameplay/ai-seats.md) |
| 在一台设备上主持 | 打开[线下说书助手](https://ticktale.online/storyteller/)，排座、分角并代录现场决定。需要多份存档时请先登录。 |
| 练习规则与裁决 | 在「单人模拟」切换说书人和玩家视角，逐步检查角色能力的结算。[模拟说明](docs/guides/gameplay/simulator.md) |

[注册页](https://ticktale.online/#register)会显示站点当前开放的方式。游客进度和账号档案彼此独立，需要保存个人剧本或长期保留线下进度时，请先登录账号。

## 本地启动

在仓库根目录使用 Node.js 22.12 或更高版本和 pnpm 10.8.1。首次运行时创建一个本地账号，在终端提示时输入密码。

```sh
pnpm install --frozen-lockfile
pnpm account:create --username keeper --email keeper@example.com --display-name "说书人"
pnpm dev
```

浏览器打开 <http://127.0.0.1:5173>，主服务默认监听 `127.0.0.1:8787`。已有账号时直接运行 `pnpm dev`。本地注册默认关闭，账号和资料由 PGlite 保存在 `.data/ticktale`。补建账号前请先停掉占用这份数据库的服务。

基础对局可以直接在本地运行。接入模型、部署独立语音或配置 PostgreSQL 与 Redis 时，请查阅[运行指南](docs/guides/operations/Runtime.md)、[语音部署](docs/guides/operations/PublicVoice.md)和[注册准入](docs/guides/operations/RegistrationAdmission.md)。

## 工程概览

一个占卜师选了谁、说书人告知了什么、当时究竟发生了什么，可能是三份不同的记录。服务端在结算时分开保存这些事实，再按查看者权限生成工作台和 AI 输入。系统设计文档以一次受干扰的占卜为例，说明从房间命令到发言与复盘的完整过程。

![客户端、主服务、规则引擎、语音服务和存储之间的调用关系](docs/submission/assets/system-architecture.svg)

项目使用 TypeScript 与 pnpm 工作区。三个应用共享九个包，角色扩展、网络契约和存储实现可以独立维护。

| 目录 | 职责 |
| --- | --- |
| [apps/web](apps/web/) | React、Vite 工作台与大厅，复用行动卡和视角投影 |
| [apps/server](apps/server/) | Node.js 主服务，管理账号、房间、对局、AI 调用和记录 |
| [apps/voice-sfu](apps/voice-sfu/) | 使用 mediasoup 转发 WebRTC 音频 |
| [packages](packages/) | 规则内核、182 个角色插件、房间、账号、通信、协议、内容、模型与持久化 |
| [room-lab](room-lab/) · [scripts](scripts/) | 房间联调、资源检查、测试与文档导出 |

## 文档与贡献

| 项目文档 | 阅读重点 | 导出文件 |
| --- | --- | --- |
| [需求分析说明书](docs/submission/01-需求分析说明书.md) | 使用场景与验收条件 | [PDF](docs/submission/pdf/01-需求分析说明书.pdf) |
| [系统设计文档](docs/submission/02-系统设计文档.md) | 技术选型、引擎、调度、AI、交互与部署 | [PDF](docs/submission/pdf/02-系统设计文档.pdf) |
| [用户手册与部署指南](docs/submission/03-用户手册与部署指南.md) | 开局、实机操作、本地运行与维护 | [PDF](docs/submission/pdf/03-用户手册与部署指南.pdf) |
| [测试与性能验证报告](docs/submission/04-测试与性能验证报告.md) | 测试条件、性能数据、局限与团队分工 | [PDF](docs/submission/pdf/04-测试与性能验证报告.pdf) |

开发时可以从[工程文档总览](docs/README.md)进入[源码导览](docs/reference/platform/README.md)、[角色开发流程](docs/guides/development/character-development.md)、[AI 提示词](docs/reference/ai/README.md)和[工作台交互](docs/design/ui/workbench.md)。修改后按影响范围运行 `pnpm typecheck`、`pnpm test` 或 `pnpm build`。提交约定见[协作指南](CONTRIBUTING.md)。

由 **Clockwise Disguise** 团队的吴启轩和祝一铭开发。[GitHub](https://github.com/ClockwiseDisguise/The-TickTale) · [校内 GitLab](https://git.ustc.edu.cn/zym_2025/the-ticktale) · [角色素材](public/char-avatar/)
