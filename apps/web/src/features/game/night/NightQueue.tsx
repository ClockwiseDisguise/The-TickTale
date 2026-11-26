import { roleById } from '../../../shared/roles/catalog';
import type { StorytellerSnapshot } from '../model';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { DIRECT_TARGET_ROLES, nightActionName } from './actionNames';

export function NightQueueSummary({ snapshot }: { snapshot: StorytellerSnapshot }) {
  const completed = snapshot.queue.filter(item => item.status === 'done' || item.status === 'skipped').length;
  const active = snapshot.queue.find(item => item.status === 'active' || item.status === 'delegated');
  return <div className="night-queue-summary">
    <span>夜晚行动已完成 {completed} / {snapshot.queue.length}</span>
    <progress aria-label="夜晚行动进度" value={completed} max={snapshot.queue.length || 1} />
    {active && <span className="night-queue-summary__current" title={nightActionName(active)}>{nightActionName(active)}</span>}
  </div>;
}

export function NightQueue({ snapshot }: { snapshot: StorytellerSnapshot }) {
  const names = (ids: string[]) => ids.map(id => { const seat = snapshot.seats.find(item => item.id === id); return seat ? `${seat.number}号 ${seat.name}` : '玩家'; }).join('、');
  return <section className="night-queue"><h3>夜晚行动队列</h3>
    <ol>{snapshot.queue.map((item, index) => <li key={item.id} className={`queue-item queue-item--${item.status}`}>
      <span className="queue-number">{(index + 1).toString().padStart(2, '0')}</span><RoleIcon role={roleById(item.roleId)} size={24} />
      <span><strong>{nightActionName(item)}</strong><small>{names(item.recognition?.recipientIds ?? [item.actorId])}{item.trigger ? ` · ${item.trigger}` : ''}</small>
        {DIRECT_TARGET_ROLES.includes(item.roleId) && item.targets.length > 0 && <small className="queue-target">已选择：{names(item.targets)}</small>}
      </span>
      <em>{{ waiting: '等待中', active: '进行中', done: '已完成', skipped: '已跳过', delegated: '托管中' }[item.status]}</em>
    </li>)}</ol>
  </section>;
}
