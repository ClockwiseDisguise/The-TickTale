import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronUp, LoaderCircle, LockKeyhole, MessageCircle, MessagesSquare, SendHorizontal, UsersRound } from 'lucide-react';
import { CHAT_MESSAGE_MAX_CODE_POINTS, chatSendRequestSchema, type AvatarFrameDto, type BubbleThemeDto } from '@ticktale/protocol';
import { ChatAvatar } from '../chat/ChatAvatar';
import { useAvatarFrames } from '../../account/useAvatarFrames';
import { useBubbleThemes } from '../../account/useBubbleThemes';
import { bubbleThemeChatStyle } from '../../../shared/bubbleThemeStyle';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { chatChannel, chatPeer, EVIL_CHAT_PEER, type RoomChat } from '../chat/transport';
import { useChatHistory } from '../chat/useChatHistory';
import { useChatProfiles } from '../chat/useChatProfiles';
import type { PanelProps } from './types';
import { Clock } from './Clock';
import '../chat/chat.css';

type ChatProps = Pick<PanelProps, 'room' | 'snapshot' | 'now'> & {
  chat?: RoomChat; visible?: boolean; active?: boolean; onUnreadChange?(unread: boolean): void;
};
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

export function ChatPanel({ chat, snapshot, room, now, visible = true, active = true, onUnreadChange }: ChatProps) {
  if (!chat) return visible && <div className="game-panel-body">
    <EmptyState title="对局聊天室" icon={<MessagesSquare size={26} />} description={snapshot.network.connection !== 'connected'
      ? '正在等待房间连接。' : '聊天暂不可用，请稍后重试。'} />
  </div>;
  return <RoomConversations key={JSON.stringify([room.id, room.profile.id])}
    {...{ chat, snapshot, room, now, visible, active, onUnreadChange }} />;
}

type LiveProps = ChatProps & { chat: RoomChat; visible: boolean; active: boolean };
function RoomConversations(props: LiveProps) {
  const { room, snapshot, chat, visible, active, onUnreadChange } = props;
  const [peer, selectPeer] = useState<string | null>(null);
  const [opened, setOpened] = useState(visible);
  const [drafts, setDrafts] = useState(new Map<string | null, string>());
  const [known, setKnown] = useState(new Map<string, string>());
  const [unread, setUnread] = useState(new Set<string | null>());
  const members = snapshot.roomMembers.filter(member => member.id !== room.profile.id);
  const frames = useAvatarFrames();
  const themes = useBubbleThemes();
  const member = members.find(candidate => candidate.id === peer);
  const title = peer === null ? '大群聊' : peer === EVIL_CHAT_PEER ? '邪恶方群组' : member?.name ?? known.get(peer) ?? '已离开的成员';
  useEffect(() => {
    if (!active) return;
    return chat.subscribe(event => {
      const partner = chatPeer(event, room.profile.id);
      if (partner === undefined) return;
      if (partner && partner.accountId !== EVIL_CHAT_PEER) setKnown(previous => new Map(previous).set(partner.accountId, partner.displayName));
      const channel = partner?.accountId ?? null;
      if ((!visible || channel !== peer) && event.entry.sender.accountId !== room.profile.id) {
        setUnread(previous => previous.has(channel) ? previous : new Set(previous).add(channel));
      }
    });
  }, [chat, room.profile.id, active, peer, visible]);
  useEffect(() => {
    if (!visible) return;
    setOpened(true);
    setUnread(previous => {
      if (!previous.has(peer)) return previous;
      const next = new Set(previous);
      next.delete(peer);
      return next;
    });
  }, [peer, visible]);
  useEffect(() => { onUnreadChange?.(unread.size > 0); }, [onUnreadChange, unread]);

  function open(id: string | null, name?: string) {
    if (id !== null && name) setKnown(previous => new Map(previous).set(id, name));
    selectPeer(id);
    setUnread(previous => { const next = new Set(previous); next.delete(id); return next; });
  }
  const marker = (id: string | null) => unread.has(id) ? <span className="chat-unread" aria-label="有新消息" /> : null;
  if (!opened && !visible) return null;
  return <div className="chat-panel room-chat">
    <nav className="chat-channels" aria-label="聊天频道">
      <button type="button" className={`chat-channel-public${peer === null ? ' is-active' : ''}`} aria-pressed={peer === null} onClick={() => open(null)}>
        <MessagesSquare size={18} /><span>大群聊</span>{marker(null)}
      </button>
      {snapshot.evilChat && <button type="button" className={peer === EVIL_CHAT_PEER ? 'is-active' : ''}
        aria-pressed={peer === EVIL_CHAT_PEER} title={snapshot.evilChat.members.map(member => member.displayName).join('、')}
        onClick={() => open(EVIL_CHAT_PEER)}>
        <UsersRound size={18} /><span className="chat-contact"><span>邪恶方群组</span><small>首日成员 · {snapshot.evilChat.members.length} 人</small></span>{marker(EVIL_CHAT_PEER)}
      </button>}
      {members.map(person => <button key={person.id} type="button" title={person.name}
        className={peer === person.id ? 'is-active' : ''} aria-pressed={peer === person.id} onClick={() => open(person.id, person.name)}>
        <ChatAvatar size={26} {...person} frame={person.avatarFrameId ? frames?.get(person.avatarFrameId) : undefined} />
        <span className="chat-contact"><span>{person.name}</span><small className={person.seat !== null && !person.storyteller ? 'chat-contact-seat' : undefined}>{person.storyteller ? '说书人' : person.seat === null ? '观众' : person.seat + '号座'}</small></span>
        {marker(person.id)}
      </button>)}
      {[...known].filter(([id]) => !members.some(person => person.id === id)).map(([id, name]) =>
        <button key={id} type="button" aria-pressed={peer === id} className={peer === id ? 'is-active' : ''} onClick={() => open(id)}>
          <LockKeyhole size={16} /><span className="chat-contact"><span>{name}</span><small>已离开</small></span>{marker(id)}
        </button>)}
    </nav>
    <Conversation key={peer === null ? 'public' : 'direct:' + peer} {...props} peer={peer} title={title} frames={frames} themes={themes}
      departed={peer !== null && peer !== EVIL_CHAT_PEER && !member} draft={drafts.get(peer) ?? ''}
      edit={value => setDrafts(previous => new Map(previous).set(peer, value))}
      sent={original => setDrafts(previous => {
        if (previous.get(peer) !== original) return previous;
        const next = new Map(previous); next.delete(peer); return next;
      })} />
  </div>;
}

