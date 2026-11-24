# 普通入口切换、排空与恢复演练

2026-11-21。本地使用合成账号、内存房间、临时 PGlite 数据库和脚本模型。演练包含真实的网页构建、文件哈希、HTTP 与 WebSocket 拦截、原生数票和关库恢复。GitHub 发布任务、远端主机和实际模型没有参与本次运行。

## 迁移中间版本的历史演练

| 检查 | 结果 |
| --- | --- |
| 发布前房间门控 | 从仓库以外的工作目录完整执行 7 个文件，128 项通过。人数矩阵的 97 项包含 82 条自然终局轨迹。前端入口 11 项与磁盘配对测试另行通过。 |
| 两次 Vite 构建 | 同一份服务器与知识副本分别生成旧入口与普通房间入口。HTML 中的入口标志与两个版本印章相同，两份网页指纹不同。 |
| 复制后的普通房间 | 在临时目录复制应用、自家包、知识和预设。由另一个工作目录启动复制版的服务器工厂，执行实际首答、补卡、备用凭据以及两条终局，5 项通过。第三方依赖复用本机同一份已安装版本。 |
| 双向入口与恢复 | 大厅分流与旧书签/旧局恢复的 11 项前端用例通过。两次八席联调都得到 7 票，圣徒被处决和小恶魔被处决各自触发原生终局。[两局对照](../ai-players/ai-player-counterclaim-20261121.md) |
| 故障与排空 | 六项本机检查覆盖三类在玩局计数、停收及重新开放、候选健康专用启动、实际 HTTP 与实时连接拒绝、旧门面和手动模拟器独立恢复、坏版本启动释放容器。 |
| 数据恢复 | 向临时 PGlite 写一条可查询的结算历史，关闭数据库后备份。候选增加测试数据库表，随后从备份打开独立恢复目录。原战绩逐项相等，候选表不存在。 |
| 资源回退 | 替换磁盘预设后冷加载拒绝损坏包；冻结的席位仍能读旧配置，恢复文件后得到相同的清单哈希与席位配置。运行中另外验证跨版本席位绑定和延迟回执只计入原局。 |
| 错版检测 | 小型发布副本分别生成 A、B 两个版本。旧网页印章搭配新服务器、错误入口选择、运行时代码被改、迁移被改，验证均失败；恢复原配对文件后验证通过。 |

这份本地副本在工作树基点 `459061026ac92757ef3c99a0289c49ea2867a75d` 加未提交修改上构建。以下值标识当时的文件。后续提交或构建须重新取值。

| 项目 | SHA-256 |
| --- | --- |
| 服务端源文件、依赖锁与迁移 | `91ffe09de6277173f77594dfb1389744342baf69d8a06bb735ab3efd72d95afb` |
| 旧入口网页 | `ee8a0d68c91e09cdf25542b4aa0ea963ef5e8a5792491c0470ed9c7793af1836` |
| 普通房间入口网页 | `4eeae70c4bd61e589f639edcad57345ce08e45f40668ef6575322a6e091c18df` |
| 知识清单 | `8a65a24e727d221f758ae2a16dd9bd737328cc04fa6b4436dd413f2a268eefba` |
| 玩家预设清单 | `1f24845d86fac0452bc30c4018f4e7216bb154b4661c56380aee3474910d4d2b` |

## 本地复核

已安装锁定依赖后，在仓库根目录执行。真实发布在构建完成的临时副本上执行普通房间检查。

```sh
node --test scripts/ai-release.test.mjs
node apps/server/node_modules/vitest/vitest.mjs run apps/server/test/infrastructure/release-drain.test.ts apps/server/test/ai-player/player-presets.test.ts apps/server/test/ai-player/room-ai-runtime.test.ts apps/server/test/ai-player/room-ai-delivery.test.ts apps/server/test/ai-player/room-ai-matrix.test.ts apps/server/test/ai-player/room-ai-prompt-wiring.test.ts apps/server/test/ai-player/saint-counterclaim.test.ts
pnpm --filter @ticktale/web exec vitest run test/lobby/game-entry.test.tsx test/lobby/remote-account-entry.test.tsx test/single-player/mode-entry.test.tsx
```

## 当前版本的开发环境验收

提交 `a52c445` 的离线演练使用 Ubuntu、真实文件权限、互斥锁、rsync、tar 与构件哈希，服务管理和公开站点响应使用本地替身。验证健康旧实例直接替换、可监测实例排空、活动局超时、快照不被覆盖、单侧印记拒绝、候选失败恢复，以及最初停机且未建库的情况。网页入口 13/13，归档服务端七个文件 128/128。可在 Linux 仓库根运行 `bash scripts/ai-release-remote.test.sh` 复现。[脚本](../../../../scripts/ai-release-remote.test.sh)

## 演练版本的发布流程

以下步骤对应本报告的演练版本。部署当前分支时使用[手动部署说明](../../../guides/operations/Runtime.md#手动部署)和该分支的工作流。

1. 手动选择提交并启动唯一的 [deploy 工作流](../../../../.github/workflows/deploy.yml)。网页只有普通房间入口。流水线计算服务器、网页、资料与预设指纹，写入两份版本印记。
2. 已带印记的实例先验证正在运行的前后端配对，再停止接收新局，等待普通房间和模拟器结束。准备页和游戏状态保存在进程内。无印记实例若能报告活动对局，同样需要排空；仅能报告基本健康状态的旧开发实例可以直接快照替换。原服务须健康或已停机。
3. 进行中的事务独占发布权。代码和网页独立复制到 `/home/admin/backup/ticktale-previous-release/{server,web}`，已停写的本地数据库单独备份为 `data-deploy-<id>.tgz`。新进程在验证期间只开放健康读取。工作流核对公开网页与印记、健康返回的运行版本、磁盘哈希，再恢复入场。
4. 候选启动或配对检查失败时，恢复本次快照。先前运行中的服务恢复启动，原本停机的服务维持停机。可用 `bash /home/admin/.ticktale-deploy-<id>.sh rollback <id>` 重试恢复对应事务。外置数据库、多实例和实际远程部署需在其运行环境验证。根目录历史 ZIP 同步脚本不执行这套排空、配对与恢复检查；已带印记的主机应使用工作流发布。

本项目在开发期直接删除固定席位入口、旧协议和专用统计。当前版的文件及入口核查见[集成验收](../ai-players/ai-refactor-integration-20261121.md)。
