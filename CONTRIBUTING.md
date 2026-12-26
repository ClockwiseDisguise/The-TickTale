# 协作指南

## 提交信息格式

新增提交的标题统一采用 `<英文简写>. <中文说明>`。英文简写后使用英文句点和一个空格，后面的说明及正文使用中文，清楚说明修改内容及原因。合并提交和压缩合并提交同样适用，提交前请检查自动生成的信息。

常用简写包括 `feat`（功能）、`fix`（修复）、`refactor`（重构）、`docs`（文档）、`test`（测试）、`perf`（性能）、`build`（构建）、`ci`（持续集成）、`chore`（维护）和 `merge`（合并）。

```text
feat. 新增好友邀请入口
fix. 恢复投票失败后的辩论阶段
refactor. 整理服务端源码和测试目录
docs. 整理目录结构并修正引用
test. 补充角色交互的重连验证
merge. 合并角色交互分支
```

需要正文时，用中文补充改动原因、关键取舍及验证结果。文件路径、分支名、命令、代码标识符和技术专有名词保留原文。`Co-authored-by`、`Signed-off-by` 等标准署名字段保留标准格式。已有提交记录保持原样。

## 测试运行与维护

按影响范围选验证入口。日常先运行改动关联的文件，例如 `pnpm --filter @ticktale/web exec vitest related src/shared/network.ts --run` 或 `pnpm --filter @ticktale/room test test/game-session.test.ts`。动态加载、内容资产与跨包协议变更还要选择对应包或主流程。局部文案和样式改动通常核对差异和实际展示即可。

| 入口 | 范围与前提 |
| --- | --- |
| `pnpm test:fast` | 规则、契约、内存适配器和局部 UI，排除慢层。 |
| `pnpm test:slow` | 全部 content，PGlite、迁移与可选 Redis，服务端 HTTP、WebSocket、CLI 和完整游戏采样，Web 跨页面与完整单人流程。 |
| `pnpm test:web`、`pnpm test:server`、`pnpm --filter @ticktale/<包> test` | 单包全部测试，保留各包隔离配置。 |
| `pnpm test` | 工作区全部测试，覆盖快慢两层。独立脚本、room-lab 和 speech-lab 另行运行。 |
| `pnpm test:scripts` | 发布配对、五座采样工具、对局摘要与 Live2D 校验器的离线 Node 测试。 |
| `pnpm test:lab`、`pnpm test:browser` | [房间联调](room-lab/README.md)的后端编排与无头浏览器。后者需安装联调目录的浏览器依赖，使用 Chrome、Edge 或 `LAB_BROWSER_EXECUTABLE`。 |
| `pnpm test:assets`、`pnpm test:resources` | 无头浏览器检查工坊与百科图标加载、页面切换和渲染资源释放。 |
| `pnpm test:voice` | 浏览器模拟麦克风，验证语音隔离、断线恢复和音频播放。本机需能运行 mediasoup worker。 |
| `pnpm test:performance` | 剧本分析、多房间长局和内存测量。比较耗时时先结束其他高负载任务。 |
| `pnpm test:speech-lab` | 用 Node 24 运行[发言实验室](speech-lab/README.md)顶层的 `*.test.mjs` 和 `*.test.ts`。真实模型对局、CLI 联调和子目录中的历史诊断另计。 |
| `pnpm test:deploy` | Linux 或 WSL 下的离线部署恢复测试，需要 Bash、Node、rsync、flock 与 tar。 |

Web、server、persistence 的快慢文件分组由各自的 `vitest.layers.config.ts` 定义。其他规则包归快层，content 归慢层。分组不移动文件，保持 `isolate: true`。服务端最多并行运行 3 个测试文件，排查时序或资源问题时可用 `pnpm --filter @ticktale/server exec vitest run --fileParallelism=false` 加测试路径串行复现。

真实 Redis 仅在显式提供 `TICKTALE_TEST_REDIS_URL` 时执行。涉及 PostgreSQL 与 Redis 的组合用例还需 `TICKTALE_TEST_DATABASE_URL`，请使用独立测试实例。全仓治理或广泛跨模块变更收尾时运行 `pnpm test` 和相关独立套件，分别报告未完成或跳过的环境依赖。

1. 测可观察行为与失败边界。重点保护权限、隐私、兼容性、竞态与结算规则，避免锁定普通文案、class、DOM 层级或静态枚举副本。
2. 同主题的少量用例优先放入已有文件。合并前核对 mock、计时器、registry 和清理钩子的作用域。
3. 每例自行准备可变状态，只共享不可变种子或摘要。复用数据库要逐例清理，不依赖前一个 `it` 造数，不共享可写资源目录。
4. 可等待事件时不固定 sleep，时间边界用可控时钟。必要的真实网络、磁盘、重启与计时回归放在有明确入口的慢层。
5. 删除重复测试前核对触发条件、调用链、断言和替代覆盖位置，无法证明等价就保留。每批验证受影响范围，全部完成后再做一次必要的全量验证。

## 活跃脚本索引

以下入口从仓库根目录定位。工作区命令以 [package.json](package.json) 为准，运行所需的环境见[运行手册](docs/guides/operations/Runtime.md)。表中列出用途，按任务选用。