function Conversation({ room, snapshot, chat, now, active, visible, peer, title, departed, draft, edit, sent, frames, themes }: LiveProps & {
  peer: string | null; title: string; departed: boolean; draft: string; edit(value: string): void; sent(original: string): void;
  frames?: Map<string, AvatarFrameDto>; themes?: Map<string, BubbleThemeDto>;
}) {
  const connected = snapshot.network.connection === 'connected';
  const evil = peer === EVIL_CHAT_PEER;
  const members = snapshot.roomMembers;
  const history = useChatHistory(chat, room.profile.id, peer, connected && active);
  const archived = useChatProfiles([...new Set(history.entries
    .map(entry => entry.sender.accountId)
    .filter(id => id !== room.profile.id && !members.some(person => person.id === id)))]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const sendingRef = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const anchor = useRef<{ height: number; top: number; seq: number } | null>(null);
  const body = draft.trim().normalize('NFC');
  const length = [...body].length;
  const valid = chatSendRequestSchema.safeParse({ roomId: room.id, ...chatChannel(peer), body }).success;
  const feedback = sendError || (!connected ? '连接已断开，重连后可发送'
    : length > CHAT_MESSAGE_MAX_CODE_POINTS ? '消息超过字数上限' : length && !valid ? '消息含有不支持的字符' : '');

  const blocked = !connected || departed || sending || !valid || !!history.error || history.initialLoading;
  const destination = peer === null ? '大群聊' : title;
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || !visible) return;
    const previous = anchor.current;
    if (previous && (history.entries[0]?.seq ?? 0) < previous.seq) {
      element.scrollTop = previous.top + element.scrollHeight - previous.height;
      anchor.current = null;
    } else if (!previous && follow.current) element.scrollTop = element.scrollHeight;
  }, [history.entries, visible]);
  async function submit() {
    if (blocked || sendingRef.current) return;
    sendingRef.current = true; setSending(true); setSendError('');
    try {
      await chat.send(peer, body);
      sent(draft); follow.current = true;
      history.refresh();
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : '发送失败，请重试');
    } finally { sendingRef.current = false; setSending(false); }
  }
  return <section className="chat-content" aria-label={destination + '聊天记录'}>
    <header className={'chat-heading' + (evil ? ' chat-heading--group' : '')}>
      <h3>{peer === null ? <MessagesSquare size={17} /> : evil ? <UsersRound size={17} /> : <LockKeyhole size={16} />}{title}</h3>
      <div className="chat-heading-meta">
        <small>{peer === null ? '全体房间成员可见' : evil ? '仅首日群成员与说书人可见' : departed ? '对方已离开房间，可回看记录' : '仅你与对方可见'}</small>
        {snapshot.phase === 'day' && snapshot.dayStage === 'chat' && !snapshot.manualProgression && <Clock label={'公聊剩余'} deadline={snapshot.deadline} now={now} paused={snapshot.paused} disconnected={!connected} />}
      </div>
    </header>
    <div ref={list} className="chat-messages" aria-busy={history.loading} onScroll={event => {
      const el = event.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    }}>
      {(history.entries[0]?.seq ?? 0) > 1 && <button className="text-button chat-older" type="button" disabled={!connected || history.loading}
        onClick={() => { if (list.current) anchor.current = { top: list.current.scrollTop, height: list.current.scrollHeight, seq: history.entries[0]!.seq }; history.older(); }}>
        {history.loadingOlder ? <LoaderCircle className="spin" size={14} /> : <ChevronUp size={14} />}{history.loadingOlder ? '正在读取…' : '查看更早消息'}</button>}
      {history.initialLoading && <p role="status" className="chat-status">正在读取消息…</p>}
      {history.error && <div role="alert" className="chat-status">{history.error} <button className="text-button" type="button" disabled={!connected} onClick={history.refresh}>重新加载</button></div>}
      {!history.entries.length && !history.initialLoading && !history.error && connected && <EmptyState icon={<MessageCircle size={24} />}
        title={peer === null ? '还没有人发言' : evil ? '暂无群聊记录' : '暂无私聊记录'} description={departed ? undefined : peer === null ? '在下方写下第一条公聊消息。' : evil ? '在下方与群成员交流。' : '在下方向对方发送消息。'} />}
      <div role="log" aria-label="消息" aria-live="polite" aria-relevant="additions">{history.entries.map(entry => {
        const mine = entry.sender.accountId === room.profile.id;
        const member = members.find(person => person.id === entry.sender.accountId);
        const sender = member ? undefined : archived.get(entry.sender.accountId);
        const frameId = member?.avatarFrameId ?? (mine ? room.profile.avatarFrameId : undefined) ?? sender?.avatarFrameId;
        const themeId = member?.bubbleThemeId ?? (mine ? room.profile.bubbleThemeId : undefined) ?? sender?.bubbleThemeId;
        const theme = themeId ? themes?.get(themeId) : undefined;
        const date = new Date(entry.at);
        return <div key={entry.seq} className={'chat-message' + (mine ? ' chat-message--mine' : '')}>
          <ChatAvatar name={entry.sender.displayName} seat={member?.seat} aiControlled={member?.aiControlled}
            frame={frameId ? frames?.get(frameId) : undefined}
            avatar={member?.avatar ?? (mine ? room.profile.avatar : undefined) ?? sender?.avatar} />
          <div className="chat-message__body">
            <small>{entry.sender.displayName}{mine && '（我）'} <time dateTime={date.toISOString()} title={date.toLocaleString('zh-CN')}>{timeFormat.format(date)}</time></small>
            <p className={theme ? 'chat-bubble bubble-art' : undefined} style={theme ? bubbleThemeChatStyle(theme) : undefined}>
              {theme ? <span className="bubble-art__text">{entry.body}</span> : entry.body}
            </p>
          </div>
        </div>;
      })}</div>
    </div>
    <form className="chat-compose" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="chat-compose__row"><input aria-label={'发给' + destination} placeholder={peer === null ? '向全房间发言…' : evil ? '向邪恶方群组发言…' : '发送私聊消息…'}
        value={draft} disabled={departed} onChange={event => {
          edit(event.target.value);
          setSendError('');
          if (event.target.value.length === 0) return;
          chat.noteTyping?.(peer ?? undefined);
        }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          void submit();
        }} />
        <div className="chat-compose__action">
          <button type="submit" className="button button--primary" disabled={blocked}><SendHorizontal size={14} />{sending ? '发送中' : '发送'}</button>
        </div>
        {length >= Math.floor(CHAT_MESSAGE_MAX_CODE_POINTS * 0.8) && <small className={length > CHAT_MESSAGE_MAX_CODE_POINTS ? 'text-danger' : ''}>{length} / {CHAT_MESSAGE_MAX_CODE_POINTS}</small>}
      </div>
      {feedback && <div className="chat-compose__feedback"><span role={sendError ? 'alert' : 'status'}>{feedback}</span></div>}
    </form>
  </section>;
}
