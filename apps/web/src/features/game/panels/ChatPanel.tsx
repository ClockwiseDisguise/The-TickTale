import { MessageCircle } from 'lucide-react';
import { EmptyState } from '../../../shared/ui/EmptyState';
import type { PanelProps } from './types';

export function ChatPanel(_props: PanelProps) {
  return <div className="game-panel-body"><EmptyState title="聊天暂不可用" description="当前服务尚未提供聊天，请使用同伴约定的语音方式交流。" icon={<MessageCircle size={26} />} /></div>;
}
