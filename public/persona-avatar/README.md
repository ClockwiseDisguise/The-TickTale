# AI 玩家头像

本目录仅用数字编号标识头像资源，与人设卡没有对应关系。

- `1.jpg`–`10.jpg`：编号头像。
- `11.webp`：保留的原“旧信使”图片。
- 资源清单：`packages/content/src/ai-avatars.ts`，前端和服务端共用。

新增头像时同步更新资源清单。房间创建 AI 成员时独立分配 `aiAvatarId` 和 `personaId`；更换人设不会更换头像。
