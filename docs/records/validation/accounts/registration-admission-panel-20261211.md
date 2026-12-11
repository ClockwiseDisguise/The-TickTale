# 注册准入面板内插件管理页验收

2026-12-11。对象为 M5：注册准入的插件管理页放进后台面板内部（`class="admin-body panel"`），后台移除「邀请注册」标签。验证在本地完成（仓库锁定依赖，单 worker 串行），**没有发起真实外网请求**，也没有做人工浏览器验收。

## 结论

前端 typecheck 通过；`test/admin` 与 `test/account/page-state-refresh.test.tsx` 共 15 个文件、131 项全部通过。协议与服务端本次没有改动：上一版为独立页面入口新增的 `/api/config` `admissionConfigured`（协议必填字段、服务端计算与相关用例）已整体回退到基线。

## 本次执行的检查

| 检查 | 范围 | 结果 |
| --- | --- | --- |
| `pnpm --filter @ticktale/web typecheck` | 前端 | 通过 |
| `pnpm exec vitest run test/admin test/account/page-state-refresh.test.tsx --maxWorkers=1` | 后台全部用例与页面状态用例 | 15 文件 / 131 项全部通过 |

未执行：全仓 `pnpm typecheck`、`pnpm build`、全仓 `pnpm test` / `pnpm test:fast` / `pnpm test:slow`，以及协议、服务端、账号包与持久层的测试（这些包的工作树与基线一致）。

## 验收要点对照

| 验收项 | 证据 | 是否本次执行 |
| --- | --- | --- |
| 插件行点「管理」后在同一个 `admin-body panel` 内打开插件管理组件 | `apps/web/test/admin/admission-plugins.test.tsx`（`opens a plugin management page inside the panel and returns to the plugin list`） | 已执行，通过 |
| 「返回注册准入」回到插件列表 | 同上 | 已执行，通过 |
| 没登记管理页的插件行不给「管理」入口 | 同上（`公开注册` 行无「管理」按钮） | 已执行，通过 |
| 后台导航不再有「邀请注册」标签 | `apps/web/test/admin/admin-navigation.test.tsx` | 已执行，通过 |
| 邀请码管理经「注册准入」标签页再点「管理」进入 | `apps/web/test/admin/admin-invitation-codes.test.tsx` | 已执行，通过 |
| 面板内入口下邀请码分页位置按账号恢复与隔离 | `apps/web/test/account/page-state-refresh.test.tsx` | 已执行，通过 |

## 已知局限

- **未做人工浏览器验收**。面板内切换、管理入口可见性与邀请码管理交互由组件测试覆盖。
- **面板内切换不写哈希**：刷新或切到其他后台标签后回到插件列表，这是按本次要求的有意取舍，未做深链。
- **旧 `#admin/invitations` 深链不兼容**是按仓库约定的有意取舍，未做兼容层，也未加回落用例。
