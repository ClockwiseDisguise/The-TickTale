import { useState } from 'react';
import { ChevronRight, CircleHelp, X } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import { isStoryteller, type RoomSnapshot } from '../game/model';
import { readyToDistribute } from '../game/preparation/SetupFeedback';

function nextStep(table: RoomSnapshot) {
  if (table.phase === 'finished') return ['回看这场故事', '点选座位看看角色和关键行动，也可以打开日志，和玩家一起回顾真相。'];
  if (table.phase === 'night') return ['轮到夜晚行动了', '请按顺序唤醒角色，在「决策」里代选目标或确认要给出的信息。所有行动完成后，就可以天亮了。'];
  if (table.phase === 'day') return ['小镇醒来了', '请先公布昨夜的消息。讨论结束后，在「投票」里记录提名和每位玩家的表决。'];
  if (table.rolesDealt) return ['把秘密交给每位玩家', '请逐一告知大家自己的角色。确认所有人都知道身份后，点「进入首夜」。'];
  if (!table.script) return ['先选一个剧本', '第一次主持，推荐点《暗流涌动》。想换几个角色试试？选好剧本后，还可以点「自定义剧本」。'];
  if (readyToDistribute(table)) return ['准备好发牌了', '点「核对并分发角色」，看看每个座位拿到了什么。满意后再确认分发。'];
  if (isStoryteller(table) && table.secretSeats.some(seat => seat.presetRole)) return ['一起核对角色', '请按下方提示补全角色和开局选择。想换个角色，点圆桌上的座位就能调整。'];
  if (table.canRandomize === false) return ['调整一下阵容', '这个人数还配不出合适的阵容。试试调整座位人数，或在「编辑剧本」里补充角色。'];
  return ['安排座位和角色', '请按现场人数调整座位，再点「随机预设角色」。想亲自安排身份，也可以在圆桌上逐一指定。'];
}

export function GuestGuide({ snapshot }: { snapshot: RoomSnapshot }) {
  const [enabled, setEnabled] = useState(false);
  const [title, tip] = nextStep(snapshot);
  if (!enabled && (snapshot.phase !== 'setup' || snapshot.rolesDealt)) return null;
  return <aside className="guest-guide" aria-label="操作引导">
    <img src="/char-avatar/Librarian.webp" alt="" />
    {enabled ? <>
      <div aria-live="polite"><strong>{title}</strong><p>{tip}</p></div>
      <button type="button" aria-label="收起引导" onClick={() => setEnabled(false)}><X size={17} /></button>
    </> : <>
      <strong>{snapshot.script ? '需要一点提示？' : '第一次说书？'}</strong>
      <button type="button" onClick={() => setEnabled(true)}>带我走一遍<ChevronRight size={16} /></button>
    </>}
  </aside>;
}

export function GuestHelp() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(true)}><CircleHelp size={16} />体验说明</button>
    {open && <Modal title="游客体验说明" onClose={() => setOpen(false)}>
      <div className="game-stack">
        <p>一台设备就能主持整桌游戏。请保持联网，其他玩家不用登录。</p>
        <p>您可以选择现有剧本，也可以自己搭配角色。自定义剧本会随本局一起保留。</p>
        <p>在同一浏览器刷新即可继续。离开 1 小时、结束体验或服务重启后，临时对局会清除。</p>
        <p>想长期保留进度，欢迎登录后在「说书助手」里新建对局。</p>
      </div>
    </Modal>}
  </>;
}
