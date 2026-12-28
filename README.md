# The TickTale

[在线体验](https://ticktale.online/) · [注册账号](https://ticktale.online/#register) · [线下说书助手](https://ticktale.online/storyteller/) · [开局指南](docs/guides/user-guide.md) · [更新日志](CHANGELOG.md) · [文档导航](docs/README.md)

The TickTale 是一款支持真人与 AI 同桌的《血染钟楼》应用。朋友在远方，可以开房连麦。大家围坐一桌，说书人用一台设备就能主持。想试试一条复杂的规则，可以在单人模拟里分别看看说书人、行动者和其他玩家收到了什么。

<a href="docs/submission/assets/manual-workbench.png"><img src="docs/submission/assets/manual-workbench.png" width="49%" alt="占卜师在工作台选择两名玩家，已选中 4 号"></a>
<a href="docs/submission/assets/manual-vote.png"><img src="docs/submission/assets/manual-vote.png" width="49%" alt="白天表决，2 号已举手，等待计票指针经过"></a>

图中是同一局的夜间查验和白天投票。两张截图来自 2026 年 12 月 22 日的评审版。

## 选一种玩法

| 想做什么 | 第一步 |
| --- | --- |
| 和朋友在线开局 | 在登录页选「游客联机」，填昵称建房，分享邀请链接或六位房号。设了房间密钥时，普通邀请还需输入密钥。[联机与邀请](docs/guides/user-guide.md) |
| 一个人也能坐上玩家席 | 登录后在「AI 配置」确认模型或体验额度。创建五人「暗流涌动」房间，在「房间成员」里选「交给 AI 说书人」，自己先入座，再用 AI 填满空位。[AI 席位与开局](docs/guides/user-guide.md) |
| 现场带一桌 | 打开[线下说书助手](https://ticktale.online/storyteller/)，排座、分角、代录行动。传递设备前先遮屏。需要多份存档时先登录。[线下说书指南](docs/guides/gameplay/live-storytelling.md) |
| 练习一项能力或复现裁决 | 在[单人模拟](docs/guides/gameplay/simulator.md)里切换视角，逐步推进昼夜，核对各席位的选择和收信。 |

游客进度依赖原浏览器。联机和线下说书均在连续 24 小时无活动后失去恢复资格。线下说书可保留进度退出，使用持久存储时服务重启后也能继续。游客局、模拟局和有 AI 玩家参与的对局不计入个人战绩。详见[存档与战绩](docs/reference/platform/archives.md)。

## 在本地快速启动

在仓库根目录用 Node.js 22.12 或更高版本和 pnpm 10.8.1。首次运行时按终端提示为本地账号设置密码。

```sh
pnpm install --frozen-lockfile
pnpm account:create --username keeper --email keeper@example.com --display-name "说书人"
pnpm dev
```

打开 <http://127.0.0.1:5173>，用刚创建的账号登录。主服务默认监听 `127.0.0.1:8787`。已有本地账号时，后续只需运行 `pnpm dev`。

默认使用 PGlite，数据目录为 `.data/ticktale`。执行账号命令前先停掉占用同一目录的服务。本地注册默认关闭。真人基础对局无需模型密钥，模型预设、PostgreSQL 和 Redis 配置见[运行手册](docs/guides/operations/Runtime.md)。另见[注册准入](docs/guides/operations/RegistrationAdmission.md)与[公共语音及一对一语音私聊](docs/guides/operations/PublicVoice.md)。

## 从一次查验看工程结构

占卜师选了谁、说书人告知了什么、目标的真实身份是什么，三条记录各有读者。服务端按查看者权限生成视图。即使占卜师由 AI 扮演，它也只能拿到本席已获知的答案。要追查差异，可以从[工作台](docs/design/ui/workbench.md)沿[房间命令](docs/reference/platform/CommunicationAndStorytellerDevelopment.md)查到[引擎结算](docs/design/engine/Architecture.md)和[日志可见性](docs/reference/platform/Logging.md)。

TypeScript 与 pnpm 工作区包含 **3 个应用、9 个共享包**。

| 应用 | 职责 |
| --- | --- |
| [web](apps/web/) | React 与 Vite 前端，提供大厅、剧本工坊、百科和多视角工作台 |
| [server](apps/server/) | Node.js 主服务，处理账号、房间、对局、模型调用和归档 |
| [voice-sfu](apps/voice-sfu/) | 通过 mediasoup 转发 WebRTC 音频 |

| 共享包 | 职责 |
| --- | --- |
| [core](packages/core/) · [characters](packages/characters/) · [content](packages/content/README.md) | 阶段与结算、角色能力、公开资料与 AI 卡片 |
| [room](packages/room/) · [protocol](packages/protocol/) · [communication](packages/communication/) | 房间及对局会话、网络契约、通信适配 |
| [accounts](packages/accounts/) · [persistence](packages/persistence/) · [llm](packages/llm/README.md) | 账号与社交、数据存储、模型客户端与两类 AI |

[注册表](packages/characters/src/registry.ts)收录 **185 个角色**，其中基础剧本 72 个、实验角色 64 个、华灯初上 25 个、山雨欲来 23 个、本地角色 1 个。[相克台账](docs/reference/rules/interactions.md)有 196 条规则。核对某个角色已实测的分支，请查[交互矩阵](docs/reference/ui/role-matrix.md)。

## 文档与贡献

从[现行文档导航](docs/README.md)按任务查找说明。读代码可从[工程架构](docs/reference/platform/GameArchitecture.md)、[角色开发流程](docs/guides/development/character-development.md)、[AI 玩家运行架构](docs/design/ai/player-refactor-architecture.md)或 [AI 说书人](docs/design/ai/storyteller.md)开始。提交格式、脚本用途与分层验证见[协作指南](CONTRIBUTING.md)。

## 2026 年 12 月 22 日评审冻结快照

[评审资料入口](docs/submission/README.md)保留当时的图文流程、测试条件和 PDF。后续设计变更记入[项目演进与重大决策备忘录](docs/records/README.md)。

| 评审原稿 | 阅读重点 | 导出件 |
| --- | --- | --- |
| [需求分析说明书](docs/submission/01-需求分析说明书.md) | 使用场景与验收条件 | [需求 PDF](docs/submission/pdf/01-需求分析说明书.pdf) |
| [系统设计文档](docs/submission/02-系统设计文档.md) | 从一次占卜追踪信息流 | [设计 PDF](docs/submission/pdf/02-系统设计文档.pdf) |
| [用户手册与部署指南](docs/submission/03-用户手册与部署指南.md) | 第五章串起选人、裁决、提名与计票 | [手册 PDF](docs/submission/pdf/03-用户手册与部署指南.pdf) |
| [测试与性能验证报告](docs/submission/04-测试与性能验证报告.md) | 回归、性能样本与局限 | [验证 PDF](docs/submission/pdf/04-测试与性能验证报告.pdf) |
