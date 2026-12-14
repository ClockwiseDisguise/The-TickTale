# 注册准入插件化验收

2026-12-11。对象为 M1–M3 的注册准入插件化改造：白名单装配、后台启停、邀请码 / 公开注册 / 中国科大学号验证三个插件，以及 subject 占用。验证使用本地 Node.js 26.3.0、仓库锁定依赖、内存与 PGlite 存储；USTC 插件用脱敏页面样本和 stub fetch，**没有发起真实外网请求**，也没有进行人工浏览器验收。

## 结论

准入契约、注册流程、后台启停和 USTC 插件的自动化用例全部通过；全仓 `pnpm typecheck` 通过。全仓 `pnpm test:fast` 仍受与本次改动无关的既有失败阻塞（规则知识内容、AI 房间、前端游戏/大厅用例），准入相关包与用例已单独跑通。

## 本次执行的检查

| 检查 | 范围 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | 全仓 11 个包 | 通过 |
| `pnpm --filter @ticktale/accounts test` | 账号包全部 17 个文件 | 218 通过 |
| 服务端准入相关 8 个文件 | USTC 单元、HTTP、env、account-container、PGlite、邀请码、auth | 145 通过，1 跳过 |
| `pnpm --filter @ticktale/persistence test` | 持久层全部 32 个文件（含迁移与两个新仓库） | 253 通过，1 跳过 |
| `pnpm --filter @ticktale/web exec vitest run test/admin/admission-plugins.test.tsx test/admin/admin-navigation.test.tsx test/account/registration-codes.test.tsx` | 后台准入页、导航、邀请码链接预填 | 18 通过 |

服务端准入相关文件：

```sh
pnpm --filter @ticktale/server exec vitest run \
  test/infrastructure/admission/ustc-qq-proof.test.ts \
  test/infrastructure/env.test.ts \
  test/infrastructure/account-container.test.ts \
  test/infrastructure/pglite.test.ts \
  test/accounts/admission-plugins.test.ts \
  test/accounts/ustc-qq-proof.test.ts \
  test/accounts/invitation-codes.test.ts \
  test/accounts/auth.test.ts
```

## 验收要点对照

| 验收项 | 证据 |
| --- | --- |
| 白名单为空注册 403，验证码不消耗；未知插件 400 | `admission.test.ts`、`auth.test.ts`（`rejects an unknown admission plugin before consuming the challenge`、`disables public registration before parsing or consuming a challenge`）、`invitation-codes.test.ts` |
| 邀请码成功、无效/过期/用完拒绝、失败归还次数、链接可用 | `invitation-codes.test.ts`、`admission.test.ts`、`registration-codes.test.tsx` |
| `open` 无凭据注册，装配与重新启用有告警 | `admission.test.ts`、`admission-plugins.test.ts`（`warns exactly once when the open plugin is enabled`） |
| 凭据字段不符 descriptor 返回 `invalid-request` | `admission.test.ts`、`ustc-qq-proof.test.ts`（HTTP） |
| 掩码学号、教工号返回 `admission-incomplete`；QQ/学号不一致返回 `admission-mismatch` | `ustc-qq-proof` 单元与 HTTP 用例 |
| 6 位证明码直接 `admission-invalid` 且不出站；`302 location: /` 为无效；其他跳转为不可用；上游 429、超时、网络失败、无 body | `test/infrastructure/admission/ustc-qq-proof.test.ts` |
| 同一学号第二次注册 409；并发只有一个成功；过期 `bound` 行可接管 | `ustc-qq-proof` 单元 / HTTP、`registration-subject-repository.test.ts` |
| 账号写入失败回收 subject；成功后 `expires_at` 为 `NULL`；绑定先于写入 | `admission.test.ts`（`binds the subject before insert...`、`releases the grant...`）、`registration-subject-repository.test.ts` |
| 证明码、QQ、学号不出现在日志；库中只有摘要 | `never logs the proof code, QQ or student id`、`claims the subject with the plugin id, version and HMAC digest`、golden digest 向量 |
| 缺摘要密钥仍装配但一律 503，不降级 | `account-container.test.ts`（`leaves no occupied subject without a key...`）、`ustc-qq-proof.test.ts`（`returns unavailable without a digest...`） |
| 只有管理员能启停；白名单外 400；重复设置幂等 | `admission-plugins.test.ts`、`admission-settings.test.ts` |
| 后台切换后注册与 `/api/config` 立即变化，无需重启 | `admission-plugins.test.ts`（`applies a toggle to registration and /api/config without a restart`） |
| 停用全部插件 → 403 且验证码不消耗；重新启用恢复 | `admission-plugins.test.ts`（`closes registration while every plugin is disabled...`）、`registration-codes.test.tsx` |
| PGlite 重启后启停状态保留 | `pglite.test.ts`（`keeps admission plugin toggles after reopening durable storage`） |
| 移出白名单再加回沿用禁用状态（fail-closed） | `admission-settings.test.ts`（`ignores state rows outside the whitelist and keeps them when a plugin comes back`） |
| 状态仓库读取失败按 500，不回退为全部启用 | `admission-plugins.test.ts`、`admission-settings.test.ts` |

## 已知局限

- **未调用真实 `qq.ustc.life`**。成功、掩码、教工号、302、429、超时等分支都由脱敏 HTML 夹具与 stub fetch 覆盖。站点改版风险仍按「表现为 `admission-unavailable`」处理。
- **未做人工浏览器验收**。注册页多插件选择、邀请链接预填、后台启停确认框由前端组件测试覆盖，未启动真实 Vite 与后端手动操作。
- **未验证多实例部署**。启停快照、准入限流与出站节流都是单进程语义，多实例需网关或共享层协调，已在运维文档写明。
- **未运行完整慢层**。迁移与 HTTP 路由相关文件已单独执行；未跑全仓 `pnpm test:slow`。
- **完整学号是否必然生成 10 位证明码无法在无科大账号的情况下实测**。按产品决策只接受 10 位码，不实现 6 位回退。

## 基线问题（与本次改动无关）

以下失败在只包含文档与一处测试类型修正的当前工作树上复现，均不涉及注册准入：

- `pnpm test:fast` 在 `@ticktale/llm` 的 `player-prompts.test.ts`、`quality-sampling.test.ts` 失败（规则知识内容断言）。
- 服务端 fast 层 13 项失败，集中在 AI 玩家、说书人会话与 Balloonist 房间用例。
- Web fast 层 43 项失败，集中在好友、游戏工作台、大厅、剧本与单人模式用例。

另修正了 `packages/characters/test/registration-information-regression.test.ts` 中把字符串直接放进 `RegistrationOption[]` 的既有类型错误（改为 `{ role: 'monk' }` 形态），否则该测试在运行期也会因「registration answer must be an object」失败。这是角色登记测试，与账号准入无关。
