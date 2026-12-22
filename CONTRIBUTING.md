# 协作指南

## 提交信息格式

从新增提交开始，提交标题统一采用 `<英文简写>. <中文说明>`：英文简写后使用英文句点和一个空格，后面的说明及正文使用中文，清楚说明修改内容及原因。合并提交和压缩合并提交同样适用，提交前请检查自动生成的信息。

常用简写包括 `feat`（功能）、`fix`（修复）、`refactor`（重构）、`docs`（文档）、`test`（测试）、`perf`（性能）、`build`（构建）、`ci`（持续集成）、`chore`（维护）和 `merge`（合并）。例如：

```text
feat. 新增好友邀请入口
fix. 恢复投票失败后的辩论阶段
refactor. 整理服务端源码和测试目录
docs. 整理目录结构并修正引用
test. 补充角色交互的重连验证
merge. 合并角色交互分支
```

需要正文时，用中文补充改动原因、关键取舍及验证结果。文件路径、分支名、命令、代码标识符和技术专有名词保留原文；`Co-authored-by`、`Signed-off-by` 等标准署名字段保留标准格式。

这项约定从新增提交开始执行，已有提交记录保持原样。

## 测试运行与维护

日常先运行改动关联的文件，例如 `pnpm --filter @ticktale/web exec vitest related src/shared/network.ts --run`，或 `pnpm --filter @ticktale/room test test/game-session.test.ts`。动态加载、内容资产与跨包协议变更需要选择对应包或主流程，不能只依赖关联分析。

| 入口 | 范围 |
|---|---|
| `pnpm test:fast` | 规则、契约、内存适配器和局部 UI；不含下列慢层。 |
| `pnpm test:slow` | 全部 content、PGlite/迁移/可选 Redis、服务端 HTTP/WS/CLI 与完整游戏采样、Web 跨页面及完整单人流程。 |
| `pnpm test:web` / `pnpm test:server` / `pnpm --filter @ticktale/<包> test` | 单包全部测试，保留原入口与隔离配置。 |
| `pnpm test` | 工作区全部测试；覆盖 `test:fast` 与 `test:slow`，不包含独立脚本和 room-lab。 |
| `pnpm test:scripts` | 发布配对、五座采样工具、对局摘要与 Live2D 校验器的离线 Node 测试。 |
| `pnpm test:lab` / `pnpm test:browser` | 独立 room-lab runtime / 无头浏览器；后者需要 Chrome/Edge 或 `LAB_BROWSER_EXECUTABLE`。 |
| `pnpm test:assets` / `pnpm test:resources` | 在无头浏览器里检查工坊与百科图标加载、页面切换和渲染资源释放。 |
| `pnpm test:voice` | 使用浏览器模拟麦克风，验证语音隔离、断线恢复和音频播放，需要本机支持 mediasoup。 |
| `pnpm test:performance` | 运行剧本分析、多房间长局和内存测试。比较耗时时先结束其他高负载任务。 |
| `pnpm test:deploy` | Linux/WSL 的离线部署恢复测试，需要 Bash、Node、rsync、flock 与 tar。 |

Web、server、persistence 的快慢文件分组定义在各自 `vitest.layers.config.ts`。其他规则包全部归快层，content 全部归慢层。分组不移动文件，保持 `isolate: true`。服务端最多并行运行 3 个测试文件，排查时序或资源问题时可用 `pnpm --filter @ticktale/server exec vitest run --fileParallelism=false` 加测试路径串行复现。真实 Redis 仍仅在显式提供 `TICKTALE_TEST_REDIS_URL` 时执行。全仓治理或广泛跨模块变更收尾时运行 `pnpm test` 和相关独立套件，并分别报告未完成或跳过的环境依赖。

1. 测可观察行为与失败边界；不锁定普通文案、class、DOM 层级或静态枚举副本。权限、隐私、兼容性、竞态与结算规则属于必要保护。
2. 同主题的少量用例优先放入已有文件；合并前核对 mock、计时器、registry 和清理钩子的作用域。
3. 每例自行准备可变状态，只共享不可变种子或摘要。复用数据库要逐例清理；不依赖前一个 `it` 造数，不共享可写资源目录。
4. 可等待事件时不固定 sleep；时间边界用可控时钟。必要的真实网络、磁盘、重启与计时回归放在有明确入口的慢层。
5. 删除重复测试前核对触发条件、调用链、断言和替代覆盖位置；无法证明等价就保留。每批验证受影响范围，全部完成后再做一次必要的全量验证。
