import { http } from './http';

// 浏览器不会向网页暴露握手失败的 HTTP 状态码。只有握手未完成时才尝试
// 借用同源 HTTP 会话，短期票据只在这一次握手的子协议列表中传递。
export async function socketProtocols(channel: 'game' | 'voice', request: AbortController) {
  const timeout = setTimeout(() => request.abort(), 5000);
  try {
    const { ticket } = await http<{ ticket: string }>('/auth/socket-ticket', { channel }, 'POST',
      channel === 'game', false, request.signal);
    if (request.signal.aborted || typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) {
      throw new Error('暂时无法恢复连接');
    }
    return ['ticktale.v1', 'ticket.' + ticket];
  } finally {
    clearTimeout(timeout);
  }
}
