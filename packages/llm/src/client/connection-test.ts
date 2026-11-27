import { requestChatCompletion, type ChatFetch, type LlmModelCredential } from './chat-completion.js';

/** 检查配置能否取得一次有效回复，响应正文留在客户端内部。 */
export async function testModelConnection(options: LlmModelCredential & { readonly fetch?: ChatFetch }): Promise<void> {
  await requestChatCompletion({
    ...options,
    messages: [
      { role: 'system', content: '这是一个模型连通性检测请求。' },
      { role: 'user', content: '请只返回 JSON 对象：{"ok":true}' },
    ],
    maxTokens: 256,
    temperature: 0,
    // 思考模式在短请求上也可能耗时明显高于普通回复。
    timeoutMs: options.thinking === 'enabled' ? 30_000 : 10_000,
  });
}
