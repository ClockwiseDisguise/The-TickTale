import { Eye } from 'lucide-react';
import { notify } from '../../../shared/ui/useToast';
import type { RoomSnapshot } from '../../game/model';
import { useLive } from './context';

export function PresentationButton({ snapshot }: { snapshot: RoomSnapshot }) {
  const live = useLive();
  const grant = snapshot.grimoire;
  if (!live || !grant) return null;
  async function prepare(number: number) {
    if (!live) return;
    try {
      if (grant?.id && grant.state === 'ready') await live.act(number, 'grimoire.open', { grantId: grant.id });
      const entry = (await live.read(number)).find(item => item.book && item.book.id === grant?.id);
      if (!entry) throw new Error('魔典展示已结束。');
      live.showBook(entry);
    } catch (error) { notify(error instanceof Error ? error.message : '暂时无法展示，请重试。', 'error'); }
  }
  return <button type="button" className="live-tool" disabled={live.busy || snapshot.network.connection !== 'connected'}
    onClick={() => void prepare(grant.actorSeat)}>
    <Eye size={16} />展示魔典
  </button>;
}
