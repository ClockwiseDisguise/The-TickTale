/**
 * 日志载荷与 `LearnQuery` 的取值词汇：必须能被 JSON 表示，而不只是能被
 * `structuredClone` 深拷贝。
 *
 * 日志会随投影离开服务端（protocol 的 `gameLogEntrySchema` 按
 * `z.record(z.string(), z.json())` 收），也会随快照与领域事件持久化。
 * Date、Map、Set、undefined、BigInt、循环引用这些值能过 structuredClone，
 * 却过不了 JSON 这道关；函数、Symbol 连 structuredClone 也拒绝。把约束
 * 前移到 core 的类型层，错配在写入处就暴露，而不是等到协议边界才炸。
 */
export type JsonPrimitive = string | number | boolean | null;

export type JsonObject = { readonly [key: string]: JsonValue };

export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;

/** 日志载荷：JSON 对象。core 不解释内容，只要求它落在 JSON 词汇里。 */
export type LogData = JsonObject;
