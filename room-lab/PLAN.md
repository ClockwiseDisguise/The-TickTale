# 独立房间联调 Implementation Plan

**Goal:** 单窗口切换说书人和玩家，在原房间增加座位时自动创建真实测试账号并入座。

**Architecture:** 独立启动器复用原 createAccountContainer / createServer，在本目录创建全新的 PGlite 数据库。账号只通过原 accounts.register/login 准备；房间操作全部通过原 HTTP/WebSocket 协议。每个账号使用同一随机 localhost 站点下独立子域，保留原 HttpOnly、SameSite Cookie 和原前端入口；外层侧栏只负责选择 iframe。

**Tech Stack:** 已安装的 Node、tsx、Vite、ws、原协议 schemas、原 React 应用；可选 playwright-core 只用于本目录浏览器验收。

**Spec:** 用户已确认的本聊天方案；此文件同时记录实现边界。

## Global Constraints

- 所有新增文件、缓存、数据库、测试报告均在 room-lab/；已有文件零修改。
- 不增加或改写业务接口，不 mock 房间、权限、角色、游戏状态。
- 显式构造配置，不读取原 .env 或继承数据库/Redis连接串；监听仅 127.0.0.1。
- 自动化只处理初始和新增的座位身份，不抢占座位、不撤销玩家主动站起或说书人移除行为。
- 同一个座位只创建一次玩家；删座后序号变化不得重复创建。串行处理并重新获取真实快照，避免事件重入。
- 保留所有客户端 iframe / WS 连接，切换不重新挂载；业务 UI 不复制。
- 密码验证和后续鉴权真实；验证码及 HTTP 登录表单不在验证范围。

## Tasks

- [x] `test/runtime.test.mjs`: 先测试匿名拒绝、真实账号/玩家权限、新增/批量座位、删除座位与重复事件、两实例数据隔离。
- [x] `run.mjs`, `deps.mjs`, `src/runtime.mjs`, `src/client.mjs`: 导入现有运行时，串行创建账号并登录，用原协议加入和入座；提供关闭与等待同步的方法。
- [x] `src/web.mjs`, `browser/actor.ts`, `browser/shell.ts`, `browser/shell.css`: 独立 Vite 配置、host allowlist、原 Cookie helper、原前端入口；侧栏展示真实房间成员、加载/错误/连接状态，保持 iframe 存活。
- [x] `test/browser.test.mjs`: 实际浏览器验证多身份 Cookie、刷新、原房间操作增座、不同身份权限投影、布局；截图写入 .runtime/。
- [x] `README.md`: 启动/停止/测试方法、隔离边界、数据生命周期、手动入座边界；用 git diff 确认所有原文件未修改。

## Completed verification

- `node room-lab/run.mjs test`: 5/5 通过。覆盖真实鉴权与隔离、稳定座位、并发删座、后台断线、初始化中退出。
- `node room-lab/run.mjs browser-test`: 1/1 通过。Chrome 实测原界面、7 个独立 host-only Cookie、增至 7 座自动入座、客户端状态保留、刷新及 390px 窄屏。
- 截图已目视检查桌面与窄屏；右侧原应用样式未修改。
- 只读审查报告的三个问题均已修正并由回归覆盖。
- `git diff --name-only` 为空，`git status --short` 只有新增 `room-lab/`；没有修改已有跟踪文件。

## Verification

运行 `node room-lab/run.mjs test` 验证后端编排；运行浏览器验收检查实际原应用。对照 `git diff --name-only` 与 `git status --short` 确保只有独立目录被添加。端口冲突立即报错，不终止已有服务。退出先关闭浏览器开发服务与测试 socket，再关闭后端及数据库。

## Design

Operate 模式。侧栏沿用现有墨蓝底、暖白文字、旧金选中标记；桌面宽 208px，窄屏切换为顶部横向身份列表。原应用在独立 iframe 内完整显示，样式互不影响。工具明确提示仅负责准备与切换，技能/投票仍手动操作。
