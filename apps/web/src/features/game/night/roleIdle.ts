import { publicRoleDescription } from '@ticktale/content/roles';
import { presentationForRole } from '../actions/rolePresentation';

const laterNights = new Set(['Monk', 'Innkeeper', 'Exorcist', 'Gambler', 'Professor', 'Acrobat', 'Lycanthrope', 'Pithag', 'Assassin']);

/** Only predictable choices of the displayed role warrant a reminder. A conditional trigger supplies its own card. */
function expectsChoice(id: string, night: number): boolean {
  const role = publicRoleDescription(id);
  if (!role || presentationForRole(id)?.path !== 'active') return false;
  switch (role.id) {
    case 'Ravenkeeper': case 'Godfather': case 'Zombuul': case 'Legion': return false;
    case 'Ogre': case 'Widow': return night === 1;
    case 'Summoner': return night === 2 || night === 3;
    case 'Lleech': case 'Pukka': return true;
    default: return night > 1 || (role.category !== 'demon' && !laterNights.has(role.id));
  }
}

export function roleIdle(role: string, night: number, alive = true, extraRoles: string[] = [], remaining?: number): string {
  const ownChoice = remaining !== 0 && !(role === 'Philosopher' && extraRoles.length) && expectsChoice(role, night);
  return alive && (ownChoice || extraRoles.some(id => expectsChoice(id, night))) ? '轮到你时会提醒你。' : '今晚无需行动。';
}
