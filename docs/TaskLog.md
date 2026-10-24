# The TickTale · 任务记录

> 配套文档:[`Architecture.md`](./Architecture.md)(游戏核心架构)、[`ProjectStructure.md`](./ProjectStructure.md)(工程目录结构)、[`CharacterSkills.md`](./CharacterSkills.md)(角色能力与行动顺序)

这是已完成任务的流水记录，新的条目追加在文末。每条记录包含交付物、关键决策与验证结果。

---

## 2026-10-24 · 夜晚动态行动调度能力

**状态**:已完成（typecheck 通过，9 测试通过）

新增"角色转变后按新槽位补行动"的宿主规则，以及主动插入 / 禁止行动的插件接口:

**契约层（packages/core）**

- `src/night/night-schedule.ts`（新）:`ScheduledAction` 行动表条目——`kind`(`'role'` 角色自带 / `'inserted'` 插入）、`order` 槽位、`owner` 玩家、`role` 归属角色、`run` 钩子调用。宿主每晚据此重算行动表，条目按 `order` 升序执行，同槽位按插入顺序。
- `src/night/night-control.ts`（新）:`NightControl` 接口，挂载于 `PluginContext.night` 并从 `index.ts` 导出:
  - `insert(action, { order })`:今晚在指定槽位追加行动。行动以发起插件自己的上下文运行（禁止借其他玩家上下文，防止 `ctx.self` 泄漏真实角色）;槽位已过的 `order` 宿主拒绝（抛错）;只作用于当前夜晚。
  - `suppress(target)`:目标自身角色的行动今晚不再执行（含角色转变补行动;显式 insert 的行动不受影响）。绑定玩家而非角色，中途换角不解除;目标已行动过则为无害空操作。角色文本中的"如果…"条件由宿主按真相裁决，失败时静默失效（与 `kill` 的"带副作用的失败"同一模式）。

**宿主规范（docs/Architecture.md §4 新增"夜晚中途的角色转变与动态调度"）**

- 如果发生角色转变（舞蛇人换角、巡山人变身等），转变后的新角色行动值在后面（首夜查 `firstNightOrder`，其余夜查 `order`）：宿主自动补插新角色行动，该玩家当晚再次行动，上下文按新角色构建（含新角色插件状态）。
- 新槽位已经过去:当晚不补，下夜起按新角色行动。
- 已被 `suppress` 的玩家即使转变角色也不补插。
- 第 11 节遗留问题 #3 的槽位部分标记为已拍板（插件实例替换/叠加与 `usesRemaining` 归属仍待定）;总览表与 `runNight` 草图注释同步。

**目录规划（docs/ProjectStructure.md）**:`night/` 树补上 `night-schedule.ts`、`night-control.ts`，ctx 方法清单加 `night`。

**注意**:本次交付的是契约类型 + 宿主规范;调度器运行时实现（重算行动表、补插、suppress 生效）按规划落在将来的 `night/night-scheduler.ts` / `night-pipeline.ts`，文档语义即其验收标准。舞蛇人/巡山人等换角能力还需设计"变更角色"宿主 API（涉及状态迁移）才能真正触发补行动规则。

---

## 遗留事项（来自代码审查，尚未处理）

- `choose.players` 支持数量范围（min/max），覆盖"最多 N 名"模式。
- `RandomSource.pick` 空数组行为、`int` 参数关系、`protect` 缺省时长写入契约。
- 宿主调用钩子时防御性 `await`（同步函数能通过运行时校验）;`PassiveModifier.deathImmunity` 允许同步返回的注释说明。
- `RoleId` 品牌化;引入 ESLint（`no-explicit-any` 对 `RegisteredCharacterPlugin` 局部豁免）。
- `testing` 包补充 `RandomSource` / `QueryContext` / `StorytellerDecider` 测试替身。
- 校验器测试补非数组输入、角色根级 `unexpected-field` 用例。
- 删除 `death-intent.ts` 注释掉的 `'ability'` 死代码。
