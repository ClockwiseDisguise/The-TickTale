#!/usr/bin/env bash
set -euo pipefail
id=$2
[[ "$id" =~ ^[0-9]+-[0-9]+$ ]]
deploy_home=${TICKTALE_DEPLOY_HOME:-/home/admin}
root="$deploy_home/ticktale"
web=${TICKTALE_DEPLOY_WEB:-/srv/ticktale/apps/web/dist}
state="$deploy_home/.ticktale-deploy-$id"
owner="$deploy_home/.ticktale-deploy-owner"
pair="$deploy_home/backup/ticktale-previous-release"
before="$pair/server"
web_before="$pair/web"
# Use the same optional helper before and after rsync, including on rollback.
snapshot="$before/scripts/maintenance-snapshot.sh"
backup="$deploy_home/backup/data-deploy-$id.tgz"
drain="$root/.data/.release-drain"
verification="$root/.data/.release-verify"
release_url='http://127.0.0.1:8787/api/health?release=1'
exec 9>"$deploy_home/.ticktale-deploy.lock"
flock -x 9
owns_transaction() { [ -f "$owner" ] && [ "$(cat "$owner")" = "$id" ]; }
release_transaction() {
  if owns_transaction; then
    if [ -f "$state/maintenance-owner" ]; then
      bash "$snapshot" clear "$state" || echo '维护快照清理失败，请检查静态目录。' >&2
    fi
    rm -- "$owner"
  fi
}
health() {
  for attempt in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8787/api/health >/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}
release_status() { curl -fsS --max-time 3 "$release_url"; }
open_admission() {
  if [ -f "$state/owned-drain" ] && [ -f "$drain" ] && [ "$(cat "$drain")" = "$id" ]; then
    rm -- "$drain"
  fi
}
begin_verification() {
  (set -C; printf '%s\n' "$id" > "$verification")
}
finish_verification() {
  if [ -f "$verification" ] && [ "$(cat "$verification")" = "$id" ]; then rm -- "$verification"; fi
}
verify_candidate_stamp() {
  local revision=$1
  cmp -s "$root/apps/server/release.json" "$web/release.json"
  node -e '
    const s = require(process.argv[1]);
    if (s.revision !== process.argv[2] || !/^[a-f0-9]{40}$/.test(s.revision)) process.exit(1);
  ' "$root/apps/server/release.json" "$revision"
}
verify_running_release() {
  release_status | node -e '
    const fs = require("node:fs");
    const r = JSON.parse(fs.readFileSync(0, "utf8")).release;
    const expected = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    if (r?.schema !== 1 || r.draining !== true || r.verifying !== true || !require("node:util").isDeepStrictEqual(r.build, expected)) {
      process.exit(1);
    }
  ' "$root/apps/server/release.json"
}
same_tree() {
  local source=$1 target=$2 differences
  shift 2
  differences=$(rsync -rcnil --delete "$@" "$source/" "$target/") || return 1
  test -z "$differences"
}
recover() {
  # Hold ownership across SSH commands, including the gap during both syncs.
  [ -d "$state" ] && owns_transaction || return 0
  if [ -f "$state/committed" ]; then
    open_admission
    finish_verification
    release_transaction
    return 0
  fi
  if [ -f "$state/prepared" ]; then
    test "$(cat "$pair/deployment-id")" = "$id"
    test -d "$before"
    test -d "$web_before"
    tar tzf "$backup" >/dev/null
    sudo systemctl stop ticktale
    rsync -ac --delete --exclude '.data/' "$before/" "$root/"
    rsync -ac --delete "$web_before/" "$web/"
    rm -rf -- "$root/.data"
    tar xzf "$backup" -C "$root"
    if [ -f "$state/had-database" ]; then test -d "$root/.data/ticktale"; fi
    same_tree "$before" "$root" --exclude '.data/'
    same_tree "$web_before" "$web"
  fi
  if [ -f "$state/was-running" ]; then
    sudo systemctl start ticktale
    health
  fi
  open_admission
  finish_verification
  if [ -f "$state/created-data" ]; then rmdir -- "$root/.data"; fi
  release_transaction
  rm -rf -- "$state"
  echo PAIRED_ROLLBACK_OR_UNCHANGED_SERVICE_VERIFIED
}
case "$1" in
  prepare)
    if [ -e "$owner" ]; then echo "另一次部署尚未结束：$(cat "$owner")" >&2; exit 1; fi
    service_state=$(sudo -n systemctl show --property=ActiveState --value ticktale)
    case "$service_state" in active|inactive) ;; *) echo '服务状态异常' >&2; exit 1 ;; esac
    test -d "$root" && test -d "$web"
    test ! -e "$state"
    test ! -e "$backup"
    test ! -e "$verification"
    mkdir -p "$deploy_home/backup"
    mkdir -m 700 "$state"
    printf '%s\n' "$id" > "$owner"
    trap 'status=$?; if [ "$status" != 0 ]; then recover; fi' EXIT
    trap 'exit 1' HUP INT TERM
    if [ "$service_state" = active ]; then touch "$state/was-running"; fi
    if [ -d "$root/.data/ticktale" ]; then
      touch "$state/had-database"
    elif [ "$service_state" = active ]; then
      echo '运行实例缺少预期的本地数据库目录。' >&2
      exit 1
    fi
    if [ ! -d "$root/.data" ]; then
      mkdir "$root/.data"
      touch "$state/created-data"
    fi
    if [ ! -e "$drain" ]; then
      touch "$state/owned-drain"
      (set -C; printf '%s\n' "$id" > "$drain")
    fi
    # Keep one previous code/web pair. A snapshot must survive in-place writes.
    mkdir -p -m 700 "$pair" "$before" "$web_before"
    rsync -ac --delete --exclude '.data/' "$root/" "$before/"
    rsync -ac --delete "$web/" "$web_before/"
    printf '%s\n' "$id" > "$pair/deployment-id"
    if [ "$service_state" = active ] && [ -f "$snapshot" ]; then
      bash "$snapshot" publish "$state" || echo '未能保存维护快照，继续发布。' >&2
    fi
    sudo systemctl stop ticktale
    (umask 077; tar czf "$backup" -C "$root" .data)
    tar tzf "$backup" >/dev/null
    touch "$state/prepared"
    ;;
  apply)
    owns_transaction
    test -f "$state/prepared"
    verify_candidate_stamp "$3"
    begin_verification
    sudo systemctl start ticktale
    health
    verify_running_release
    # Lost SSH acknowledgment after success must not undo a good deployment.
    touch "$state/committed"
    open_admission
    finish_verification
    release_transaction
    echo DEPLOYMENT_HEALTH_VERIFIED
    ;;
  rollback) recover ;;
  *) exit 1 ;;
esac
