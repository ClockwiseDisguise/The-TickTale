# 验收报告与原始数据

按验证对象查报告。对照结论的适用范围取决于该次使用的版本、样本和模型。Markdown 说明测试条件与局限，JSON 保留逐题、逐次请求或按局汇总的结果。

| 日期（2026 年） | 验证对象与方法 | 报告与数据 |
| --- | --- | --- |
| 12 月 22 日 | 全仓回归、测试合并、首夜裁决长度、切日私聊与页面资源复测 | [回归与测试整理](release/quality-20261222.md) |
| 12 月 22 日 | 工坊图标重试、对局命令与快照、语音连通和回收、3D 降级、关键链路回归 | [提交前性能与可靠性验证](release/runtime-20261222.md) |
| 12 月 11 日 | 注册准入面板内的插件管理页：后台 `admin-body panel` 内的「管理」入口、后台移除「邀请注册」标签 | [验收记录](accounts/registration-admission-panel-20261211.md) |
| 12 月 11 日 | 注册准入插件化：白名单、后台启停、邀请码/公开注册/中国科大学号验证与 subject 占用 | [验收记录](accounts/registration-admission-20261211.md) |
| 12 月 4 日 | 基础剧本外角色可行性、官网相克核对、内核与角色测试、规则差异复现 | [扩展角色与相克规则评估](role-knowledge/role-expansion-and-jinx-assessment-20261204.md) |
| 11 月 21 日 | 普通房间 AI 重构，涵盖席位矩阵、权限、请求与退役入口 | [集成验收](ai-players/ai-refactor-integration-20261121.md) · [冻结基线](ai-players/ai-refactor-baseline-20261121.json) · [配对提示统计](ai-players/ai-refactor-paired-20261121.json) · [真实请求采样](ai-players/ai-refactor-deepseek-20261121.json) |
| 11 月 21 日 | 五人局，旧版和新版各跑一局真实模型 | [对局走向、开销与复跑方式](ai-players/ai-five-seat-deepseek-20261121.md) · [逐次请求](ai-players/ai-five-seat-deepseek-20261121.json) |
| 11 月 21 日 | 编排模型回答，检查真假圣徒的可见证据、发言与投票；另有合成发言供匿名评阅 | [两局对照](ai-players/ai-player-counterclaim-20261121.md) · [匿名评阅材料](ai-players/ai-player-blind-20261121.md) · [脚本样本](ai-players/ai-player-scripted-style-20261121.json) |
| 11 月 21 日 | 入口切换、排空与恢复演练 | [本地演练及其环境](release/ai-release-drill-20261121.md)；日常部署按[运行指南](../../guides/operations/Runtime.md#手动部署)操作 |
| 11 月 18–21 日 | Wiki 资料来源、AI 取材、角色短卡复核 | [来源与章节清单](role-knowledge/wiki-guides-20261118.json) · [接入报告](role-knowledge/AIWikiKnowledgeImplementationReview.md) · [接入验证数据](role-knowledge/ai-wiki-knowledge-20261119.json) · [逐卡复核](role-knowledge/ai-semantic-cards-20261121.json) |
| 11 月 17–18 日 | 旧单人局的模型调用、发言节奏与决策 | [首次整局](ai-players/solo-game-20261117.json) · [任务验收报告](ai-players/SoloGameAIImplementationReview.md) · [任务 1–3](ai-players/solo-ai-tasks-1-3-20261118.json) · [任务 4–5](ai-players/solo-ai-tasks-4-5-20261118.json) · [任务 6–7](ai-players/solo-ai-tasks-6-7-20261118.json) · [真实时钟冒烟](ai-players/solo-ai-real-clock-20261118.json) |
| 11 月 16 日 | DeepSeek Flash 主持裁决，两版提示词配对评测 | [初评报告](ai-storyteller/StorytellerDeepSeekFlashReview.md) · [首轮采样](ai-storyteller/deepseek-flash-20261116/run01.raw.json) · [复跑原始记录](ai-storyteller/deepseek-flash-20261116/run02.raw.json) · [评分](ai-storyteller/deepseek-flash-20261116/run02.review.json) · [汇总](ai-storyteller/deepseek-flash-20261116/run02.summary.json) |

界面验收包括[前端验证记录](ui/verification.md)、[角色交互验收](ui/role-interactions-validation.md)和[11 月 18 日的 Wiki 阅读页验收](ui/wiki.md)。归档 JSON 内记录的源码版本、产物路径和校验值对应采样当天，表中链接指向本目录保存的样本。
