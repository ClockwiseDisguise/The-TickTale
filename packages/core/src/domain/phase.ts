/**
 * The two alternating halves of the round; a game opens at night. Finer
 * transitions (dusk, dawn) and the invariants between phases belong to the
 * engine's phase machine, not here.
 */
export type Phase = 'night' | 'day';
