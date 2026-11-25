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
backup="$deploy_home/backup/data-deploy-$id.tgz"
drain="$root/.data/.release-drain"
verification="$root/.data/.release-verify"
release_url='http://127.0.0.1:8787/api/health?release=1'
public_url=${TICKTALE_PUBLIC_URL:-https://ticktale.online}
exec 9>"$deploy_home/.ticktale-deploy.lock"
flock -x 9
owns_transaction() { [ -f "$owner" ] && [ "$(cat "$owner")" = "$id" ]; }
release_transaction() { if owns_transaction; then rm -- "$owner"; fi; }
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
wait_for_drain() {
  for attempt in $(seq 1 60); do
    if release_status > "$state/drain.json" && node -e 'const r=JSON.parse(require("node:fs").readFileSync(0,"utf8")).release; process.exit(r?.schema===1 && r.draining===true && r.drained===true && r.active?.ordinary===0 && r.active?.simulator===0 ? 0 : 1)' < "$state/drain.json"; then
      cat "$state/drain.json"
      return 0
    fi
    sleep 2
  done
  echo '尚有进行中的对局或当前服务无法证明已排空。' >&2
  return 1
}
verify_running_pair() {
  local digest file
  for file in release.json index.html; do
    if [ "$file" = release.json ] && [ ! -f "$web/$file" ]; then continue; fi
    digest=$(node -e 'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' "$web/$file")
    curl -fsSL --compressed --max-time 15 -H 'Cache-Control: no-cache' "${public_url%/}/$file?ticktale=$id-$digest" | cmp - "$web/$file"
  done
  release_status | node -e 'const fs=require("node:fs"), r=JSON.parse(fs.readFileSync(0,"utf8")).release, file=process.argv[1], expected=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):null; if(r?.schema!==1 || r.draining!==true || r.verifying!==JSON.parse(process.argv[2]) || !require("node:util").isDeepStrictEqual(r.build,expected)) process.exit(1)' "$root/apps/server/release.json" "$1"
}
verify_previous_release() {
  # The previous tree owns its format. Never convert it into a candidate stamp.
  if [ -e "$root/apps/server/release.json" ] || [ -e "$web/release.json" ]; then
    cmp "$root/apps/server/release.json" "$web/release.json"
    local revision
    revision=$(node -p 'require(process.argv[1]).revision' "$root/apps/server/release.json")
    node "$root/scripts/ai-release.mjs" verify "$revision" "$web"
  fi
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
    verify_previous_release
  fi
  if [ -f "$state/was-running" ]; then
    if [ -f "$state/prepared" ]; then
      begin_verification
    fi
    sudo systemctl start ticktale
    health
    if [ -f "$state/prepared" ]; then verify_running_pair true; fi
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
    for cmd in rsync systemctl curl tar flock node cmp; do command -v "$cmd" >/dev/null; done
    avail=$(df --output=avail -k "$deploy_home" | tail -1 | tr -d ' ')
    test "$avail" -ge 1048576
    if [ -e "$owner" ]; then echo "另一次部署尚未结束：$(cat "$owner")" >&2; exit 1; fi
    service_state=$(sudo -n systemctl show --property=ActiveState --value ticktale)
    case "$service_state" in active|inactive) ;; *) echo '服务状态异常' >&2; exit 1 ;; esac
    test -d "$root" && test -d "$web"
    verify_previous_release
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
    if [ "$service_state" = active ]; then
      wait_for_drain
      verify_running_pair false
    fi
    # Keep one previous code/web pair. A snapshot must survive in-place writes.
    mkdir -p -m 700 "$pair" "$before" "$web_before"
    rsync -ac --delete --exclude '.data/' "$root/" "$before/"
    rsync -ac --delete "$web/" "$web_before/"
    printf '%s\n' "$id" > "$pair/deployment-id"
    sudo systemctl stop ticktale
    (umask 077; tar czf "$backup" -C "$root" .data)
    tar tzf "$backup" >/dev/null
    touch "$state/prepared"
    ;;
  apply)
    owns_transaction
    test -f "$state/prepared"
    # Only the candidate must use the current contract; never upgrade its stamp in place.
    node -e '
      const s=require(process.argv[1]);
      const fields=["revision","serverSha256","webSha256","knowledgeSha256","playerBundleSha256","playerProtocol"];
      if(Object.keys(s).length!==fields.length || s.playerProtocol!=="player-turn-v4"
        || s.revision!==process.argv[2] || !/^[a-f0-9]{40}$/.test(s.revision)
        || fields.slice(1,-1).some(key=>typeof s[key]!=="string" || !/^[a-f0-9]{64}$/.test(s[key]))) process.exit(1);
    ' "$root/apps/server/release.json" "$3"
    node "$root/scripts/ai-release.mjs" verify "$3" "$web"
    begin_verification
    sudo systemctl start ticktale
    health
    verify_running_pair true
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