| 场景 | 入口和用途 |
| --- | --- |
| 开发与账号 | [dev.mjs](scripts/dev.mjs) 对应 `pnpm dev` 和 `pnpm dev:voice`。分开启动用 `pnpm dev:server`、`pnpm dev:web`。账号维护用 `pnpm account:create`、`pnpm account:role`、`pnpm account:disable`，先停用占用同一 PGlite 目录的服务。 |
| 规则与内容 | `pnpm test:cli` 打开交互式手玩入口。`pnpm content:check` 校验 Wiki 并装配服务端玩家资料。需要刷新清单或预览提示时查[内容包](packages/content/README.md)。 |
| 类型与构建 | `pnpm typecheck` 运行各包类型检查。`pnpm build` 先验证 Wiki，再构建 Web。 |
| 本地实验 | `node room-lab/run.mjs` 在独立数据库切换多位真实客户端。`pnpm lab:speech` 启动发言实验室，默认禁止外部请求。先核对样本权限和费用，再按实验室说明启用真实调用。 |
| AI 采样与分析 | [五席采样](scripts/validate-five-seat.mjs)、[整局验证](scripts/validate-full-game.mjs)、[整局摘要](scripts/summarize-full-game.mjs)、[前缀与缓存分析](scripts/analyze-prompt-cache.mts)。`--live` 会使用外部模型，按[评测指南](docs/reference/ai/evaluation.md)区分离线与真实数据。 |
| 发布与回退 | [发布配对](scripts/ai-release.mjs)生成或核对指纹，[产物冒烟检查](scripts/ai-release-smoke.mjs)在部署前运行，[远端脚本](scripts/ai-release-remote.sh)负责切换、核验与恢复。离线演练使用 `pnpm test:deploy`。 |
| 图标、字体与模型 | [补齐角色图标](scripts/assets/fetch-missing-role-icons.py)、[PNG 转 WebP](scripts/assets/convert-png-to-webp.py)、[展示字体子集](scripts/assets/subset-display-font.py)、[Lucide 图标](scripts/lucide-icon.mjs)、[Live2D 资源准备](scripts/live2d/prepare-mascot.py)。转换 PNG 前核对当前目录。用 `pnpm check:live2d` 运行[模型校验](scripts/live2d/validate-models.mjs)。 |
| 评审工具 | [PDF 导出](scripts/submission-pdf.mjs)使用[打印样式](scripts/submission-print.css)，[本地组包](scripts/package-submission.py)按白名单收集文件并改写链接。仅复核历史交付时使用，导出避免覆盖冻结件，含演示凭据的提交包只在本地保管。 |

## 文档与非源码长期治理约定

### 单一真相源

同一规则只在一个位置维护。其他页面说明读者何时需要它，并链接正文。命令以包脚本为准，字段与行为用当前源码、协议及直接相关测试校准。

| 内容类型 | 唯一维护位置 |
| --- | --- |
| 项目介绍、体验入口与快速启动 | 根 [README.md](README.md) |
| 产品能力和使用场景 | 根 [PRODUCT.md](PRODUCT.md) |
| 视觉规范 | 根 [DESIGN.md](DESIGN.md) |
| 全仓现行文档导航 | [docs/README.md](docs/README.md)，按任务分流，包内 README 保留本包接入说明 |
| 架构与设计取舍 | `docs/design/` |
| 用户操作、开发步骤与运维 | `docs/guides/` |
| 实现契约、规则表与源码索引 | `docs/reference/` |
| 影响后续维护的重大决策 | [docs/records/README.md](docs/records/README.md) |
| 不可替代的实验与验证证据 | `docs/records/experiments/`、`docs/records/validation/` |
| 正式评审 | [docs/submission/README.md](docs/submission/README.md) 所在的 2026 年 12 月 22 日冻结快照 |
| 进行中的计划、规格 | 本地 `docs/superpowers/`，不提交 |
| 逐日工作进展 | Git 提交历史或本地记录 |

### 新增功能三步法

1. 更新对应的现行专题。新增入口时同步[文档导航](docs/README.md)，在最终目录中核对入链、相对路径、大小写和打包依赖。
2. 发生重大取舍或回退时，在[备忘录](docs/records/README.md)追加日期、问题、采用的设计、代价与适用边界，并链接现行说明和证据。
3. 只有无法从源码和测试复原的正式证据才单独保存。记录版本、输入、环境、测量方法、结果、跳过项和复测关系。先脱敏，再从备忘录链接原始材料。

### 禁止新增旧式日期过程目录

不再提交 `docs/records/archive/主题-日期/`、`docs/records/development/日期.md`、`docs/records/plans/日期-任务.md`，也不新增 `design2.md`、`plan3.md`、`progress.md`、`implementation-batch-N.md` 等平行稿。已有九份相克证据因源码说明直接引用而保留原路径。历史问题和过程稿经备忘录中的固定 Git 提交追溯。

### 非源码文件的边界

- 版本化的清单、公开资产和可复用脚本跟随对应模块维护。修改前核对来源、运行时引用、测试与发布摘要。共享包 `src/`、说书人提示和知识目录均参与指纹计算，其中的 Markdown 也可能影响发布配对。
- 即时日志、模型原始请求、密钥、浏览器截图、数据库、缓存与中间产物留在本地。按工具约定使用 `.data/`、`room-lab/.runtime/`、`tmp/` 或 `artifacts/`。个人学习资料、汇报底稿和附件另存，提交前逐项核对暂存文件。
- 评审目录的原稿、PDF 和配图一同冻结。日常功能变更更新现行专题，历史数据保留当时口径。下线脚本或移动资产前先查调用点和组包白名单，避免留下仍被引用的旧路径。
