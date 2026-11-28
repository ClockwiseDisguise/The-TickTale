import type { AvatarFrameDto, BubbleThemeDto } from '@ticktale/protocol';
import type { UserProfile } from '../../shared/types';
import { bubbleThemeChatStyle } from '../../shared/bubbleThemeStyle';
import { ChatAvatar } from '../game/chat/ChatAvatar';
import '../game/chat/chat.css';

const MESSAGES = [
  { name: '冷面书记', seat: 2, time: '10:02', text: '各位，先把昨晚能报的信息都报出来' },
  { name: '粉精灵', seat: 5, time: '10:03', text: '哎呀~别着急嘛，先藏一手' },
  { name: '笑面狐', seat: 6, time: '10:05', text: '7 号，你今天的说法和昨天对不上' },
  { name: '怯雀', seat: 7, time: '10:06', text: '我昨天只是没想好要不要说…' },
] as const;

/** 欢迎页演示聊天：不连房间、不发消息，只复用真实聊天气泡外观。 */
export function DemoChat({ profile, theme, frame, ownFirst }: { profile: UserProfile; theme?: BubbleThemeDto; frame?: AvatarFrameDto; ownFirst?: boolean }) {
  const mine = <div className="chat-message chat-message--mine">
    <ChatAvatar name={profile.displayName} avatar={profile.avatar} frame={frame} aiControlled={false} />
    <div className="chat-message__body">
      <small>{profile.displayName}（我） <time>10:08</time></small>
      <p className={theme ? 'chat-bubble bubble-art' : undefined} style={theme ? bubbleThemeChatStyle(theme) : undefined}>
        {theme ? <span className="bubble-art__text">我的信息是：3 号与 4 号之中有恶魔。</span> : '我的信息是：3 号与 4 号之中有恶魔。'}
      </p>
    </div>
  </div>;
  return <div className="room-chat welcome-demo-chat">
    <section className="chat-content" aria-label="大群聊">
      <header className="chat-heading"><h3>大群聊</h3><div className="chat-heading-meta"><small>全体房间成员可见</small></div></header>
      <div className="chat-messages">
        {ownFirst && mine}
        {MESSAGES.map(message => <div key={message.seat} className="chat-message">
          <ChatAvatar name={message.name} seat={message.seat} />
          <div className="chat-message__body">
            <small>{message.name} <time>{message.time}</time></small>
            <p>{message.text}</p>
          </div>
        </div>)}
        {!ownFirst && mine}
      </div>
    </section>
  </div>;
}