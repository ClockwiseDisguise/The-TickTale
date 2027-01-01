import { useCopy } from '../../shared/i18n';
import type { AvatarFrameDto, BubbleThemeDto } from '@ticktale/protocol';
import type { UserProfile } from '../../shared/types';
import { bubbleThemeChatStyle } from '../../shared/bubbleThemeStyle';
import { ChatAvatar } from '../game/chat/ChatAvatar';
import '../game/chat/chat.css';

const MESSAGES = [
  { name: '阿哲', seat: 2, time: '10:02', text: 'ask' },
  { name: '小桃子', seat: 5, time: '10:03', text: 'wait' },
  { name: '阿杰同学', seat: 6, time: '10:05', text: 'challenge' },
  { name: '小雨点', seat: 7, time: '10:06', text: 'reply' },
] as const;

/** 欢迎页演示聊天：不连房间、不发消息，只复用真实聊天气泡外观。 */
export function DemoChat({ profile, theme, frame, ownFirst }: { profile: UserProfile; theme?: BubbleThemeDto; frame?: AvatarFrameDto; ownFirst?: boolean }) {
  const { tour } = useCopy();
  const mine = <div className="chat-message chat-message--mine">
    <ChatAvatar name={profile.displayName} avatar={profile.avatar} frame={frame} aiControlled={false} />
    <div className="chat-message__body">
      <small>{profile.displayName}{tour.me} <time>10:08</time></small>
      <p className={theme ? 'chat-bubble bubble-art' : undefined} style={theme ? bubbleThemeChatStyle(theme) : undefined}>
        {theme ? <span className="bubble-art__text">{tour.answer}</span> : tour.answer}
      </p>
    </div>
  </div>;
  return <div className="room-chat welcome-demo-chat">
    <section className="chat-content" aria-label={tour.publicChat}>
      <header className="chat-heading"><h3>{tour.publicChat}</h3></header>
      <div className="chat-messages">
        {ownFirst && mine}
        {MESSAGES.map(message => <div key={message.seat} className="chat-message">
          <ChatAvatar name={message.name} seat={message.seat} />
          <div className="chat-message__body">
            <small>{message.name} <time>{message.time}</time></small>
            <p>{tour[message.text]}</p>
          </div>
        </div>)}
        {!ownFirst && mine}
      </div>
    </section>
  </div>;
}
