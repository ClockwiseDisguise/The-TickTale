import { ROLES } from '../../../shared/roles/catalog';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { isStoryteller, type NightAction, type RoomSnapshot, type SecretSeat } from '../model';

const normalize = (id?: string) => (id ?? '').replaceAll('-', '').toLowerCase();
const NON_ABILITY_NOTICES = new Set([
  'identity', 'alignment', 'evilRecognition', 'teamRecognition', 'demonBluffs',
  'madness', 'kingKnown', 'nightwatchmanKnown', 'lunaticChoice', 'abilityState', 'preacherChosen', 'permanentCaretaker', 'abilityGrant',
]);
const ABILITY_GAINING_ROLES = new Set(['philosopher', 'amnesiac', 'alchemist', 'hermit', 'pixie', 'cannibal', 'bianlianshi']);

export interface AbilityOwnership {
  /** Role displayed on card header and queue tab (always the original role when using a gained ability). */
  headerRoleId: string;
  /** Set only when the actor is exercising another role's ability different from their original role. */
  usingAbilityRoleId?: string;
  /** A perceived identity is never a borrowed ability. Storyteller only. */
  perceivedRoleId?: string;
}

export const isPerceivedOwner = (roleId?: string) => ['drunk', 'marionette'].includes(normalize(roleId));

function canUseExtraAbility(ownerRoleId: string, abilityRoleId: string, knownExtraRoles?: readonly string[]): boolean {
  const normAbility = normalize(abilityRoleId);
  if (knownExtraRoles?.some(id => normalize(id) === normAbility)) return true;
  const normOwner = normalize(ownerRoleId);
  if (ABILITY_GAINING_ROLES.has(normOwner)) return true;
  const owner = roomRoleById(ownerRoleId);
  const ability = roomRoleById(abilityRoleId);
  if (normOwner === 'lunatic' && ability?.category === 'demon') return true;
  return owner?.category === 'demon' && (ability?.category === 'townsfolk' || ability?.category === 'outsider');
}

export function resolveOwnerRoleId(
  action: NightAction,
  secretSeats?: readonly SecretSeat[],
  selfRoleId?: string,
  knownExtraRoles?: readonly string[],
): string | undefined {
  if (!action.roleId || action.roleId.startsWith('__') || action.grantedByOther) return undefined;
  if (action.information && (!action.information.sourceRoleId || action.information.sourceLabel || NON_ABILITY_NOTICES.has(action.information.messageType))) return undefined;
  if (!roomRoleById(action.roleId)) return undefined;
  const ownerRoleId = action.ownerRoleId ?? (secretSeats
    ? secretSeats.find(seat => seat.id === action.actorId)?.trueRole
    : selfRoleId);
  if (!ownerRoleId || !roomRoleById(ownerRoleId) || normalize(ownerRoleId) === normalize(action.roleId)) return undefined;
  if (secretSeats && isPerceivedOwner(ownerRoleId)) return ownerRoleId;
  if (!canUseExtraAbility(ownerRoleId, action.roleId, knownExtraRoles)) return undefined;
  return ownerRoleId;
}

export function resolveAbilityOwnership(action: NightAction, snapshot: RoomSnapshot): AbilityOwnership {
  const eventId = action.eventId ?? action.information?.eventId;
  const event = !action.ownerRoleId && eventId ? snapshot.journal.find(entry => entry.id === eventId) : undefined;
  const identity = event && snapshot.journal.findLast(entry => entry.seq <= event.seq && entry.event.type === 'information.received'
    && String(entry.event.recipientSeat) === action.actorId && entry.event.actualMessage.type === 'identity');
  const historicalRoleId = identity?.event.type === 'information.received' && identity.event.actualMessage.type === 'identity'
    ? identity.event.actualMessage.role : undefined;
  const historicalRole = historicalRoleId ? ROLES.find(role => normalize(role.id) === normalize(historicalRoleId))?.id : undefined;
  const knownExtraRoles = isStoryteller(snapshot)
    ? undefined
    : [...(snapshot.myRole?.abilityRoleIds ?? []), ...(snapshot.myRole?.abilityRoleId ? [snapshot.myRole.abilityRoleId] : [])];
  const ownerRoleId = resolveOwnerRoleId(
    historicalRole && !isStoryteller(snapshot) ? { ...action, ownerRoleId: historicalRole } : action,
    isStoryteller(snapshot) ? snapshot.secretSeats : undefined,
    isStoryteller(snapshot) ? undefined : snapshot.myRole?.roleId,
    knownExtraRoles,
  );
  if (!ownerRoleId) return { headerRoleId: action.roleId };
  return {
    headerRoleId: ownerRoleId,
    ...(isPerceivedOwner(ownerRoleId) && isStoryteller(snapshot)
      ? { perceivedRoleId: action.roleId } : { usingAbilityRoleId: roomRoleById(action.roleId)?.id ?? action.roleId }),
  };
}
