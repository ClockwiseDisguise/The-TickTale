# 角色与能力解耦底座基线（`GrantedAbility` + `STORYTELLER_SEAT = 0`）

落地日期：2026-12-08。本篇记录 Phase 1–2 所依赖的通用能力宿主底座契约，供新角色开发直接复用。

---

## 1. 核心模型

文件：[granted-ability.ts](../../../../packages/core/src/plugin/granted-ability.ts)、[game-state.ts](../../../../packages/core/src/domain/game-state.ts)

- **`STORYTELLER_SEAT = 0`**：说书人虚拟能力载体。玩家座位始终从 `1` 开始，`seat = 0` 绝不进入 `state.players`，不影响存活人数、处决门槛、邻座计算或玩家目标选择。
- **`GameState.grantedAbilities?: GrantedAbility[]`**：一等公民、可序列化的附加能力实例列表，核心字段：
  - `id: AbilityInstanceId`：稳定唯一实例 ID；
  - `seat: number`：承载者座位（`>= 1` 为玩家座位，`0` 为说书人虚拟载体）；
  - `role: RoleId`：实际执行的角色插件 ID；
  - `mode: 'actual' | 'simulated'`：真能力或模拟能力；
  - `statePath: readonly string[]`：在承载者 `PluginState` 中的独立命名空间（默认 `['__granted', id]`），彻底隔离一次性次数与私有记忆；
  - `granter?: { seat, role, instanceId }`：授予来源，默认绑定调用方；
  - `impairmentMode: 'owner' | 'granter' | 'both' | 'none'`：按能力实例独立计算醉毒受损；
  - `persistAfterGranterDeath?: boolean`：授予者死亡后是否继续保留（用于 Plague Doctor）；
  - `persistAfterOwnerDeath?: boolean`：承载者死亡后是否继续保留；
  - `hiddenFromOwner?: boolean`：承载者是否不知晓持有该能力（用于 Cannibal 等，避免投影泄密）。

---

## 2. 插件侧使用方式

接口定义：[plugin-context.ts](../../../../packages/core/src/plugin/plugin-context.ts)、[ability.ts](../../../../packages/characters/src/ability/ability.ts)

### 2.1 授予与撤销

```ts
// 例 1：Boffin 为恶魔（seat = demonSeat）挂载额外善良能力，恶魔自身醉毒不影响该能力
const grant = await ctx.grantAbility!({
  seat: demonSeat,
  role: chosenRoleId,
  impairmentMode: 'granter',
});

// 例 2：Plague Doctor 死亡时，说书人（seat = 0）永久获得一个爪牙能力
await ctx.grantAbility!({
  seat: STORYTELLER_SEAT,
  role: chosenMinionId,
  impairmentMode: 'none',
  persistAfterGranterDeath: true,
});

// 例 3：Cannibal 切换能力时，先撤销旧能力再授予新能力
await ctx.revokeAbility!(previousGrantId, 'roleChange');
await ctx.grantAbility!({
  role: executedRoleId,
  hiddenFromOwner: true,
});
```

### 2.2 醉毒判断自动收口

`packages/characters/src/ability/ability.ts` 中的 `impaired(ctx)` 已改为优先读取宿主按实例计算的 `ctx.ability.impaired`。所有现有 96 个角色无需改造即可在以下模式下正确表现：

- `'owner'`（默认）：看承载者是否醉毒（Pixie、Hermit、Cannibal、Alchemist）；
- `'granter'`：只看授予者是否醉毒，忽略承载者自身醉毒（Boffin）；
- `'both'`：任一方醉毒即受损；
- `'none'`：不受醉毒影响（`seat = 0` 说书人载体）。

---

## 3. 执行器与生命周期保证

| 环节 | 行为保证 | 源码入口 |
| --- | --- | --- |
| **夜晚调度** | 初始铺表包含所有活跃 `grantedAbilities`；夜晚中途调用 `grantAbility` 自动补排未过时段（若首次获得纯首夜角色则在 `cursor + 0.5` 补跑）；`revokeAbility` 立即摘除未跑条目 | [night-scheduler.ts](../../../../packages/core/src/night/night-scheduler.ts)、[night-pipeline.ts](../../../../packages/core/src/night/night-pipeline.ts) |
| **`seat = 0` 行为** | `ctx.choose` 自动路由为 `kind: 'storyteller'` 决策；`ctx.inform` 写入 `truth` 审计日志（不触发正整数座位校验）；`ctx.kill` 默认 `sourceSeat: null`；不写入 `state.nightAwakened` | [context.ts](../../../../packages/core/src/engine/context.ts) |
| **白天与胜负** | `DayBus.emit`、`settleVotes`、`onPrivateVisit`、`onMadness`、`winClaim`、`winCondition` 统一派发到活跃附加能力 | [day-bus.ts](../../../../packages/core/src/day/day-bus.ts)、[game-loop.ts](../../../../packages/core/src/engine/game-loop.ts)、[win-condition.ts](../../../../packages/core/src/rules/win-condition.ts) |
| **死亡与清理** | 死亡管道全阶段（限制、保护、条件保护、代死、死亡触发、预览）覆盖附加能力；授予者死亡（未设 `persistAfterGranterDeath`）或换角时自动触发附加能力的 `onAbilityLost` 并卸载 | [death-triggers.ts](../../../../packages/core/src/death/stages/death-triggers.ts)、[context.ts](../../../../packages/core/src/engine/context.ts) |
| **登记与互认** | `onIdentityRegistration`、`onStatusRegistration`、`abilityProviders`、`effectImmunity`、`onStatusChanged`、`recognition.project` 均覆盖附加能力 | [identity-registration.ts](../../../../packages/core/src/registration/identity-registration.ts)、[system-runtime.ts](../../../../packages/core/src/system/system-runtime.ts) |

---

## 4. 验收基线

- 专项测试：[granted-abilities.test.ts](../../../../packages/core/test/granted-abilities.test.ts)（4 项端到端场景全部通过）。
- 全量验证：`@ticktale/core` 59 个文件 / 604 项测试全部通过；`@ticktale/core` 与 `@ticktale/characters` TypeScript 检查 0 错误。
