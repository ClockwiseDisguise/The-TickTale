export function InvitationTimestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{new Date(value).toLocaleString('zh-CN')}</time>;
}
export function invitationPerson(profile: { username: string; displayName: string } | null | undefined) {
  return profile ? `${profile.displayName}（@${profile.username}）` : '账号已注销或不可用';
}
