/** Abilities with an explicit continuing effect, registration, or decision after death. */
export function continuesAfterDeath(role: string): boolean {
  return ['recluse', 'sweetheart', 'klutz', 'saint', 'moonchild', 'barber', 'puzzlemaster',
    'plaguedoctor', 'heretic', 'politician', 'banshee', 'hatter'].includes(role);
}
