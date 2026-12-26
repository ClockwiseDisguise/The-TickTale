import { useEffect, useRef, type RefObject } from 'react';
import { notify } from '../../../shared/ui/useToast';
import { isStoryteller, remoteWriteBlocked, type Command, type GameAdapter, type RoomSnapshot } from '../model';

const localCommands = new Set<Command['type']>(['selectInformation', 'tick', 'loadHistory']);
const completingCommands = new Set<Command['type']>([
  'submitAction', 'answer', 'resolve', 'nominate', 'judgeMadness', 'storytellerKill', 'roleChoice', 'assignSeat',
  'slayerClaim', 'moonchildClaim', 'jugglerClaim', 'klutzClaim',
]);
const waitMessage = '请等待连接恢复或上一项操作完成。';

function bindCommand(command: Command, snapshot: RoomSnapshot): Command {
  switch (command.type) {
    case 'selectInformation':
    case 'submitAction':
    case 'resolve': {
      const active = isStoryteller(snapshot)
        ? snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status))
        : snapshot.myAction;
      return { ...command, actionId: command.actionId ?? active?.id };
    }
    case 'vote':
      return {
        ...command,
        voterId: command.voterId ?? snapshot.selfSeatId,
        voteTargetId: command.voteTargetId ?? snapshot.nomination?.targetId,
      };
    default:
      return command;
  }
}

function reportError(error: unknown) {
  notify(error instanceof Error ? error.message : '操作失败，请重试', 'error');
}

export type DepartureState = 'idle' | 'pending' | 'done';

interface Options {
  adapter: GameAdapter;
  active: boolean;
  draftNotices: RoomSnapshot['draftNotices'];
  departure: RefObject<DepartureState>;
  finishDeparture(): void;
  finishSelection(): void;
  onDistributed(): void;
}

export function useRoomCommands({ adapter, active, draftNotices, departure, finishDeparture, finishSelection, onDistributed }: Options) {
  const announcedDraftNotices = useRef<Map<string, number> | undefined>(undefined);
  useEffect(() => {
    // 适配器只保留当前决策的提示，决策移除后也应释放对应版本。
    const previous = announcedDraftNotices.current;
    if (!draftNotices?.length) { announcedDraftNotices.current = undefined; return; }
    const versions = new Map<string, number>();
    for (const { actionId, version, message } of draftNotices) {
      versions.set(actionId, version);
      if (active && previous?.get(actionId) !== version) notify(message, 'info');
    }
    announcedDraftNotices.current = versions;
  }, [draftNotices, active]);

  const pendingWrite = useRef(false);
  function writeBlocked(snapshot: RoomSnapshot) {
    return remoteWriteBlocked(snapshot) || pendingWrite.current || departure.current !== 'idle';
  }

  function send(command: Command, onSuccess?: () => void) {
    try {
      // 确认弹窗和选择器可能跨越多次快照更新，提交时重新检查连接与占用状态。
      const snapshot = adapter.getSnapshot();
      // 上一项操作可能正等待玩家或 AI。中止不依赖其完成，仍须避免重复离房。
      if (command.type === 'abortRoom') {
        if (snapshot.network.connection !== 'connected' || departure.current !== 'idle') throw new Error(waitMessage);
        void depart(command);
        return true;
      }
      const local = localCommands.has(command.type);
      if (!local && writeBlocked(snapshot)) throw new Error(waitMessage);
      const result = adapter.dispatch(bindCommand(command, snapshot));
      if (('intentId' in command && command.intentId) || completingCommands.has(command.type)) finishSelection();
      if (result && typeof result.then === 'function') {
        if (!local) pendingWrite.current = true;
        void result.then(() => {
          onSuccess?.();
          if (command.type === 'distribute') onDistributed();
        }).catch(reportError).finally(() => { if (!local) pendingWrite.current = false; });
      } else {
        onSuccess?.();
      }
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
  }

  function departureFailed(error: unknown) {
    // room.removed 可能先于请求响应到达，连接关闭时已完成离房。
    if (departure.current === 'done') return;
    departure.current = 'idle';
    reportError(error);
  }

  async function depart(command: Extract<Command, { type: 'leave' | 'abortRoom' }>) {
    departure.current = 'pending';
    try {
      await adapter.dispatch(command);
      finishDeparture();
    } catch (error) {
      departureFailed(error);
    }
  }

  function leaveRoom() {
    if (writeBlocked(adapter.getSnapshot())) { notify(waitMessage, 'info'); return; }
    return depart({ type: 'leave' });
  }

  return { send, leaveRoom };
}
