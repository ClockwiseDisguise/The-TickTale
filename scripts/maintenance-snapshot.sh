#!/usr/bin/env bash
# Optional, advisory only. The caller holds a private state directory across restarts.
set -euo pipefail
dir=${TICKTALE_MAINTENANCE_DIR:-/srv/ticktale/maintenance}
state=$2
file="$dir/maintenance.json"
owner="$state/maintenance-owner"
[[ -d "$dir" && -w "$dir" ]] || exit 0
umask 077
exec 8>"$dir/.maintenance.lock"
flock -n 8
case "$1" in
  publish)
    # Never overwrite an unexpired hold, including a manually supplied snapshot.
    if [[ -e "$file" ]]; then
      node -e '
        let expiresAt;
        try { ({ expiresAt } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))); }
        catch { process.exit(1); }
        if (!Number.isSafeInteger(expiresAt) || expiresAt > Date.now()) process.exit(1);
      ' "$file" || exit 0
    fi
    tmp=$(mktemp "$dir/.maintenance.XXXXXXXX")
    trap 'rm -f -- "$tmp"' EXIT
    # No workspace dependencies: the running release can predate this API.
    curl -fsS --max-time 2 --max-filesize 1048576 "http://127.0.0.1:${3:-8787}/api/notices/maintenance" |
      node -e '
        let now, expiresAt, notices;
        try { ({ now, expiresAt, notices } = JSON.parse(require("node:fs").readFileSync(0, "utf8"))); }
        catch { process.exit(1); }
        if (!Array.isArray(notices)) process.exit(1);
        if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt) || expiresAt <= Math.max(now, Date.now())) process.exit(0);
        function publicPolicy(policy) {
          if (!policy) return;
          const { lobbyLeadMinutes, roomLeadMinutes, repeatMinutes, remindAtStart, recoveryHours } = policy;
          if ((lobbyLeadMinutes === null || Number.isSafeInteger(lobbyLeadMinutes))
              && Number.isSafeInteger(roomLeadMinutes) && Number.isSafeInteger(recoveryHours)
              && Array.isArray(repeatMinutes) && repeatMinutes.every(Number.isSafeInteger) && typeof remindAtStart === "boolean")
            return { lobbyLeadMinutes, roomLeadMinutes, repeatMinutes, remindAtStart, recoveryHours };
        }
        // Only public, already published maintenance fields belong in the static file.
        const items = notices.filter(n => n?.kind === "maintenance" && n.state === "published" && n.outcome === "planned"
          && [n.id, n.title, n.summary, n.body].every(value => typeof value === "string")
          && [n.startsAt, n.endsAt, n.revision, n.reminderRevision, n.updatedAt].every(Number.isSafeInteger)
          && Array.isArray(n.scopes) && n.scopes.every(scope => typeof scope === "string")
          && (n.publishAt === null || Number.isSafeInteger(n.publishAt) && n.publishAt <= now))
          .map(({ id, kind, title, summary, body, state, publishAt, startsAt, endsAt, scopes, outcome, revision, reminderRevision, updatedAt, reminderPolicy }) =>
            ({ id, kind, title, summary, body, state, publishAt, startsAt, endsAt, scopes, outcome, revision, reminderRevision, updatedAt,
              reminderPolicy: publicPolicy(reminderPolicy) }));
        if (items.length) process.stdout.write(JSON.stringify({ now, expiresAt, notices: items }));
      ' > "$tmp"
    [[ -s "$tmp" ]] || exit 0
    chmod 644 "$tmp"
    stat -c '%d:%i:%y' "$tmp" > "$owner"
    mv -T -- "$tmp" "$file"
    ;;
  clear)
    # A replaced or edited file belongs to its new publisher.
    if [[ -f "$owner" && -f "$file" && "$(cat "$owner")" = "$(stat -c '%d:%i:%y' "$file")" ]]; then
      rm -- "$file"
    fi
    ;;
  *) exit 1 ;;
esac
