# 项目演进与重大决策备忘录

[返回现行文档导航](../README.md) · [2026 年 12 月 22 日评审快照](../submission/README.md)

这份备忘录追溯 2026 年 10 月 24 日至 12 月 26 日影响今天实现的选择。查旧局时，先确定当时的版本，再核对引擎的结算、说书人的告知决定和当事人的实际收件。同一晚占卜师选对了目标，也可能因中毒收到不同的答案。沿这三条记录查，才能分清规则缺陷、投递故障和玩家自己的判断。

## 时间线

### 10 月 24–30 日　让夜间行动跟着局面变化

固定夜序表遇到换角、死亡或复活就会失准。角色插件声明首夜和常规夜的行动顺序，引擎维护当晚队列，在取出行动时复核资格。换角撤销旧能力尚未执行的动作，新能力能否补排取决于游标。死亡按意图进入统一结算，保护、连锁和复活有各自的时机。醉毒时仍可要求玩家选择，实际效果另行处理。

阶段机限制合法迁移，主循环串起处决、昼夜钩子和胜负检查。首夜尚未完成时拦住普通命令，避免半局状态被继续修改。代价是能力作者必须交代效果归属和失效条件，尤其要验证无人死亡时保护能否按期结束。

现行说明见[引擎架构](../design/engine/Architecture.md)与[技能和夜序](../reference/rules/CharacterSkills.md)。从插件契约到首夜门禁见 [93ccf407](https://github.com/ClockwiseDisguise/The-TickTale/commit/93ccf407ea5f5e4c092d2f1bc5478d5f41dae387)、[8427ba39](https://github.com/ClockwiseDisguise/The-TickTale/commit/8427ba396ac6755ba2f627f4df628e7877c3a853)、[aaac77ee](https://github.com/ClockwiseDisguise/The-TickTale/commit/aaac77ee37414369a7295e96d4d6c1320adf2bcb)、[51f5bafc](https://github.com/ClockwiseDisguise/The-TickTale/commit/51f5bafcb50b3d62103fbe3b4e221b6d248b314d)。

### 10 月底至 11 月初　把一桌人的命令排成确定顺序

两人同时抢座，或说书人开局时有人改动剧本，都会让本地界面与实际房间分叉。服务端按房间串行处理写入，房间状态机约束准备、开局和终局，单局由 `GameSession` 承接引擎与待答问题。账号识别跨局用户，座位号定位本局操作。客户端通过共享协议读取所属视角，重连从服务器校正。

某席有待答问题时，回答和放弃走独立入口，避免排在等待它的命令后面。会话内的恢复还受进程寿命限制，持久化了账号也无法据此恢复内存对局。

现行说明见[工程架构](../reference/platform/GameArchitecture.md)和[通信与主持适配](../reference/platform/CommunicationAndStorytellerDevelopment.md)。协议从当时的 v2 演进至 WebSocket v19。早期网络契约及房间生命周期见 [8cda7a1d](https://github.com/ClockwiseDisguise/The-TickTale/commit/8cda7a1d8bc0fb16b97b435f2ab0527e03a4ee40)、[cec7a566](https://github.com/ClockwiseDisguise/The-TickTale/commit/cec7a566b0f9140019accb51e732962e48ab1340)、[52c0205f](https://github.com/ClockwiseDisguise/The-TickTale/commit/52c0205f07de3ef1ac393992fe5feaf4cc099262)。

### 11 月 3–13 日　管家投票、可信插件与统一日志

管家能否跟票取决于主人有没有举过手。只查最终票型会抹掉举手后又放下的过程。公开投票改为在主人首次举手时解锁管家本轮的投票资格，指针经过后仍按计票规则封票。类似的时序问题也出现在间谍查看魔典时。查看有明确的授权窗口，刷新时要能找回尚未完成的操作，结束后又要收回查看权。

第一方插件按机制真相处理能力，宿主把选择、裁决、效果和送达记入统一的 Journal。生成视图时逐项检查接收者的权限，角色交互无需再维护独立的私有日志。新增事件也因此要同时考虑回看、重连和未获授权者能看到什么。

现行说明见[可信插件契约](../reference/platform/TrustedPluginArchitecture.md)、[日志与可见性](../reference/platform/Logging.md)。交互合入过程见 [cee06d3c](https://github.com/ClockwiseDisguise/The-TickTale/commit/cee06d3c216b4b43d239b7fd70481f86dc129425)、[47601f1b](https://github.com/ClockwiseDisguise/The-TickTale/commit/47601f1b1dbf7ec0173493fe9042ad1f71f9763e)、[fb966694](https://github.com/ClockwiseDisguise/The-TickTale/commit/fb96669415e1e2839313e5c71cfc880ddcf519a9)、[06f3cbe5](https://github.com/ClockwiseDisguise/The-TickTale/commit/06f3cbe56d7d07f003bbcb06bae9eeb29ba19aa0)。

### 11 月 6–10 日　把房间、战绩和账号分开保存

换设备后找不到未结束房间，解散房间又可能丢掉历史结果。大厅改从服务端找回当前房间，终局另写战绩。多个账号通过各自的引用访问同一场对局，收藏、保留窗口和可见性按账号处理。注册逐步加入管理员邀请码。这样解散房间不影响已保存的战绩，但战绩写入失败也不能让玩家重复执行终局命令。

现行说明见[对局档案](../reference/platform/archives.md)和[注册准入契约](../reference/platform/RegistrationAdmission.md)。当时的限制与保留方式见 [27fa2ad7](https://github.com/ClockwiseDisguise/The-TickTale/commit/27fa2ad79f0a8180ef65f3d78d85426f2c44508b)、[f7eb9ea4](https://github.com/ClockwiseDisguise/The-TickTale/commit/f7eb9ea484930f244b92a77391bb37e29b6ba43e)、[3dec9c64](https://github.com/ClockwiseDisguise/The-TickTale/commit/3dec9c64d273de2e50e71096f4630cfcdb4d7fc2)、[d5a9a80c](https://github.com/ClockwiseDisguise/The-TickTale/commit/d5a9a80cc4c80faa3891e063009d5d826c832834)。

### 11 月 16–21 日　真人与 AI 共用主持和送达流程

房主换人、自动主持暂停、同夜前一项行动刚改变状态时，沿用建房身份或上一张公开快照都可能判错题。房主与说书人分职，真人与 AI 接受同一套裁决约束。AI 取当前工作状态的只读主持视图，明确的固定题本地处理，自由裁量再请求模型。答案通过网关后，按对象和时机放行信息。

固定题也需完成送达。模型失败时保留原题并暂停，恢复前要核对裁决身份。玩家端不能提前读到主持工作状态，重试也不能重复发布已告知的信息。

现行说明见 [AI 说书人](../design/ai/storyteller.md)和[主持适配](../reference/platform/CommunicationAndStorytellerDevelopment.md)。身份统一、送达改造见 [f89594da](https://github.com/ClockwiseDisguise/The-TickTale/commit/f89594da6249a036b9149677cf468934b1e280ab)、[0c9d24ed](https://github.com/ClockwiseDisguise/The-TickTale/commit/0c9d24ed7c10f2d7a9d73bafecd27d5ed3b9f439)。

### 11 月 19–24 日　AI 玩家回到普通房间

早期单人局能走完流程，但真人追问常被淹没，角色伪装跨轮漂移，重发全部历史又会放大成本。11 月 20 日起，普通房间逐步接管 AI 成员、座位和应用调度。每席只取授权事实、实际收件及自身状态，行动沿用真人可用的候选与提交入口。共享资料包供给角色知识，房间按实际请求归集用量。

旧专用页面与固定座位服务退役。模型生成一句话之后，真人可能已经插话或进入提名，因此宿主要等回执才能把这句话算进已发表的历史。单人模拟继续承担人工切换视角的演练。

现行说明见[普通房间 AI](../design/ai/player-refactor-architecture.md)、[席位状态](../design/ai/player-state.md)和[单人模拟](../guides/gameplay/simulator.md)。对照[当时的问题清单](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/issues/Problem-11-19.md)及 [6b2f5062](https://github.com/ClockwiseDisguise/The-TickTale/commit/6b2f5062317b1110143ebe40143308f33778ae69)、[93f976d5](https://github.com/ClockwiseDisguise/The-TickTale/commit/93f976d556b6041254923a3881229ac7978db1c3)、[9fa207eb](https://github.com/ClockwiseDisguise/The-TickTale/commit/9fa207eb7519f654f6c0a7649bcf93bf9d08978b)、[5e6a7238](https://github.com/ClockwiseDisguise/The-TickTale/commit/5e6a723850d54cdbd6c38384401b27368cb19a27)、[ae4d7460](https://github.com/ClockwiseDisguise/The-TickTale/commit/ae4d74609c9eb6fa4ea858992ef5c1e731807425)。

### 11 月 26 日　三套基础剧本补齐能力

僵怖可能看起来已死，哲学家能使用别人的能力，疯狂又需要说书人判断。只凭角色名和一个生死标志，无法同时解释这些行为。引擎补充真实与公开生死、能力来源、复活和选择观察，角色插件负责各自的持续效果与特殊胜负。黯月初升、梦殒春宵各接入 25 个角色，与暗流涌动的 22 个合计 72 个。疯狂等开放判断仍需裁决，网页自由提问与 AI 可选问题也有不同范围。

现行说明见[剧本契约](../reference/rules/scripts.md)和[角色开发指南](../guides/development/character-development.md)。两套剧本的完成提交为 [8fdeb436](https://github.com/ClockwiseDisguise/The-TickTale/commit/8fdeb436e3414e715496e61b1686466b4c732ac3)、[897f5e89](https://github.com/ClockwiseDisguise/The-TickTale/commit/897f5e89bc8991a2053a6d4cb5c9f54b9fc7ae8b)。

### 11 月 26–27 日　通用界面回退，保留手机操作改进

通用视觉精修和窄屏改造一起落地，改全站配色和动效也改变了原有桌面体验。次日恢复共享组件原有外观，保留手机单屏工作台、底部导航、聊天草稿和切换后的焦点恢复，再修小窗口顶栏与断点。独立完成的胜因摘要和日志权限修复一并保留。以后调整公共样式，需要跨断点核对操作状态能否延续。

现行说明见[工作台](../design/ui/workbench.md)、[前端参考](../reference/ui/frontend.md)。比较 [b6a0f635](https://github.com/ClockwiseDisguise/The-TickTale/commit/b6a0f6351629c4f651c45b0368b831bf3cc2c230)、[043c74a0](https://github.com/ClockwiseDisguise/The-TickTale/commit/043c74a0f545ec24ba2568aec13469825e33b1d0)、[0787349b](https://github.com/ClockwiseDisguise/The-TickTale/commit/0787349b42dbd946de0ff2aa9e827073316b939d) 可区分原方案和最终保留项。

### 12 月 2–3 日　分开测量提示复用和发言等待

反复发送共同规则浪费输入，私聊占满并发槽又会让公聊冷场。实验把输出规则和行动通则前移，回放同一局的 155 条请求，按字符加权的最长公共前缀比例从 55.6% 升至 61.1%。七组模型配对的缓存预热条件不同，无法据此推算整局缓存收益。

调度另给公聊留出机会，区分消息过期时间和实际推理时限，跨日回执按原日期结算。虚拟时钟可证明边界行为，真人感受到的等待仍需实局测量。

现行口径见[评测指南](../reference/ai/evaluation.md)与[发言调度](../design/ai/player-refactor-architecture.md)。原始记录见[前缀配对](experiments/two-fixed-front-validation.md)、[实验数据](experiments/two-fixed-front-validation.json)和[节奏实验](experiments/speech-pacing-261203.md)。

### 12 月 4–6 日　让分享的剧本可以独立编辑

共享剧本只有一份内容时，直接编辑会改变其他持有者手里的版本。剧本库按账号保存引用，编辑多人持有的剧本时为修改者复制一份，房间保存选定的剧本快照。工坊给出各人数下的配比和依赖提示，开局仍要核验实际配置。自定义剧本最多选 100 个角色，快照目录能容纳 200 个角色，两个上限服务于不同环节。

现行说明见[剧本库](../reference/rules/scripts.md)与[开局校验](../reference/rules/SetupRules.md)。从数据层到房间接入见 [a6250d01](https://github.com/ClockwiseDisguise/The-TickTale/commit/a6250d0185b7130c790aa9c2132b3a1ae6c90c0d)、[dd26ce9f](https://github.com/ClockwiseDisguise/The-TickTale/commit/dd26ce9feff1cf0f31df1ddd03614ef8b673e55b)、[9dd1094a](https://github.com/ClockwiseDisguise/The-TickTale/commit/9dd1094ae6ea2c0bcc1f7de6e44176ac940f7a54)。

### 12 月 6–9 日　分离角色本体、能力来源与相克

一名玩家可以获授其他能力，几名玩家也可能参与同一次决定。仅按当前角色名分派，会把选择者、能力来源和收信人混为一谈。角色保有自身策略，跨角色条款按来源独立注册，核心提供通用事件和结算接口。工作台分别处理群体选择、特殊投票和个人回看。

例如魔术师可以出现在互认候选中，向模型投递这份名单不能顺带标出真正的队友。早期缺少对手角色的条款先登记来源并限制开局，等双方接入后再核验触发。

现行说明见[相克与能力交互](../reference/rules/interactions.md)、[行动卡](../design/ui/action-cards.md)。分批实现见 [9402b2db](https://github.com/ClockwiseDisguise/The-TickTale/commit/9402b2db423731c8acf284038e57dfa95febdcaf)、[42c628b0](https://github.com/ClockwiseDisguise/The-TickTale/commit/42c628b0dbeb967c2b18f9d9cf84a93d7d6cc0d8)、[3a7b8d66](https://github.com/ClockwiseDisguise/The-TickTale/commit/3a7b8d66f729189fd989d52b9ba3497ec137d58a)、[2039926b](https://github.com/ClockwiseDisguise/The-TickTale/commit/2039926be4cba8108a7ad00f44f9f6ad9e3ad397)，另见[互认与魔典证据](archive/experimental-roles-jinx-20261204/12-widow-poppy-magician-backend-20261207.md)。

### 12 月 9 日　百科改用轻量资料

最初的 72 角色全文快照、模型短卡和阅读页各有维护成本。百科改从同一索引读取角色，按需加载带 `source`、`flavor`、`sections` 的轻量文件。现有清单覆盖 182 个角色、3 篇文章，游玩、伪装、对抗建议分别覆盖 132、89、43 个角色。空章节仍应按缺失处理。

旧版说明中的 702 个章节属于早期结构。[历史授权来源及 72 个角色修订号](https://github.com/ClockwiseDisguise/The-TickTale/blob/9fa3e7e013fcc5af08cc4b418ef89b5f5461d029/packages/content/knowledge/provenance.json)保留了当时的依据，不能据此推定后续内容的授权范围。[语义复核原件](validation/role-knowledge/ai-semantic-cards-20261121.json)中 `humanSignoff` 仍为 `pending`。

现行说明见[百科实现](../reference/ui/wiki.md)与[模型资料来源](../reference/ai/AIPromptTextSources.md)。结构切换见 [9be57bf9](https://github.com/ClockwiseDisguise/The-TickTale/commit/9be57bf9bedbea1d22802c5bd30ec145bb5f950c)，早期接入范围见[Wiki 验证记录](validation/role-knowledge/AIWikiKnowledgeImplementationReview.md)。

### 12 月 10–11 日　为注册准入划清配置边界

公开注册、邀请码和完整学号验证并存后，页面可选项和服务端接受的凭据容易不一致。启动时按白名单装配插件，管理员只能在已装配集合内启停。页面读取生效集合，服务端按插件验证凭据。修改白名单需要重启，内存存储的开关不会跨重启保留，多实例还要注意各自的状态快照。

现行说明见[准入操作](../guides/operations/RegistrationAdmission.md)与[插件契约](../reference/platform/RegistrationAdmission.md)。实施记录见 [915917c2](https://github.com/ClockwiseDisguise/The-TickTale/commit/915917c27cca59c698b18a04a43dcaf9d9fba4e7)、[af7f4e90](https://github.com/ClockwiseDisguise/The-TickTale/commit/af7f4e901caf2b24fee07c19eff1575209e964a6)、[02c03011](https://github.com/ClockwiseDisguise/The-TickTale/commit/02c03011e21416d271a44134496367e992bfbf44)。

### 12 月 14–18 日　把双端验收延伸到线下说书

后端结算正确，玩家仍可能找不到按钮，或在回看中看见别人的秘密。交互验收沿实际房间核对触发、选择、裁决、分视角收信和日志。原 122 条相克中，74 条修复后复测，48 条原本达标。随后三条辅助规则也接入自动处理，必要的说书人选择仍保留。

线下围桌只有一台设备。工作台复用行动卡，把主持代录、对玩家展示、确认和遮屏分开，账号支持多局存档。模拟模式允许切换观察身份，线下传递设备时则要限制展示范围。自动化房间复验只能证明记录中的路径。

现行说明见[双端标准](../design/ui/role-interaction-standard.md)、[交互矩阵](../reference/ui/role-matrix.md)、[线下指南](../guides/gameplay/live-storytelling.md)。对照[逐条房间记录](archive/jinx-interactions-20261214-192049/real-room-20261218.md)与 [9cca3eb2](https://github.com/ClockwiseDisguise/The-TickTale/commit/9cca3eb2395f2280b09693defa88a5aa22edac81)、[1fc9e09c](https://github.com/ClockwiseDisguise/The-TickTale/commit/1fc9e09ce3c179f957e891ffe7e2bdb4776237f4)、[3587df1f](https://github.com/ClockwiseDisguise/The-TickTale/commit/3587df1f288202c327fe6110317d31c287f3f3a5)、[b2a12d54](https://github.com/ClockwiseDisguise/The-TickTale/commit/b2a12d54a19c9060125d7abb1f05b73f27238c6b)。

### 12 月 20–21 日　游客与语音进入普通房间

临时组局需要降低入房门槛，同时保护私聊。房间密钥改为可选，房主可选择普通或免密邀请。游戏主服务校验参与身份，独立媒体服务转发公共语音和已入座真人间的一对一通话。能看房间消息不自动取得通话权限。游客依赖原浏览器，联机和线下说书的无活动恢复期限分别为 24 小时和 1 小时。

现行操作见[联机指南](../guides/user-guide.md)和[语音部署](../guides/operations/PublicVoice.md)。入房与两种通话见 [b9ea55fb](https://github.com/ClockwiseDisguise/The-TickTale/commit/b9ea55fb26b0b55d30db340c384641afb5c1c78e)、[459766ea](https://github.com/ClockwiseDisguise/The-TickTale/commit/459766ea26c66965d5da8c51cade71004abbc01a)、[15cf8bfc](https://github.com/ClockwiseDisguise/The-TickTale/commit/15cf8bfc137a02a1878133b7a583a838b7ed662b)。

### 12 月 21 日　华灯两季按依赖接入

相克关系经常跨批次，先出现的一方无法独自验证完整条款。按双方都具备条件的批次落地，三组依次新增 19、19、9 名角色和 12、14、48 对相克。两季合计 47 名角色，75 对来源中接入 74 对。J17 戏子与无神论者还缺无神论者及独立的「处决说书人」胜因，不能从普通胜负倒推。

全表达到 182 个角色和 196 条相克。AI 策略与行动文件仍分别有 47、27 份为空。现行口径见[相克规则](../reference/rules/interactions.md)与[内容清单说明](../../packages/content/README.md)。按[华灯编号](archive/huadeng-roles-20261220/interactions.md)查 [a6ba77a1](https://github.com/ClockwiseDisguise/The-TickTale/commit/a6ba77a136e4cd4a4a38f234fe5175de8e741a90)、[63282716](https://github.com/ClockwiseDisguise/The-TickTale/commit/632827160c6d8378107f1c59ad915c08056f17be)、[ec038626](https://github.com/ClockwiseDisguise/The-TickTale/commit/ec038626de3ba90c8e13cafb127dbd54f98dcc8b)。

### 12 月 22 日　冻结评审与复测基线

性能整理期间的失败容易与重构引入的回归混淆。先在旧实现复现，再区分业务缺陷、旧断言、非法开局数据和测试清理问题。房间 26 项、Web 2 项失败均已解决，随后全仓首轮发现的 111 项也经过排查。最终回归为 **7,401 项通过、0 项失败、2 项跳过**。两项涉及真实 Redis 会话及 PostgreSQL 配合 Redis 的注册准入。

评审冻结当时的四份原稿、PDF 和插图。回环语音和模拟视口的测量仅适合在同环境复测。现行分层见[协作指南](../../CONTRIBUTING.md)，当日条件与结论见[运行报告](validation/release/runtime-20261222.md)和[最终回归](validation/release/quality-20261222.md)。

### 12 月 24–25 日　归档、游客恢复与个人战绩分开

同一场游客局散落在临时统计与对局记录中，很难从房间追到终局。游客和账号对局统一写正式档案，管理员按房间、对局和参与者复核。含游客的对局仅供管理员复盘，结束后按 90 天清理。能查档不代表能恢复进度，游客局、模拟局及含 AI 玩家席的对局均排除在个人战绩之外。

现行说明见[档案与保留规则](../reference/platform/archives.md)。归档合并和后台调整见 [4923cfca](https://github.com/ClockwiseDisguise/The-TickTale/commit/4923cfca76262da0b2bcfbfdbd3d82aeb16b73eb)、[0429dcb7](https://github.com/ClockwiseDisguise/The-TickTale/commit/0429dcb74c9b605ee4e855a9114cc4012a85e9ab)。

### 12 月 26 日　按任务压缩输入，按回执解释 AI 行为

长局重复输入聊天会挤掉重要线索，预取的回答也可能在发布前失效。`ticktale-ai-player` 用授权牌桌和分级公开账本组织事实。当日庭审保留逐轮信息，昨日提名压缩为摘要，更早保留死亡、复活、处决和公开声明。按任务裁剪上下文，公聊与私聊分别调度，为指控和辩护预留时间。

同日后续追踪将模型结果、宿主接纳和实际发布分开。即使操作已写入，最终票型还要查计票结算。诊断时应关联同一请求，不能用调用次数代替发言条数。

现行说明见[玩家协议](../design/ai/prompt.md)与[运行审计](../design/ai/player-refactor-architecture.md)。协议和调度见 [79bc0ad5](https://github.com/ClockwiseDisguise/The-TickTale/commit/79bc0ad5b2922b8848cfa04a178219e3e0d454c2)、[432cc12c](https://github.com/ClockwiseDisguise/The-TickTale/commit/432cc12c95fd918d3064142a5b664440ac3a7d4b)、[368210b9](https://github.com/ClockwiseDisguise/The-TickTale/commit/368210b99ec511b095e6ddcde5e9c0fac2b6da66)，固定基点之后的三态追踪见 [c022eb14](https://github.com/ClockwiseDisguise/The-TickTale/commit/c022eb147658ab0b4d72785c84d1e03509b8cd1e)。

## 七条回退与复核教训

| 容易沿用的旧判断 | 采用的设计与边界 | 现行说明 | 历史依据 |
| --- | --- | --- | --- |
| 1. 用主人最终票倒推管家资格 | 公开投票记录本轮首次举手，主人放下不撤销管家已获资格。街头风琴手的盲投允许先举手，结算时再核对主人是否实际投票，不能通过按钮泄露主人票向。 | [相克规则](../reference/rules/interactions.md) | [11 月 3 日旧方案](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/development/2026-11-03.md)、[cee06d3c](https://github.com/ClockwiseDisguise/The-TickTale/commit/cee06d3c216b4b43d239b7fd70481f86dc129425) |
| 2. 插件可读的真相都能展示 | 可信插件负责机制判断，玩家视图独立授权。间谍查看魔典要检查查看期、结束和重连，不能把全量快照交给界面隐藏。 | [插件边界](../reference/platform/TrustedPluginArchitecture.md) | [cbdb177e](https://github.com/ClockwiseDisguise/The-TickTale/commit/cbdb177e74de0dfcf6118bafcc159c0a3fd8fa4b)、[47601f1b](https://github.com/ClockwiseDisguise/The-TickTale/commit/47601f1b1dbf7ec0173493fe9042ad1f71f9763e) |
| 3. 沿用独立单人 AI 流程 | 普通房间统一席位、权限和请求归属。旧固定人数样本只供回看，新增行为需验证真人混坐和断线。 | [玩家架构](../design/ai/player-refactor-architecture.md) | [fd903471](https://github.com/ClockwiseDisguise/The-TickTale/commit/fd9034712e631c96e31eae98d990c72b211609b0)、[5e6a7238](https://github.com/ClockwiseDisguise/The-TickTale/commit/5e6a723850d54cdbd6c38384401b27368cb19a27) |
| 4. 按精修首稿恢复全套视觉 | 以回退后的通用组件为准，分别复查手机导航和跨断点草稿。整体还原旧文件可能连带撤销后续功能。 | [前端参考](../reference/ui/frontend.md) | [回退范围](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/frontend-ui-optimize-261125/rollback-plan.md) |
| 5. 把多阶段认知、提示框架和自动优化器视作现成功能 | 部分设计未落地。以实际消息、状态和回执为准，实验候选仍须独立评测，不能推定自动上线。 | [协议](../design/ai/prompt.md)、[评测](../reference/ai/evaluation.md) | [认知与提示草案](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/design/ai/old)、[优化器方案](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/ai-player-reasoning-261127/benchmark-and-optimizer.md) |
| 6. 按注册数宣称实测覆盖 | 分列注册、实际触发与验收分支。`automatic` 说明处理策略，未穷举的组合和必要裁量仍须注明。 | [交互矩阵](../reference/ui/role-matrix.md) | [早期仅登记条款](archive/experimental-roles-jinx-20261204/06-a-jinx-coverage-20261206.md)、[房间复验](archive/jinx-interactions-20261214-192049/real-room-20261218.md) |
| 7. 单摘一次失败数或通过数 | 保留原版本、环境、复现与修复后结果。旧版 28 项已解决，跳过的外部依赖仍不能记作通过。 | [测试分层](../../CONTRIBUTING.md) | [首轮](validation/release/runtime-20261222.md)、[复测](validation/release/quality-20261222.md) |

## 保留证据导航（含本页共 19 份）

| 序号 | 证据 | 可复核内容 |
| ---: | --- | --- |
| 1 | [本备忘录](README.md) | 时间线、取舍与历史入口 |
| 2 | [发言节奏实验](experiments/speech-pacing-261203.md) | 并发槽、跨日回执、虚拟时钟 |
| 3 | [前缀配对报告](experiments/two-fixed-front-validation.md) | 离线回放和模型对照条件 |
| 4 | [前缀配对数据 JSON](experiments/two-fixed-front-validation.json) | 各任务输入和配对指标 |
| 5 | [评审质量基线](validation/release/quality-20261222.md) | 失败归因、复测与跳过项 |
| 6 | [评审运行基线](validation/release/runtime-20261222.md) | 环境、耗时、资源与可靠性 |
| 7 | [Wiki 接入复核](validation/role-knowledge/AIWikiKnowledgeImplementationReview.md) | 资料选择和机制检查范围 |
| 8 | [语义复核 JSON](validation/role-knowledge/ai-semantic-cards-20261121.json) | 固定修订、复核方法和签核状态 |
| 9 | [Wiki 接入 JSON](validation/role-knowledge/ai-wiki-knowledge-20261119.json) | 原文迁移与伪装建议对照 |
| 10 | [建议章节 JSON](validation/role-knowledge/wiki-guides-20261118.json) | 早期 72 角色的章节分类 |
| 11 | [实验角色 A 组](archive/experimental-roles-jinx-20261204/06-a-jinx-coverage-20261206.md) | 14 角色涉及的相克来源 |
| 12 | [哥布林、国王、唱诗男孩](archive/experimental-roles-jinx-20261204/07-goblin-king-choirboy-backend-20261206.md) | 声明、触发与收信 |
| 13 | [戏法师（Alsaahir）、公主、鹰身女妖](archive/experimental-roles-jinx-20261204/09-alsaahir-princess-harpy-backend-20261206.md) | 公开猜测、死亡限制、疯狂裁决 |
| 14 | [寡妇、罂粟种植者、魔术师](archive/experimental-roles-jinx-20261204/12-widow-poppy-magician-backend-20261207.md) | 魔典与互认候选 |
| 15 | [华灯 B01–B05](archive/huadeng-roles-20261220/implementation-b01-b05.md) | 19 名角色、12 对相克 |
| 16 | [华灯 B06–B10](archive/huadeng-roles-20261220/implementation-b06-b10.md) | 19 名角色、14 对相克 |
| 17 | [华灯 B11–B13](archive/huadeng-roles-20261220/implementation-b11-b13.md) | 9 名角色、48 对相克及未覆盖场景 |
| 18 | [华灯 J01–J75](archive/huadeng-roles-20261220/interactions.md) | 固定来源、映射与 J17 前置条件 |
| 19 | [原 122 条相克房间实测](archive/jinx-interactions-20261214-192049/real-room-20261218.md) | 逐条触发、分视角回看与复验 |

## 从固定提交追溯旧稿

过程稿的追溯基点为 `368210b99ec511b095e6ddcde5e9c0fac2b6da66`。这个提交保留当时的目录结构。上文直接链接的实现提交和更早的授权记录各自保留原版本。

- GitHub 上按日期查[逐日开发记录](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/development)、[历史阶段计划](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/plans)，按专题查[全部原始归档](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive)和[角色文案核查](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/ai-copy-audit-20261209.md)。
- 对照旧模型样本时分别查[旧 AI 玩家评测及数据](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/validation/ai-players)和[旧 AI 说书人评测及原始数据](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/validation/ai-storyteller)。

在含该提交的本地仓库根目录列出历史文件，或直接读取某一版原文，无需切换工作区。

```powershell
git ls-tree -r --name-only 368210b99ec511b095e6ddcde5e9c0fac2b6da66 -- docs/records/
git show "368210b99ec511b095e6ddcde5e9c0fac2b6da66:docs/records/development/2026-11-03.md"
git show "368210b99ec511b095e6ddcde5e9c0fac2b6da66:docs/records/plans/2026-11-13-role-interactions.md"
```
