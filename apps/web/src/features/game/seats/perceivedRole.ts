/** 开局可选“自以为是”角色的身份：其设置项显示在座位环右上角，而不是对局设置面板。 */
export function isPerceivedRole(roleId?: string) {
  return roleId === 'Drunk' || roleId === 'Lunatic';
}

/** Role choices edited through the existing seat-corner control. */
export function hasSeatRoleChoice(roleId?: string) {
  return isPerceivedRole(roleId) || roleId === 'Alchemist';
}
