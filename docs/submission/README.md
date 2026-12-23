# The TickTale 项目文档索引

The TickTale 是一个支持真人与 AI 同桌参与的《血染钟楼》平台，由 Clockwise Disguise 团队的吴启轩（PB24000270）和祝一铭（PB25151733）开发。本套文档以 2026 年 12 月 22 日的项目为基线。

[在线体验](https://ticktale.online/) · [注册账号](https://ticktale.online/#register) · [线下说书助手](https://ticktale.online/storyteller/) · [GitHub 仓库](https://github.com/ClockwiseDisguise/The-TickTale) · [校内 GitLab](https://git.ustc.edu.cn/zym_2025/the-ticktale)

## 四份核心文档分工

| 文档 | 主要内容 | 下载 |
| --- | --- | --- |
| [01　需求分析说明书](01-需求分析说明书.md) | 从校园组局、远程联机和单人练习出发，说明用户需求与 24 项功能的验收条件。 | [PDF](pdf/01-需求分析说明书.pdf) |
| [02　系统设计文档](02-系统设计文档.md) | 第一章说明技术选型与取舍，后续章节从一次占卜讲到角色结算、信息隔离与 AI 决策。 | [PDF](pdf/02-系统设计文档.pdf) |
| [03　用户手册与部署指南](03-用户手册与部署指南.md) | 第二章介绍第一次开局，第五章用同一局的实机画面讲解选人、裁决、提名和投票。安装与运维见第三部分。 | [PDF](pdf/03-用户手册与部署指南.pdf) |
| [04　测试与性能验证报告](04-测试与性能验证报告.md) | 列出回归结果、AI 对局样本和资源测量条件，说明当前限制和团队分工。 | [PDF](pdf/04-测试与性能验证报告.pdf) |

四份文档都用到同一轮占卜。2 号查验了 4 号和 6 号，收到“有恶魔”的答复。阅读时可以对照系统设计第 3.4 节的日志记录、手册第 5.3 节的操作过程和测试报告第 2.5 节的验证条件。PDF 首页目录可跳转到对应章节，正文页脚可返回目录。

## 扩展工程文档入口

各模块的开发说明与原始验收记录见[工程文档索引](../README.md)。

在仓库根目录运行 `node scripts/submission-pdf.mjs` 可重新生成四份 PDF。导出使用本机 Chrome 或 Edge，也可通过 `CHROME_PATH` 指定 Chromium 浏览器。源文件中的 `<!-- page -->` 标记分页位置，打印样式由 [submission-print.css](../../scripts/submission-print.css) 统一维护。
