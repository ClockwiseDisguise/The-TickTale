# 邪恶互认系统能力（2026-12-07）

按已确认的官方规则实施。7 人及以上首夜，爪牙获得恶魔和其他爪牙座位，恶魔获得爪牙座位与三个不在场善良角色作为伪装。5～6 人默认跳过这三步。消息中的座位不携带玩家的具体角色。

## 实施计划

- [x] 注册表增加通用 systemAbilities 扩展，系统计划独立排入夜间调度，具有独立来源和行动记录。
- [x] 引擎提供受限 SystemContext，包括只读真相、说书人决策和显式接收座位的私密批量通知。系统行动不依赖玩家能力存活、醉毒或换角，不计入侍女能力唤醒。
- [x] 将官方互认与伪装规则迁至 characters 的 system 目录，删除各恶魔重复排期。普通互认与恶魔伪装为独立步骤。
- [x] 房间使用通知附带的 batch/recipientSeats 投递，停止从展示名单推导权限。保留旧消息的读取兼容。
- [x] 先补任意名称恶魔、两爪牙、5/6/7 人、独立调度、显示名单与接收对象不同的回归测试。再迁移实现并运行 core/room/characters/protocol/server/web 相关检查。
- [x] 更新实现与验收记录，保留并行改动。

后续罂粟种植者与魔术师通过系统计划/投影策略扩展本流程。多恶魔候选消息和重复互认的角色触发随对应角色落地，届时补齐完整协议。系统扩展端口本身不根据具体角色名称分支。

官方依据：[Glossary 的 Minion info / Demon info](https://wiki.bloodontheclocktower.com/Glossary)、[Teensyville](https://wiki.bloodontheclocktower.com/Teensyville)。

## 运行结构与实现结果

- 通用契约位于 packages/core/src/system/system-ability.ts，运行时位于同目录 system-runtime.ts。CharacterRegistry.systemAbilities 提供系统计划，game-loop 在夜间角色计划前登记，按相同的行动值队列执行。系统记录标记 system:true，决策附带 systemId。
- 官方规则位于 packages/characters/src/system/evil-information.ts，由角色注册表装配。删除 demons/first-night.ts 与十个恶魔插件中的重复互认排程。小恶魔也移除只服务于互认的 firstNightOrder:14，文档行动表改为系统步骤。
- SystemContext 提供只读玩家表、剧本角色、说书人决策与 inform(recipientSeats,message)。系统步骤使用自己的行动 ID 和因果组，不获得玩家选择、击杀或状态修改接口。actorSeat 仅用于队列显示。
- 显式 InformationDelivery 同时携带 batchId 和 recipientSeats，整批共享延迟。房间不再读取消息里的恶魔/爪牙展示名单判断接收权限。一般角色通知仍按实际接收座位投递。
- 各恶魔的伪装选择独立排期。多个恶魔的合成运行时测试保留每名恶魔自己的伪装步骤，爪牙互认只排一次。当前消息仍是单个恶魔座位字段，多恶魔候选的完整表达留待相应角色开放。
- 5～6 人真恶魔与疯子均跳过默认互认/伪装，疯子的模拟夜间行动和对真恶魔的私密告知继续按角色插件运行。人数计算排除旅行者。
- 自动主持根据已注册系统 ID 识别系统来源，选伪装时按结构化候选作答。日志与行动卡识别系统来源，展示互认或伪装结果，不把系统标识拼成角色名称。网络协议沿用本地魔典改造后的 v15，旧日志缺省 system 标记仍可读取。

## 验收结果

core 全量 596 项通过，protocol 全量 180 项通过。新互认与队列专项 17 项、延迟投递文件 11 项、魔典授权 37 项通过。自动主持和 AI 私密信息专项 26 项通过，真实 HTTP/WebSocket 的授权重连与完整小局昼夜流程 2 项通过。系统日志文案回归 2 项通过。core、characters、room、protocol、web、server 六包类型检查通过，git diff --check 通过。

characters 全量 1230 项通过、24 项失败，room 全量 421 项通过、22 项失败。按测试全名与此前保存的主干失败报告逐项对照，两包都没有新增或消失的失败项。前端日志摘要文件 25 项通过、9 项失败，失败测试名称也全部属于已保存的主干基线。保留这些既有失败。对照报告保存在忽略目录 artifacts/system-baseline-comparison.json。

本阶段修改位于已有 main 工作区，其他 chat 已提交的 fe4e1528 座位备注功能保留。后续随[寡妇等三角色及相关解耦](12-widow-poppy-magician-backend-20261207.md)统一交付，最终验证与协议版本见该报告。
