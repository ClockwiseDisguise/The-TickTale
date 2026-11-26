import type { ChatMessagePayloadDto, ChatViewDto } from '@ticktale/protocol';

/** Reserved UI target; @ cannot occur in an account identifier. */
export const EVIL_CHAT_PEER = '@evil';
export const chatChannel = (peer: string | null) => peer === null ? { channel: 'public' as const }
  : peer === EVIL_CHAT_PEER ? { channel: 'evil' as const } : { channel: 'direct' as const, peerAccountId: peer };

/** A null peer selects the room's public conversation. */
export interface RoomChat {
  noteTyping?(peer?: string): void;
  history(peer: string | null, afterOffset: number): Promise<ChatViewDto>;
  send(peer: string | null, body: string): Promise<void>;
  subscribe(listener: (message: ChatMessagePayloadDto) => void): () => void;
}

export function chatPeer(message: ChatMessagePayloadDto, selfId: string) {
  const { sender, recipient } = message.entry;
  if (message.channel === 'evil') return message.entry.group === 'evil' && !recipient
    ? { accountId: EVIL_CHAT_PEER, displayName: '邪恶方群组' } : undefined;
  if (message.channel === 'public') return recipient ? undefined : null;
  if (!recipient) return undefined;
  if (sender.accountId === selfId) return recipient;
  if (recipient.accountId === selfId) return sender;
  return undefined;
}
