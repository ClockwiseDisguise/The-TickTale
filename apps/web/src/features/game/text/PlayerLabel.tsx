import { playerName } from './playerName';

export function PlayerLabel({ name, seat }: { name: string; seat?: number | null }) {
  return <>{seat != null && <><span className="game-text game-text--seat">{playerName(seat)}</span>{' '}</>}{name}</>;
}
