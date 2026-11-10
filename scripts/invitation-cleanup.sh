#!/usr/bin/env bash
set -euo pipefail
root=/home/admin/ticktale
scratch=/home/admin/.ticktale-maintenance
before=/home/admin/ticktale.cleanup-before
web=/srv/ticktale/apps/web/dist
web_before=/srv/ticktale/apps/web/dist.cleanup-before
backup=/home/admin/backup/data-before-invitation-cleanup.tgz
clean=/home/admin/backup/data-clean-invitation-20261111.tgz
# Finalize removes scratch; late recovery after successful finalization is a no-op.
if [ "${1:-}" = rollback ] && [ ! -d "$scratch" ]; then exit 0; fi
test "$(realpath "$root")" = "$root"
test "$(realpath "$scratch")" = "$scratch"
test "$(realpath "$web")" = "$web"
if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh"; fi
command -v node >/dev/null
# Serialize a lost-acknowledgment recovery against a still-running preparation.
exec 9>/home/admin/.ticktale-maintenance.lock
flock -x 9

health() {
  for attempt in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8787/api/health; then return 0; fi
    sleep 2
  done
  return 1
}
discard_partial_prepare() {
  sudo systemctl start ticktale
  health
  rm -rf -- "$before" "$web_before" "$backup"
  rm -f -- "$scratch/preparing"
}
case "${1:-}" in
  prepare)
    test ! -e "$scratch/preparing"
    test ! -e "$scratch/prepared"
    test ! -e "$scratch/applied"
    test ! -e "$before"
    test ! -e "$web_before"
    test ! -e "$backup"
    test ! -e "$clean"
    pid=$(systemctl show ticktale -p MainPID --value)
    node "$scratch/invitation-inventory.mjs" locate "$pid"
    touch "$scratch/preparing"
    trap 'status=$?; if [ "$status" != 0 ] && [ ! -f "$scratch/prepared" ]; then discard_partial_prepare; fi' EXIT
    trap 'exit 1' HUP INT TERM
    cp -al "$root" "$before"
    rm -rf -- "$before/.data"
    cp -al "$web" "$web_before"
    sudo systemctl stop ticktale
    tar czf "$backup" -C "$root" .data
    tar tzf "$backup" >/dev/null
    touch "$scratch/prepared"
    rm -f -- "$scratch/preparing"
    echo 'CONSISTENT_BACKUP_READY_SERVICE_STOPPED'
    ;;
  apply)
    test -f "$scratch/prepared"
    test "$(systemctl show ticktale -p MainPID --value)" = 0
    node "$scratch/invitation-cleanup.mjs"
    tar czf "$clean" -C "$root" .data
    mkdir "$scratch/backup-check"
    tar xzf "$clean" -C "$scratch/backup-check"
    node "$scratch/invitation-cleanup.mjs" verify-backup
    rm -rf -- "$scratch/backup-check"
    sudo systemctl start ticktale
    health
    for route in /api/admin/registration-invitations /api/auth/registration-invitations/inspect; do
      code=$(curl -sS -X POST -H 'Content-Type: application/json' -d '{}' -o /dev/null -w '%{http_code}' "http://127.0.0.1:8787$route")
      test "$code" = 404
    done
    touch "$scratch/applied"
    echo 'CLEAN_DATABASE_AND_APPLICATION_VERIFIED'
    ;;
  rollback)
    # Recovery can run before prepare starts, during preparation, or after success.
    if [ -f "$scratch/applied" ]; then health; exit 0; fi
    if [ ! -f "$scratch/prepared" ]; then
      if [ -f "$scratch/preparing" ]; then discard_partial_prepare; fi
      exit 0
    fi
    test -d "$before"
    test -d "$web_before"
    test -f "$backup"
    tar tzf "$backup" >/dev/null
    sudo systemctl stop ticktale
    rsync -a --delete --exclude '.data/' "$before/" "$root/"
    rsync -a --delete "$web_before/" "$web/"
    rm -rf -- /home/admin/ticktale/.data
    tar xzf "$backup" -C "$root"
    test -d "$root/.data/ticktale"
    sudo systemctl start ticktale
    health
    # A verified rollback releases its partial artifacts so prepare can be retried.
    rm -rf -- "$before" "$web_before" "$backup" "$clean" "$scratch/backup-check" "$scratch/original-database"
    rm -f -- "$scratch/prepared" "$scratch/preparing" "$scratch/cleanup-report.json"
    echo 'PAIRED_CODE_AND_DATABASE_ROLLBACK_VERIFIED'
    ;;
  finalize)
    test -f "$scratch/cleanup-report.json"
    test -s "$clean"
    health
    matches=$(find "$root/apps" "$root/packages" "$root/docs" "$web" -type f -not -path '*/node_modules/*' -not -path '*/.data/*' -print0 | xargs -0 grep -IlE 'registration_token_hash|registration_invitation_id|createRegistrationInvitationService|hashInvitationToken|auth-invitation' || true)
    if [ -n "$matches" ]; then
      printf 'Unexpected compatibility implementation remains:\n%s\n' "$matches"; exit 1
    fi
    # Only named deployment snapshots and database archives are in cleanup scope.
    for path in /home/admin/ticktale.prev /home/admin/ticktale.broken /home/admin/ticktale.cleanup-before /srv/ticktale/apps/web/dist.prev /srv/ticktale/apps/web/dist.cleanup-before /home/admin/ticktale/.deploy-backups; do
      if [ -e "$path" ]; then
        test "$(realpath "$path")" = "$path"
        rm -rf -- "$path"
        printf 'REMOVED %s\n' "$path"
      fi
    done
    find /home/admin/backup -maxdepth 1 -type f -name 'data-*.tgz' ! -name 'data-clean-invitation-20261111.tgz' -print -delete
    test "$(find /home/admin/backup -maxdepth 1 -type f -name 'data-*.tgz' | wc -l)" = 1
    cat "$scratch/cleanup-report.json"
    rm -rf -- /home/admin/.ticktale-maintenance
    echo 'OLD_DEPLOYMENTS_AND_DATABASE_BACKUPS_REMOVED'
    ;;
  *) echo 'Expected prepare, apply, rollback or finalize' >&2; exit 1 ;;
esac
