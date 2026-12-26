# 当前玩家协议离线评测

评测运行一个使用正式房间操作的五席脚本局，从真实的内容加载器、座位协调器和模型客户端取得 `system` / `user` 原始消息、`TurnOutput`、请求身份和模拟用量。日程、座位及任务类型用来选取评审样本。评审备注单独出现在产物里。当前语料见 [设计样本](cases.json) 和[留出样本](holdout.json)。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/player-quality/sample.ts --out player-quality.json
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/player-quality/sample.ts --holdout --out player-quality-holdout.json
node apps/server/node_modules/tsx/dist/cli.mjs scripts/validate-five-seat.mjs --output artifacts/five-seat
```

三条命令都只运行本地脚本响应。质量样本要求输出文件尚不存在。五席轨迹包含每次请求的完整消息、输出、耗时和模拟用量，以及实际回执、死亡票与终局。过去的模型样本索引与历史归档见[AI 评测方法与历史索引](../../../../docs/reference/ai/evaluation.md)。

## 在线采样

明确授权调用真实模型时，可用五席工具的 `--live --output <新目录>`。凭据由进程环境提供，包含 `TICKTALE_QUALITY_MODEL`、完整请求地址 `TICKTALE_QUALITY_BASE_URL` 和 `TICKTALE_QUALITY_API_KEY`。工具先独占创建目标目录中的 `current-live.json`。如文件已存在，该次运行在发请求前退出。

在线采样驱动实际五席房间，按实际经过时间观察一个 AI 席的首夜选择、第一天开场发言和提名。合法沉默、跳过或选择候选目标均可采样。该流程在第一天提名采样后结束，并保留已捕获的失败尝试。完整终局和死亡票由上面的离线脚本局验证。
