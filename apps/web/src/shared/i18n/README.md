# Web 界面语言

目前支持简体中文和英文。首次访问或语言值无效时使用简体中文。选择保存在当前浏览器的 `ticktale.locale`，同源标签页同步。语言只影响界面，账号、房间、剧本和 AI 的数据协议保持不变。

## 新增语言

1. 在本目录新建语言文件，参照 [en.ts](./en.ts) 用 `typeof zhCN` 校验结构。数量、语序和带变量的句子在语言文件内处理，组件只传原始值。
2. 在 [index.ts](./index.ts) 的 `languages` 中登记语言代码、当地自称和文案。选择器和页面的 `lang` 属性会自动跟随。
3. React 渲染时使用 `useCopy()`，校验器和异步回调可使用 `getCopy()`。保留错误码，在渲染时用 `errorText` 解析。未知错误、未登记的注册插件字段、昵称、房名和玩家消息保留原文。
4. 运行 `pnpm --filter @ticktale/web typecheck`。在手机和桌面检查新语言，尤其是长按钮、表单填到一半时切换语言、刷新和通过邀请链接入房。

## 维护基础界面

- 常用流程沿用 `zh-CN.ts` 和 `en.ts` 中的命名字段。短标签用 `useCopy().t('确认选择')`，中文原文即键，英文在 [labels.ts](./labels.ts) 中维护。新增语种也需要实现同一组键，可用 `Record<Label, string>` 校验。
- 只有来自固定枚举、角色目录等已知来源的界面词条才用 `label()`。自定义剧本名、昵称、聊天和自由输入原样显示。带参数的文案先选择模板再填入玩家数据。渲染缓存的依赖需要包含对应语言字段。
- [characters.ts](./characters.ts) 收录英文角色名和部分能力简述。剧本和能力按 ID 显示，查不到时保留原文。规则判断、请求参数、存档和队列定位始终使用原始值。
- [locale.css](../../styles/locale.css) 用 `html:lang(en)` 限定英文长标签布局。重点检查小屏表单、选人栏、夜序、行动卡和队列返回按钮。切换语言时保留输入和当前卡片。

## 核对术语

先查目标语言的官方规则、角色页或本地发行方资料。规则和引导使用正式术语。玩家简称或黑话另记来源和使用场景，避免把俗称当作角色名或规则状态。找不到官方译名时，注明暂译并请母语玩家复核。

- 中文可参照[集石官方魔典](https://clocktower.gstonegames.com/grimoire/)中的“说书人”“魔典”。项目中文页眉沿用“血染钟楼”。
- 英文对照[官方术语表](https://wiki.bloodontheclocktower.com/Glossary)和[新手规则](https://wiki.bloodontheclocktower.com/Rules_Explanation)，使用 Storyteller、Grimoire 等名称。角色名称和能力含义以对应角色页为准，例如[占卜师 Fortune Teller](https://wiki.bloodontheclocktower.com/Fortune_Teller)。
