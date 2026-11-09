# 后端已实现、前端待添加的功能
1. 好友搜索和管理
2. 邀请好友进入房间
3. 管理员可管理用户、解散房间
4. 胜率统计（接口 `GET /api/accounts/:accountId/stats`，契约见 [通信指南](./CommunicationAndStorytellerDevelopment.md#战绩与胜率接口)）
5. 查看他人的个人主页，包括胜率统计和对局回顾
6. 对局回顾列表与收藏（接口 `GET /api/accounts/:accountId/games`、`PUT/DELETE /api/accounts/me/games/:gameId/favorite`）