import { voiceEvent, type VoiceEvent, type VoiceOperation } from '@ticktale/protocol/voice';

export class VoiceSignal {
  private socket: WebSocket;
  private next = 0;
  private pending = new Map<number, {
    resolve(data: Record<string, unknown>): void;
    reject(error: Error): void;
    timer: number;
  }>();

  constructor(event: (message: VoiceEvent) => void, lost: (reason: string, interrupted?: boolean) => void) {
    this.socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/voice');
    this.socket.onclose = e => lost(e.code === 4006 ? '' : e.code === 4004 ? '同时使用语音的房间已满，请稍后重试'
      : e.code === 4005 ? '本桌语音人数已满，请稍后重试'
      : e.code === 4003 ? '目前无法加入语音，仍可使用文字聊天'
      : e.code === 4002 ? '此账号已在另一页面加入语音，请先在那里退出'
      : e.code === 4001 ? '房间状态已更新，语音已退出'
      : e.code === 1008 ? '语音权限已变更，请重新加入' : '语音连接中断，请重试', e.code === 1006 || e.code === 1011);
    this.socket.onmessage = e => {
      try {
        const message = voiceEvent.parse(JSON.parse(String(e.data)));
        if (message.type !== 'result') return event(message);
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        pending.resolve(message.data);
      } catch { lost('语音响应异常，请重试'); }
    };
  }

  request(op: VoiceOperation): Promise<Record<string, unknown>> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('语音连接超时'));
      }, 10000);
      this.pending.set(id, { resolve, reject, timer });
      const send = () => this.socket.send(JSON.stringify({ ...op, id }));
      if (this.socket.readyState === WebSocket.CONNECTING) this.socket.addEventListener('open', send, { once: true });
      else send();
    });
  }

  close() {
    this.socket.onmessage = this.socket.onclose = null;
    this.socket.close();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('语音已关闭'));
    }
    this.pending.clear();
  }
}
