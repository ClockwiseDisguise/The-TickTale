# Web 界面语言

目前支持简体中文和英文。首次访问或语言值无效时使用简体中文。选择保存在当前浏览器的 `ticktale.locale`，同源标签页同步。语言只影响界面，账号、房间、剧本和 AI 的数据协议保持不变。

## 新增语言

1. 在本目录新建语言文件，参照 [en.ts](./en.ts) 用 `typeof zhCN` 校验结构。数量、语序和带变量的句子在语言文件内处理，组件只传原始值。
2. 在 [index.ts](./index.ts) 的 `languages` 中登记语言代码、当地自称和文案。选择器和页面的 `lang` 属性会自动跟随。
3. React 渲染时使用 `useCopy()`，校验器和异步回调可使用 `getCopy()`。保留错误码，在渲染时用 `errorText` 解析。未知错误、未登记的注册插件字段、昵称、房名和玩家消息保留原文。
4. 运行 `pnpm --filter @ticktale/web typecheck`。在手机和桌面检查新语言，尤其是长按钮、表单填到一半时切换语言、刷新和通过邀请链接入房。

## 核对术语

先查目标语言的官方规则、角色页或本地发行方资料。规则和引导使用正式术语。玩家简称或黑话另记来源和使用场景，避免把俗称当作角色名或规则状态。找不到官方译名时，注明暂译并请母语玩家复核。

- 中文可参照[集石官方魔典](https://clocktower.gstonegames.com/grimoire/)中的“说书人”“魔典”。项目中文页眉沿用“血染钟楼”。
- 英文对照[官方术语表](https://wiki.bloodontheclocktower.com/Glossary)和[新手规则](https://wiki.bloodontheclocktower.com/Rules_Explanation)，使用 Storyteller、Grimoire 等名称。角色名称和能力含义以对应角色页为准，例如[占卜师 Fortune Teller](https://wiki.bloodontheclocktower.com/Fortune_Teller)。
