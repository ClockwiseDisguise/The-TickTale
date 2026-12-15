import type { RoomTime } from '../roomTime';
import type { RoomEntry } from '../../../shared/types';
import type { Command, RoomSnapshot } from '../model';
import type { BeginSelection } from '../selection/types';

export type SendCommand = (command: Command) => boolean;
export type AskConfirm = (title: string, body: string, action: () => void) => void;

export interface PanelProps {
  room: RoomEntry;
  snapshot: RoomSnapshot;
  send: SendCommand;
  begin: BeginSelection;
  now: RoomTime;
}
