---
version: 1
slug: "apps-web"
primary_target: "apps/web"
related_targets: []
---

# DemandDesign 前端实施说明

## 依据与范围

以 `docs/design/ui/requirements` 为功能依据，以 `07-UI设计核心规范.md` 为冲突裁决优先级。正式应用位于 `apps/web`，现有 `codex/frontend-ui-visual` 分支继续承载本次重建。

用户确认了墨蓝、旧金、暗红的深色钟楼主题。首页面向中文玩家和说书人；房间是需要反复操作的双面板工作台，视觉表达服务于信息权限、阶段状态与选择反馈。

## Direction contract

THESIS: 让玩家围绕同一张钟楼圆桌交流，让说书人在相邻面板中裁定；界面以可操作的座位和角色为中心。

OWN-WORLD: 墨蓝 #111827、面板 #1c2638、旧金 #c7a56a、暗红 #9d3f50、正文 #eee9df、次字 #b8bfd0。中文阅读用无衬线，标题克制使用宋体，品牌使用已有 Dumbledor 字体。

STORY: 体验或登录 → 大厅 → 选择身份 → 创建/加入 → 配置与入座 → 夜晚/白天 → 结算。

FIRST VIEWPORT: 顶部紧凑共有导航；房间左侧约六成展示环形座位，右侧约四成提供身份专属操作。Tab 与面板连续，选人或选角色自动切换左侧并明确引导。

FORM: 用户指定的双面板钟楼工作台；探索种子 9c727a99 的外部目录不可用，明确确认的设计约束优先。直接以代码实现，保留现有真实资产。

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## 图像来源

所有应用图像来自仓库现有 `public/`：角色图标、剧本图标、钟楼版画、品牌图标与字体。未新增或重新生成位图。既有资产的授权来源不因本次重建而变化。

## 协议边界

现有 `@ticktale/protocol` 仅覆盖账号基础资料与准备大厅。HTTP/WS 宿主、验证码、邮箱验证、房间密钥、游戏投影与事件均尚未实现；需求里的用户名、密码等规则与当前 accounts 的领域策略也不一致。

因此本次前端将可体验流程封装为显式本地演示，不宣称邮件已实际发送、多用户联机或服务端裁决已接通。生产接入需要完善协议后替换适配器，浏览器端不得导入 `core` 真相模型。

## 冲突处理

- 07 的双面板、结算可读 Tab、房间结构锁定优先于其他文档对应描述。
- 依据 05：全部提名结束后进行一次处决，处决事件与死亡结果分别记录。
- 断线缓冲采用 08 的 10 秒；正式网络以服务端期限为准。
- 演示不会以说书人断线为由在客户端自动裁定胜负。
