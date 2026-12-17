# The TickTale

TypeScript / Node.js 钟楼联机应用：React 工作台通过 HTTP、Cookie 和 WebSocket 连接同一个服务端，由服务端管理账号、房间准备、权限和游戏规则。

需要 Node.js 22+ 与 pnpm 10.8.1。在仓库根目录执行：

```powershell
pnpm install
# 首次启动前创建账号；在终端的遮罩提示中输入密码
pnpm account:create --username keeper --email keeper@example.com --display-name "说书人"
pnpm dev
```

浏览器访问 <http://127.0.0.1:5173>，后端默认监听 `127.0.0.1:8787`。没有预置账号或默认密码，公开注册默认关闭。默认 PGlite 将账号与资料保存在仓库 `.data/ticktale`；房间和对局只存在于服务进程内存。为已有本地数据库补建账号时，先停止服务端，再运行账号命令。

从大厅「开始游戏」选择创建或加入普通房间。独自游玩时先创建房间，选择 AI 说书人，在准备阶段自行入座并用 AI 补齐其余席位。模型调用使用已配置的账号模型。含 AI 玩家席的局支持刷新重连，按当前规则跳过正式战绩。「拟想对决」可在同一设备切换身份演练。[单人玩法与验收](docs/guides/gameplay/ai-seats.md)

完整配置、存储选择、注册开关、验证码、房间密钥及协议升级说明见 [运行指南](docs/guides/operations/Runtime.md)。账号命令是管理员在服务器上执行的配置操作，创建的账号默认 `role=user`；授予后台管理权限执行 `pnpm account:role --username keeper --role admin`，网页端不能修改角色。停用账号执行 `pnpm account:disable --username keeper`，会同时清理其待处理好友申请。

管理员登录后可从头像菜单进入「后台管理」，管理账号状态与房间。创建名为 `admin` 的管理员账号时，在目标服务使用的存储环境中执行下面两条命令（将邮箱替换为自己的有效邮箱，密码通过遮罩提示输入；本地账号不会自动同步到部署服务器）：

```powershell
pnpm account:create --username admin --email YOUR_EMAIL --display-name "管理员"
pnpm account:role --username admin --role admin
```

个人主页的「我的对局」可分页查看本人参与的正式房间、单人模拟和历史档案，支持收藏、正式事件与公开聊天。好友与房间成员可按隐私设置查看汇总胜率。管理员在后台「对局记录」与「AI 调试」间联查，可查看并导出单次模型调用。

管理员可从「后台管理 → 邀请注册」生成限次数、限时间或永久邀请码，复制链接邀请新玩家自行注册，并查看或撤销邀请。此前单次链接记录自动迁入同一列表，保留期限、状态及参与者名称，原链接仍可使用。邀请不授予管理权限，注册仍需图形验证码；具体流程见 [邀请注册](docs/guides/operations/Runtime.md#邀请注册)。

```powershell
pnpm typecheck
pnpm test
pnpm build
```

部署采用 GitHub Actions 手动触发。发布流程先暂停新局，直接快照并重启，再核验新产物的协议和玩家资料指纹；进行中的内存对局会随重启结束。操作步骤见 [手动部署](docs/guides/operations/Runtime.md#手动部署)。

## 游客说书辅助

将 `/storyteller/` 发给线下局的说书人，或从登录、注册页点「免注册体验说书辅助」。只有说书人需要联网打开页面。游客可使用内置剧本、排座分角、代录行动、提名和投票。登录账号的个人剧本、好友、存档和战绩与游客局隔离。

同一浏览器通过临时 Cookie 恢复一局。结束体验、连续一小时未连接、服务重启或清除 Cookie 后无法恢复。共用设备请在离开前结束体验。游客进度不能转入账号，需长期保留的局请从登录后的「说书助手」开局。

## 项目文档

[文档总览](docs/README.md)按用途分为操作指南、需求与设计、实现参考、项目记录。开发时可直接查[工程与源码入口](docs/reference/platform/README.md)、[AI 请求与提示词](docs/reference/ai/README.md)或[交互需求](docs/design/ui/requirements/00-索引.md)。
