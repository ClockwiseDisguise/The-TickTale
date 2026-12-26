import { publicRoleDescription } from '@ticktale/content/roles';
import type { PlayerContext, StrategyPush } from '@ticktale/llm/player';

const informationRoles = new Set(['undertaker', 'empath', 'fortuneteller', 'dreamer', 'savant',
  'flowergirl', 'towncrier', 'chambermaid', 'gambler', 'investigator', 'oracle']);

export function openNominationPriority(role: string | null | undefined, mentioned: boolean, push?: StrategyPush) {
  return push ? 0 : mentioned || informationRoles.has(role ?? '') ? 1 : 2;
}

type Visible = Pick<PlayerContext, 'day' | 'self' | 'board' | 'publicChat'>;
export interface NominationCase {
  priority: number;
  conflicts: string[];
}

// Restrict the invitation to reconsider, never the engine's list of legal choices.
export function challengeOnBlock({ day, self, board, publicChat }: Visible, onBlock: number,
  candidates: readonly number[], script: readonly string[], push?: StrategyPush): NominationCase | undefined {
  const recognized = self.recognition;
  const rescue = self.alignment === 'evil' && recognized && (
    recognized.minions.includes(onBlock) ||
    ('demons' in recognized ? recognized.demons.includes(onBlock) : recognized.demon === onBlock)
  );
  const legal = (seat: number) => seat !== onBlock && candidates.includes(seat)
    && board.some(row => row.seat === seat && row.alive && !row.wasNominatedToday);
  const target = push?.day === day && legal(push.target) ? push.target : undefined;
  const roles = script.flatMap(id => publicRoleDescription(id)?.name ?? []);
  const claims = new Map<number, string>();
  const tests = new Set<number>();
  let supported = false;
  for (const row of publicChat) {
    if (row.day !== day || typeof row.from !== 'number') continue;
    const text = row.text.normalize('NFKC').replace(/\s+/gu, '');
    const claim = text.match(/我(?:也|才|就)?(?:是|认|跳|报|明跳|自称)(?:真|个)?(.+)/u)?.[1];
    if (claim) {
      const name = roles.find(role => claim.startsWith(role));
      if (name) claims.set(row.from, name);
      if (name === '贞洁者') {
        const invitation = text.match(/(?<!\d)(\d+)号(?:来|可以|请)?(?:提名?|测|验)我/u);
        if (Number(invitation?.[1]) === self.seat) tests.add(row.from);
      }
    }
    if (row.from === self.seat) {
      const test = text.match(/(?:我来|我愿意|我可以|让我|我想)(?:提名?|测|验)(\d+)号/u);
      if (test) tests.add(Number(test[1]));
    } else if (target !== undefined && row.from !== target) {
      // An explicit call for the same target counts. A bare mention or a negation does not.
      for (const statement of text.split(/[，,。；;！!]/u)) {
        if (/不|别|没|反对|[？?]/u.test(statement)) continue;
        const support = /(?:怀疑|推|提名?|改投|想投|出)(\d+)号/u.exec(statement)
          ?? /(?<!\d)(\d+)号(?:很|最|更)?(?:可疑|有问题|像恶魔)/u.exec(statement);
        if (Number(support?.[1]) === target) supported = true;
      }
    }
  }
  const conflicts: string[] = [];
  for (const [seat, role] of claims) {
    if (seat === self.seat || !legal(seat)) continue;
    if (claims.get(self.seat) === role) conflicts.push(`${seat}:${role}`);
    if (role !== '贞洁者' || (!tests.has(seat) && target !== seat)) continue;
    const flags = board.find(row => row.seat === seat)?.publicFlags;
    if (!flags?.includes('nominated_before') && !flags?.includes('immediate_execution_on_nomination')) {
      conflicts.push(`test:${seat}`);
    }
  }
  if (self.seat === onBlock) return { priority: 0, conflicts };
  if (rescue) return { priority: 1, conflicts };
  if (conflicts.length || supported) return { priority: 2, conflicts };
}
