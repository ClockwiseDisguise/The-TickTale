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

「开始游戏」先选择单人对局或多人联机。单人对局中，真人固定操控自己的角色，其余玩家和说书人由 AI 驱动，需先在账号设置中保存可用模型。单人局默认五人，可在准备期调整人数和时间，刷新后可以继续，首版不计入多人战绩。「拟想对决」提供多身份模拟演练。架构边界、接口和验收见 [单人对局](docs/SoloGame.md)。

完整配置、存储选择、注册开关、验证码、房间密钥及协议升级说明见 [运行指南](docs/Runtime.md)。账号命令是管理员在服务器上执行的配置操作，创建的账号默认 `role=user`；授予后台管理权限执行 `pnpm account:role --username keeper --role admin`，网页端不能修改角色。停用账号执行 `pnpm account:disable --username keeper`，会同时清理其待处理好友申请。

管理员登录后可从头像菜单进入「后台管理」，管理账号状态与房间。创建名为 `admin` 的管理员账号时，在目标服务使用的存储环境中执行下面两条命令（将邮箱替换为自己的有效邮箱，密码通过遮罩提示输入；本地账号不会自动同步到部署服务器）：

```powershell
pnpm account:create --username admin --email YOUR_EMAIL --display-name "管理员"
pnpm account:role --username admin --role admin
```

个人主页提供历史对局、收藏和胜率统计；好友与房间成员主页可查看其公开范围内的战绩。

管理员可从「后台管理 → 邀请注册」生成限次数、限时间或永久邀请码，复制链接邀请新玩家自行注册，并查看或撤销邀请。此前单次链接记录自动迁入同一列表，保留期限、状态及参与者名称，原链接仍可使用。邀请不授予管理权限，注册仍需图形验证码；具体流程见 [邀请注册](docs/Runtime.md#邀请注册)。

```powershell
pnpm typecheck
pnpm test
pnpm build
```

部署采用 GitHub Actions 手动触发，不创建或依赖版本 tag。操作步骤见 [手动部署](docs/Runtime.md#手动部署)。

开发说明：[工程分层](docs/ProjectStructure.md)、[通信与说书人接入](docs/CommunicationAndStorytellerDevelopment.md)、[Web](apps/web/README.md)。规则与产品需求位于 `docs/CharacterSkills.md`、`docs/SetupRequirements.md` 和 `docs/DemandDesign/`；这些文档中的规划不代表所有能力均已实现。
