import type { ChatMessagePayloadDto, ChatViewDto } from '@ticktale/protocol';

/** A null peer selects the room's public conversation. */
export interface RoomChat {
  noteTyping?(peer?: string): void;
  history(peer: string | null, afterOffset: number): Promise<ChatViewDto>;
  send(peer: string | null, body: string): Promise<void>;
  subscribe(listener: (message: ChatMessagePayloadDto) => void): () => void;
}

export function chatPeer(message: ChatMessagePayloadDto, selfId: string) {
  const { sender, recipient } = message.entry;
  if (message.channel === 'public') return recipient ? undefined : null;
  if (!recipient) return undefined;
  if (sender.accountId === selfId) return recipient;
  if (recipient.accountId === selfId) return sender;
  return undefined;
}
