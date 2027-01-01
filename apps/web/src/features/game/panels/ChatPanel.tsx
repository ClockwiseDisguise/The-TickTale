import { useCopy, getCopy } from '../../../shared/i18n';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { notify } from '../../../shared/ui/useToast';
import { ArrowLeft, ChevronRight, ChevronUp, LoaderCircle, LockKeyhole, MessageCircle, MessagesSquare, SendHorizontal, UsersRound } from 'lucide-react';
import { CHAT_MESSAGE_MAX_CODE_POINTS, chatSendRequestSchema, type AvatarFrameDto, type BubbleThemeDto } from '@ticktale/protocol';
import { remarkName, useRemarkVersion } from '../../friends/remarkStore';
import { ChatAvatar } from '../chat/ChatAvatar';
import { PlayerLabel } from '../text/PlayerLabel';
import { useAvatarFrames } from '../../account/useAvatarFrames';
import { useBubbleThemes } from '../../account/useBubbleThemes';
import { bubbleThemeChatStyle } from '../../../shared/bubbleThemeStyle';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { LoadingDots } from '../../../shared/ui/LoadingDots';
import { SelectionRail } from '../../../shared/ui/SelectionRail';
import { compactViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { chatChannel, chatPeer, EVIL_CHAT_PEER, type RoomChat } from '../chat/transport';
import { useChatHistory } from '../chat/useChatHistory';
import { useChatProfiles } from '../chat/useChatProfiles';
import { useConversationSwipe } from '../chat/useConversationSwipe';
import type { PanelProps } from './types';
import { Clock } from './Clock';
import '../chat/chat.css';
import { ChatVoice, InviteVoice } from '../voice/VoiceRoom';

type ChatProps = Pick<PanelProps, 'room' | 'snapshot' | 'now'> & {
  chat?: RoomChat; visible?: boolean; active?: boolean; onUnreadChange?(unread: boolean): void;
};
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const dayDigits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
function chatDayLabel(day: number) {
  if (getCopy().english) return getCopy().phase(false, day);
  const number = day < 10 ? dayDigits[day] : day < 100
    ? `${day < 20 ? '' : dayDigits[Math.floor(day / 10)]}十${dayDigits[day % 10]}` : String(day);
  return `第${number}天`;
}

export function ChatPanel({ chat, snapshot, room, now, visible = true, active = true, onUnreadChange }: ChatProps) {
  const { t } = useCopy();
  if (!chat) return visible && <div className="game-panel-body">
    <EmptyState title={t('对局聊天室')} icon={<MessagesSquare size={26} />} description={snapshot.network.connection !== 'connected'
      ? t('正在等待房间连接。') : t('聊天暂不可用，请稍后重试。')} />
  </div>;
  return <RoomConversations key={JSON.stringify([room.id, room.profile.id])}
    {...{ chat, snapshot, room, now, visible, active, onUnreadChange }} />;
}

type LiveProps = ChatProps & { chat: RoomChat; visible: boolean; active: boolean };
function RoomConversations(props: LiveProps) {
  const { t } = useCopy();
  const { room, snapshot, chat, visible, active, onUnreadChange } = props;
  const [peer, selectPeer] = useState<string | null>(null);
  const compact = useViewportMatch(compactViewportQuery);
  const [mobileOpen, setMobileOpen] = useState(false);
  const retainConversations = useRef(compact);
  if (compact) retainConversations.current = true;
  const [visited, setVisited] = useState<(string | null)[]>([null]);
  const channelButtons = useRef(new Map<string | null, HTMLButtonElement>());
  const returning = useRef(false);
  const [opened, setOpened] = useState(visible);
  const [drafts, setDrafts] = useState(new Map<string | null, string>());
  const [known, setKnown] = useState(new Map<string, string>());
  const [unread, setUnread] = useState(new Set<string | null>());
  useRemarkVersion();
  const members = snapshot.roomMembers.filter(member => member.id !== room.profile.id);
  const frames = useAvatarFrames(!room.profile.guest);
  const themes = useBubbleThemes(!room.profile.guest);
  const member = members.find(candidate => candidate.id === peer);
  const title = peer === null ? t('大群聊') : peer === EVIL_CHAT_PEER ? t('邪恶方群组')
    : member?.name ?? (peer ? remarkName(peer, known.get(peer) ?? t('已离开的成员')) : t('已离开的成员'));
  const conversationVisible = visible && (!compact || mobileOpen);
  useEffect(() => {
    if (retainConversations.current) setVisited(previous => previous.includes(peer) ? previous : [...previous, peer]);
  }, [peer, compact]);
  useLayoutEffect(() => {
    if (!compact || mobileOpen || !returning.current) return;
    returning.current = false;
    channelButtons.current.get(peer)?.focus({ preventScroll: true });
  }, [compact, mobileOpen, peer]);
  useEffect(() => {
    if (!active) return;
    return chat.subscribe(event => {
      const partner = chatPeer(event, room.profile.id);
      if (partner === undefined) return;
      if (partner && partner.accountId !== EVIL_CHAT_PEER) setKnown(previous => new Map(previous).set(partner.accountId, partner.displayName));
      const channel = partner?.accountId ?? null;
      if ((!conversationVisible || channel !== peer) && event.entry.sender.accountId !== room.profile.id) {
        setUnread(previous => previous.has(channel) ? previous : new Set(previous).add(channel));
      }
    });
  }, [chat, room.profile.id, active, peer, conversationVisible]);
  useEffect(() => {
    if (!visible) return;
    setOpened(true);
    if (!conversationVisible) return;
    setUnread(previous => {
      if (!previous.has(peer)) return previous;
      const next = new Set(previous);
      next.delete(peer);
      return next;
    });
  }, [peer, visible, conversationVisible]);
  useEffect(() => { onUnreadChange?.(unread.size > 0); }, [onUnreadChange, unread]);

  function open(id: string | null, name?: string) {
    if (id !== null && name) setKnown(previous => new Map(previous).set(id, name));
    selectPeer(id);
    if (compact) setMobileOpen(true);
    setUnread(previous => { const next = new Set(previous); next.delete(id); return next; });
  }
  function back() { returning.current = true; setMobileOpen(false); }
  const swipe = useConversationSwipe(mobileOpen, back);
  const channelRef = (id: string | null) => (button: HTMLButtonElement | null) => {
    if (button) channelButtons.current.set(id, button); else channelButtons.current.delete(id);
  };
  const marker = (id: string | null) => unread.has(id) ? <span className="chat-unread" aria-label={t('有新消息')} /> : null;
  const conversations = retainConversations.current ? [...new Set([...visited, peer])] : [peer];
  if (!opened && !visible) return null;
  return <div className={`chat-panel room-chat${compact ? ' room-chat--compact' : ''}`} {...(compact ? swipe : {})}>
    <nav className={compact ? 'mobile-chat-conversations' : 'chat-channels'} aria-label={compact ? t('对话列表') : t('聊天频道')} hidden={compact && mobileOpen}>
      {!compact && <SelectionRail activeKey={JSON.stringify([peer, visible])} selector=":scope > button.is-active" className="chat-selection-rail" />}
      {compact && <h3 className="mobile-chat-list-heading">{t('对话')}</h3>}
      <button ref={channelRef(null)} type="button" className={`chat-channel-public${!compact && peer === null ? ' is-active' : ''}`} aria-label={compact ? t('进入对话：大群聊') : undefined} aria-pressed={compact ? undefined : peer === null} onClick={() => open(null)}>
        <MessagesSquare size={18} />{compact ? <span className="chat-contact"><span>{t('大群聊')}</span></span> : <span>{t('大群聊')}</span>}{marker(null)}{compact && <ChevronRight size={16} className="mobile-chat-enter" aria-hidden="true" />}
      </button>
      {snapshot.evilChat && <button ref={channelRef(EVIL_CHAT_PEER)} type="button" className={!compact && peer === EVIL_CHAT_PEER ? 'is-active' : ''}
        aria-label={compact ? t('进入对话：邪恶方群组') : undefined} aria-pressed={compact ? undefined : peer === EVIL_CHAT_PEER} title={snapshot.evilChat.members.map(member => member.displayName).join('、')}
        onClick={() => open(EVIL_CHAT_PEER)}>
        <UsersRound size={18} /><span className="chat-contact"><span>{t('邪恶方群组')}</span><small>{t('首日成员 ·')} {snapshot.evilChat.members.length} {t('人')}</small></span>{marker(EVIL_CHAT_PEER)}{compact && <ChevronRight size={16} className="mobile-chat-enter" aria-hidden="true" />}
      </button>}
      {members.map(person => <button key={person.id} ref={channelRef(person.id)} type="button" title={person.name}
        className={!compact && peer === person.id ? 'is-active' : ''} aria-label={compact ? t('进入对话：') + person.name : undefined} aria-pressed={compact ? undefined : peer === person.id} onClick={() => open(person.id, person.name)}>
        <ChatAvatar size={compact ? 32 : 26} {...person} frame={person.avatarFrameId ? frames?.get(person.avatarFrameId) : undefined} />
        <span className="chat-contact"><span>{person.name}</span><small>{person.guest && t('游客 · ')}{person.storyteller ? t('说书人') : person.seat === null ? t('观众') : getCopy().english ? `Seat ${person.seat}` : person.seat + '号座'}</small></span>
        {marker(person.id)}{compact && <ChevronRight size={16} className="mobile-chat-enter" aria-hidden="true" />}
      </button>)}
      {[...known].filter(([id]) => !members.some(person => person.id === id)).map(([id, name]) => {
        const label = remarkName(id, name);
        return <button key={id} ref={channelRef(id)} type="button" aria-label={compact ? t('进入对话：') + label : undefined} aria-pressed={compact ? undefined : peer === id} className={!compact && peer === id ? 'is-active' : ''} onClick={() => open(id)}>
          <LockKeyhole size={16} /><span className="chat-contact"><span>{label}</span><small>{t('已离开')}</small></span>{marker(id)}{compact && <ChevronRight size={16} className="mobile-chat-enter" aria-hidden="true" />}
        </button>;
      })}
    </nav>
    {conversations.map(id => <Conversation key={id === null ? 'public' : 'direct:' + id} {...props} peer={id}
      title={id === peer ? title : id === null ? t('大群聊') : id === EVIL_CHAT_PEER ? t('邪恶方群组') : members.find(member => member.id === id)?.name ?? (id ? remarkName(id, known.get(id) ?? t('已离开的成员')) : t('已离开的成员'))} frames={frames} themes={themes}
      visible={conversationVisible && id === peer} hidden={id !== peer || (compact && !mobileOpen)} onBack={compact ? back : undefined}
      departed={id !== null && id !== EVIL_CHAT_PEER && !members.some(member => member.id === id)} draft={drafts.get(id) ?? ''}
      edit={value => setDrafts(previous => new Map(previous).set(id, value))}
      sent={original => setDrafts(previous => {
        if (previous.get(id) !== original) return previous;
        const next = new Map(previous); next.delete(id); return next;
      })} />)}
  </div>;
}

function Conversation({ room, snapshot, chat, now, active, visible, peer, title, departed, draft, edit, sent, frames, themes, hidden, onBack }: LiveProps & {
  peer: string | null; title: string; departed: boolean; draft: string; edit(value: string): void; sent(original: string): void;
  frames?: Map<string, AvatarFrameDto>; themes?: Map<string, BubbleThemeDto>;
  hidden?: boolean; onBack?(): void;
}) {
  const { t } = useCopy();
  useRemarkVersion();
  const connected = snapshot.network.connection === 'connected';
  const evil = peer === EVIL_CHAT_PEER;
  const members = snapshot.roomMembers;
  const history = useChatHistory(chat, room.profile.id, peer, connected && active);
  const archived = useChatProfiles(room.profile.guest ? [] : [...new Set(history.entries
    .map(entry => entry.sender.accountId)
    .filter(id => id !== room.profile.id && !id.startsWith('guest-') && !members.some(person => person.id === id)))]);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const compact = !!onBack;
  const follow = useRef(true);
  const readingTop = useRef(0);
  const anchor = useRef<{ height: number; top: number; seq: number } | null>(null);
  const body = draft.trim().normalize('NFC');
  const length = [...body].length;
  const valid = chatSendRequestSchema.safeParse({ roomId: room.id, ...chatChannel(peer), body }).success;
  const feedback = !connected ? t('连接已断开，重连后可发送')
    : length > CHAT_MESSAGE_MAX_CODE_POINTS ? t('消息超过字数上限') : length && !valid ? t('消息含有不支持的字符') : '';

  const blocked = !connected || departed || sending || !valid || !!history.error || history.initialLoading;
  const destination = peer === null ? t('大群聊') : title;
  useLayoutEffect(() => {
    if (visible && compact) backButton.current?.focus({ preventScroll: true });
  }, [visible, compact]);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || !visible || !compact || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (follow.current && !anchor.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible, compact]);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || !visible) return;
    const field = editor.current;
    if (field && !globalThis.CSS?.supports?.('field-sizing', 'content')) {
      field.style.height = 'auto';
      field.style.height = field.scrollHeight + 'px';
    }
    const previous = anchor.current;
    if (previous && (history.entries[0]?.seq ?? 0) < previous.seq) {
      element.scrollTop = previous.top + element.scrollHeight - previous.height;
      anchor.current = null;
    } else if (!previous && follow.current) element.scrollTop = element.scrollHeight;
    else element.scrollTop = readingTop.current;
    readingTop.current = element.scrollTop;
  }, [history.entries, visible, draft]);
  async function submit() {
    if (blocked || sendingRef.current) return;
    sendingRef.current = true; setSending(true);
    try {
      await chat.send(peer, body);
      sent(draft); follow.current = true;
      history.refresh();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t('发送失败，请重试'), 'error');
    } finally { sendingRef.current = false; setSending(false); }
  }
  const direct = peer !== null && !evil;
  const showClock = visible && snapshot.phase === 'day' && snapshot.dayStage === 'chat' && !snapshot.manualProgression;
  const heading = <>
    {direct ? <div className="chat-heading-peer">
      <h3><LockKeyhole size={16} /><span title={title}>{title}</span></h3>
      {!departed && <InviteVoice targetId={peer} />}
    </div> : <h3>{evil ? <UsersRound size={17} /> : <MessagesSquare size={17} />}{title}</h3>}
    {(!direct || departed || showClock) && <div className="chat-heading-meta">
      {peer === null && <ChatVoice />}
      {evil && <small>{t('仅首日群成员与说书人可见')}</small>}
      {departed && <small>{t('对方已离开房间，可回看记录')}</small>}
      {showClock && <Clock compact={!!onBack} label={t('公聊剩余')} deadline={snapshot.deadline} now={now} paused={snapshot.paused} disconnected={!connected} />}
    </div>}
  </>;
  return <section className="chat-content" aria-label={destination + t('聊天记录')} hidden={hidden} style={hidden ? { display: 'none' } : undefined}>
    <header className={'chat-heading' + (evil ? ' chat-heading--group' : '')}>
      {onBack ? <><button ref={backButton} type="button" className="icon-button mobile-chat-back back-button" aria-label={t('返回对话列表')} onClick={onBack}><ArrowLeft size={18} /></button><div className="mobile-chat-heading-copy">{heading}</div></> : heading}
    </header>
    <div ref={list} className={`chat-messages${history.initialLoading ? ' chat-messages--loading' : ''}`} aria-busy={history.loading} onScroll={event => {
      if (!visible) return;
      const el = event.currentTarget; readingTop.current = el.scrollTop;
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    }}>
      {(history.entries[0]?.seq ?? 0) > 1 && <button className="text-button chat-older" type="button" disabled={!connected || history.loading}
        onClick={() => { if (list.current) anchor.current = { top: list.current.scrollTop, height: list.current.scrollHeight, seq: history.entries[0]!.seq }; history.older(); }}>
        {history.loadingOlder ? <LoaderCircle className="spin" size={14} /> : <ChevronUp size={14} />}{history.loadingOlder ? t('正在读取…') : t('查看更早消息')}</button>}
      {history.initialLoading && <LoadingDots label={t('正在读取消息…')} fill />}
      {history.error && <div role="alert" className="chat-status">{history.error} <button className="text-button" type="button" disabled={!connected} onClick={history.refresh}>{t('重新加载')}</button></div>}
      {!history.entries.length && !history.initialLoading && !history.error && connected && <EmptyState icon={<MessageCircle size={24} />}
        title={peer === null ? t('还没有人发言') : evil ? t('暂无群聊记录') : t('暂无私聊记录')} description={departed ? undefined : peer === null ? t('在下方写下第一条公聊消息。') : evil ? t('在下方与群成员交流。') : t('在下方向对方发送消息。')} />}
      <div role="log" aria-label={t('消息')} aria-live="polite" aria-relevant="additions">{history.entries.map((entry, index) => {
        const game = entry.game;
        const previous = history.entries[index - 1]?.game;
        const dayLabel = peer === null && game?.phase === 'day' && game.day > 0
          && (previous?.id !== game.id || previous.day !== game.day || previous.phase !== 'day') ? chatDayLabel(game.day) : undefined;
        const mine = entry.sender.accountId === room.profile.id;
        const member = members.find(person => person.id === entry.sender.accountId);
        const sender = member ? undefined : archived.get(entry.sender.accountId);
        const senderName = remarkName(entry.sender.accountId, entry.sender.displayName);
        const frameId = member?.avatarFrameId ?? (mine ? room.profile.avatarFrameId : undefined) ?? sender?.avatarFrameId;
        const themeId = member?.bubbleThemeId ?? (mine ? room.profile.bubbleThemeId : undefined) ?? sender?.bubbleThemeId;
        const theme = themeId ? themes?.get(themeId) : undefined;
        const date = new Date(entry.at);
        return <Fragment key={entry.seq}>
        {dayLabel && <div className="chat-day-divider" role="separator" aria-label={dayLabel}>{dayLabel}</div>}
        <div className={'chat-message' + (mine ? ' chat-message--mine' : '')}>
          <ChatAvatar name={senderName} seat={member?.seat} aiControlled={member?.aiControlled}
            frame={frameId ? frames?.get(frameId) : undefined}
            avatar={member?.avatar ?? (mine ? room.profile.avatar : undefined) ?? sender?.avatar} />
          <div className="chat-message__body">
            <small><PlayerLabel name={senderName} seat={peer === null && !member?.storyteller ? member?.seat : undefined} />{member?.guest && t('（游客）')}{mine && t('（我）')} <time dateTime={date.toISOString()} title={date.toLocaleString(getCopy().english ? 'en' : 'zh-CN')}>{timeFormat.format(date)}</time></small>
            <p className={theme ? 'chat-bubble bubble-art' : undefined} style={theme ? bubbleThemeChatStyle(theme) : undefined}>
              {theme ? <span className="bubble-art__text">{entry.body}</span> : entry.body}
            </p>
          </div>
        </div></Fragment>;
      })}</div>
    </div>
    <form className="chat-compose" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="chat-compose__row">
        <label className="chat-compose__field">
          <textarea ref={editor} rows={1} enterKeyHint="send" aria-label={t('发给') + destination}
            placeholder={peer === null ? t('向全房间发言…') : evil ? t('向邪恶方群组发言…') : t('发送私聊消息…')}
            value={draft} disabled={departed} onChange={event => {
              // The wire format only accepts single-line messages, even when pasted.
              edit(event.target.value.replace(/[\r\n]+/g, ' '));
              if (event.target.value.length) chat.noteTyping?.(peer ?? undefined);
            }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              event.preventDefault();
              void submit();
            }} />
        </label>
        <button type="submit" className="chat-compose__send" disabled={blocked}
          onPointerDown={event => {
            if (event.pointerType === 'touch' && document.activeElement === editor.current) event.preventDefault();
          }}
          aria-label={sending ? t('发送中') : t('发送')} title={t('发送')}>
          {sending ? <LoaderCircle className="spin" size={17} /> : <SendHorizontal size={17} />}
        </button>
      </div>
      <div className="chat-compose__info" hidden={!feedback && length < Math.floor(CHAT_MESSAGE_MAX_CODE_POINTS * .8)}>
        {feedback && <span className="chat-compose__feedback" role="status">{feedback}</span>}
        <small>{length} / {CHAT_MESSAGE_MAX_CODE_POINTS}</small>
      </div>
    </form>
  </section>;
}
