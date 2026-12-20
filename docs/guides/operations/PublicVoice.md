# 公共语音

普通联机房默认只使用文字。开启语音后，在房间顶部或「聊天室 → 大群聊」点「加入语音」。手机顶部保留闭麦操作，点击公聊人数打开底部面板。浏览器在第一次主动开麦时才请求麦克风权限。设置内的音量和静音只作用于本机。

- 真人说书人和已入座真人都能开麦，包括已死亡玩家。未入座观众只听，AI 不收发音频。房主按实际身份参与。同一账号同时只能在一个页面加入语音。
- 准备期可试音，分发角色、入夜停止收发。天亮后自己点「回到公聊」，默认闭麦。提名和投票保持公聊，结算可以重新加入。进入后台、切换麦克风或打开遮挡语音栏的标准对话框会闭麦。离房、换座、主持身份变化或断线后要重新加入。
- 文字私聊与公共语音相互独立。打开文字私聊时，麦克风仍然面向公聊。暂未接入语音私聊、说书人单谈和主持限麦。没有录音、转写或归档。

## Windows 本机联调

在仓库根目录运行，使用 Node.js 22.12 以上及仓库指定的 pnpm。工作区限制安装脚本，运行转发服务的机器需要单独安装 [mediasoup worker](https://mediasoup.org/documentation/v3/mediasoup/installation/)。首次安装和升级 mediasoup 后执行前两行。

```powershell
pnpm install --frozen-lockfile
pnpm --filter @ticktale/voice-sfu worker:install
pnpm dev:voice
```

打开 [本机网页](http://127.0.0.1:5173)，使用不同浏览器资料或普通窗口和隐私窗口登录两个不同账号。一个建房并保留说书人身份，另一个加入并入座。建议使用耳机。开发命令会同时启动网页、游戏和转发进程，将语音固定在本机环回地址，所有本机普通房均开放。普通 `pnpm dev` 仍沿用已有服务器配置。联调模式不支持拿手机访问电脑的局域网 IP。

可选的浏览器回归检查使用内存账号、Chrome 或 Edge 的模拟麦克风和独立端口（15389、43211–43213）。机器上已有 room-lab 依赖时可跳过第一行。若浏览器装在其他位置，先设置 `LAB_BROWSER_EXECUTABLE`。

```powershell
npm --prefix room-lab ci
pnpm test:voice
```

## 韩国信令与北京媒体

浏览器经线上 HTTPS 同源访问游戏，登录会话留在韩国。韩国检查房间成员、发言资格和阶段，按桌建立一条到北京的双向 TLS 控制连接。北京每桌一个 router，只使用临时标识。WebRTC 直接在浏览器和北京之间传输，转发节点终止媒体加密，没有提供对转发节点保密的端到端加密。

### 北京

使用单独的低权限运行用户，在与韩国相同版本的仓库根目录安装依赖。只在北京安装原生 worker。以下示例使用服务管理器提供的环境变量，替换尖括号中的值。

```sh
pnpm --filter @ticktale/voice-sfu... install --frozen-lockfile
pnpm --filter @ticktale/voice-sfu worker:install
export VOICE_PUBLIC_IP=<北京可达的公网IPv4>
export VOICE_CA=/etc/ticktale/voice/ca.pem
export VOICE_CERT=/etc/ticktale/voice/server.pem
export VOICE_KEY=/etc/ticktale/voice/server.key
pnpm --filter @ticktale/voice-sfu start
```

服务启动时输出 `Voice relay ready`。端口配置如下。先只放行测试网络和韩国出口，在确认公网出带宽和客户端连通性后再扩大范围。

| 变量 | 默认端口 | 允许的来源 |
|---|---|---|
| `VOICE_UDP_PORT` | UDP 42378 | 浏览器媒体 |
| `VOICE_TCP_PORT` | TCP 42379 | 浏览器媒体备用候选 |
| `VOICE_CONTROL_PORT` | TCP 42380 | 仅韩国服务端固定出口 |

### 韩国

保持现有游戏 WebSocket 路由。反向代理需要保留请求的 Host 和 Origin，并为 `/ws/voice` 转发 Upgrade。若现有规则只匹配 `location = /ws`，增加语音路径。将 `/api/voice` 交给同一后端，禁用缓存。公网网页必须使用 HTTPS。证书由专用内部 CA 签发，服务端证书 SAN 与下列地址匹配，客户端证书用于韩国服务。两端私钥分开保存，证书文件放在发布目录之外，网页无需配置证书。

```dotenv
TICKTALE_VOICE_URL=wss://relay.example.com:42380
TICKTALE_VOICE_CA=/etc/ticktale/voice/ca.pem
TICKTALE_VOICE_CERT=/etc/ticktale/voice/client.pem
TICKTALE_VOICE_KEY=/etc/ticktale/voice/client.key
TICKTALE_VOICE_ROOMS_FILE=/etc/ticktale/voice/rooms.txt
```

首次配置在无进行中对局时按[运行指南](Runtime.md)更新游戏和网页。未设置 URL 时关闭功能。远程模式要求完整的双向 TLS 配置和房号文件路径。明文控制连接仅用于本地 `ws://127.0.0.1:42380`。

### 试用与停用

1. 房号文件初始留空。在韩国将测试房的六位房号写入文件，多桌以空白分隔，建议原子替换文件。房间成员刷新页面后能看到入口。只有文件内容为单独的 `*` 时才放开全部房间。房号可能复用，测试结束后及时移除。
2. 一台电脑和一部手机用不同账号加入，验证双向收听、只听观众、拒绝权限、逐人静音、后台恢复、入夜停音及天亮手动回桌。再在另一桌确认听不到前一桌。检查蜂窝网络、Wi-Fi、iOS Safari 和 Android Chrome。当前没有 TURN 中继，直连失败仍可文字游戏。
3. **关闭语音时清空房号文件即可**。韩国每秒复核活跃房间，文件不可读、内容无效或房号被删除时断开相关语音，保留游戏和文字。控制连接断开时北京关闭对应 router，无续约约 3.5 秒后也会关闭。恢复后由玩家主动加入。
4. 先测一桌，再测三桌各 12 个语音端。说书人和观众计入端数。记录北京上行、丢包、两机 CPU 和内存。当前房号开关控制试用范围，没有按带宽自动限流。
