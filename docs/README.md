# The TickTale 文档

初次体验请从[用户手册与部署指南](submission/03-用户手册与部署指南.md)开始。了解项目整体设计、验收范围和性能数据，可直接阅读[四份正式文档及 PDF](submission/README.md)。

| 目录 | 适用场景 | 常用入口 |
| --- | --- | --- |
| [操作指南](guides/README.md) | 开局、部署或参与开发 | [本地运行](guides/operations/Runtime.md) · [注册](guides/operations/RegistrationAdmission.md) · [新增角色](guides/development/character-development.md) |
| [系统设计](design/README.md) | 理解模块之间的分工和设计取舍 | [规则结算](design/engine/Architecture.md) · [AI 回合](design/ai/prompt.md) · [工作台](design/ui/workbench.md) |
| [实现参考](reference/README.md) | 按行为查源码、字段和契约 | [服务端](reference/platform/README.md) · [AI 输入](reference/ai/README.md) · [前端](reference/ui/README.md) |
| [项目记录](records/README.md) | 复查一次测试、实验或阶段性决定 | [提交前回归](records/validation/release/quality-20261222.md) · [运行测量](records/validation/release/runtime-20261222.md) |
| [评审文档](submission/README.md) | 连贯阅读需求、设计、手册和验证报告 | [需求分析](submission/01-需求分析说明书.md) · [系统设计](submission/02-系统设计文档.md) · [测试与性能](submission/04-测试与性能验证报告.md) |

## 版本与维护

正式文档的测量基线是 2026 年 12 月 22 日。日常开发请以当前源码、协议定义和对应测试为准。修改接口时同步更新操作步骤和实现参考，新增实验则在项目记录中写明日期、版本、输入和测量条件。历史记录保留采集时的角色数、协议号和测试结论，便于复核。
