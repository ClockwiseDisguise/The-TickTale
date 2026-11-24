#!/usr/bin/env bash
# Offline exercise of the same prepare/apply/rollback helper sent by the workflow.
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
helper="$scripts/ai-release-remote.sh"
tmp=$(mktemp -d)
trap 'chmod -R u+w "$tmp"; rm -rf -- "$tmp"' EXIT
export TICKTALE_DEPLOY_HOME="$tmp/home" TICKTALE_DEPLOY_WEB="$tmp/site/dist"
export FIXTURE="$tmp"
root="$TICKTALE_DEPLOY_HOME/ticktale"
web="$TICKTALE_DEPLOY_WEB"
drain="$root/.data/.release-drain"
old=$(printf a%.0s {1..40})
candidate=$(printf b%.0s {1..40})
mkdir -p "$root/.data/ticktale" "$web" "$root/apps/web/dist" "$root/scripts" \
  "$root/apps/server/src/application/ai-player/presets" "$root/packages/characters/src/knowledge" \
  "$root/packages/persistence/src" "$root/packages/persistence/migrations"
printf '%s\n' original > "$root/.data/ticktale/record"
for file in package.json apps/server/package.json packages/{characters,persistence}/package.json \
  packages/characters/src/knowledge/manifest.json apps/server/src/application/ai-player/presets/manifest.json; do
  echo '{}' > "$root/$file"
done
echo pinned > "$root/pnpm-lock.yaml"
cp "$scripts/ai-release.mjs" "$root/scripts/"
echo old > "$web/index.html"
cp "$web/index.html" "$root/apps/web/dist/index.html"
echo active > "$tmp/service"
echo legacy > "$tmp/capability"
echo 0 > "$tmp/games"
echo null > "$tmp/running-build"
chmod a-w "$(dirname "$web")"

# Only systemd, its health listener and the public web listener are simulated.
# All stamping, filesystem permissions, locking, rsync and tar operations are real.
sudo() { if [ "$1" = -n ]; then shift; fi; [ "$1" = systemctl ] || return 1; shift; systemctl "$@"; }
systemctl() {
  case "$1" in
    show) cat "$FIXTURE/service" ;;
    stop) echo stop >> "$FIXTURE/stops"; echo inactive > "$FIXTURE/service" ;;
    start)
      echo active > "$FIXTURE/service"
      if [ -f "$TICKTALE_DEPLOY_HOME/ticktale/apps/server/release.json" ]; then
        cp "$TICKTALE_DEPLOY_HOME/ticktale/apps/server/release.json" "$FIXTURE/running-build"
      else
        echo null > "$FIXTURE/running-build"
      fi ;;
    *) return 1 ;;
  esac
}
curl() {
  [ "$(cat "$FIXTURE/service")" = active ] || return 1
  case "${!#}" in
    */api/health) echo '{"ok":true}' ;;
    */api/health?release=1)
      if [ "$(cat "$FIXTURE/capability")" = legacy ] && [ "$(cat "$FIXTURE/running-build")" = null ]; then
        echo '{"ok":true}'; return
      fi
      local drain=false verify=false done=false count
      [ ! -f "$TICKTALE_DEPLOY_HOME/ticktale/.data/.release-drain" ] || drain=true
      [ ! -f "$TICKTALE_DEPLOY_HOME/ticktale/.data/.release-verify" ] || verify=true
      count=$(cat "$FIXTURE/games")
      if [ "$drain" = true ] && [ "$count" = 0 ]; then done=true; fi
      printf '{"ok":true,"release":{"schema":1,"build":%s,"draining":%s,"verifying":%s,"drained":%s,"active":{"ordinary":%d,"simulator":0}}}\n' \
        "$(cat "$FIXTURE/running-build")" "$drain" "$verify" "$done" "$count" ;;
    */release.json\?*) [ ! -f "$FIXTURE/fail-public" ] && cat "$TICKTALE_DEPLOY_WEB/release.json" ;;
    */index.html\?*) cat "$TICKTALE_DEPLOY_WEB/index.html" ;;
    *) return 1 ;;
  esac
}
sleep() { :; }
export -f sudo systemctl curl sleep
run() { bash "$helper" "$@"; }
reject() { if "$@"; then echo "Unexpected success: $*" >&2; exit 1; fi; }
candidate_files() {
  echo candidate > "$root/apps/web/dist/index.html"
  node "$root/scripts/ai-release.mjs" stamp "$candidate" >/dev/null
  rsync -a --delete "$root/apps/web/dist/" "$web/"
}
check_old() {
  [ "$(cat "$web/index.html")" = old ]
  [ "$(cat "$root/.data/ticktale/record")" = original ]
  [ ! -e "$drain" ]
  [ ! -e "$root/.data/.release-verify" ]
}

# A healthy unstamped build that can count rooms must not lose an active room.
echo monitored > "$tmp/capability"
echo 1 > "$tmp/games"
reject run prepare 10-1
[ ! -e "$tmp/stops" ]
check_old
echo 0 > "$tmp/games"

# Legacy bootstrap, read-only web parent, competing transaction and failed apply.
echo legacy > "$tmp/capability"
run prepare 11-1
reject run prepare 12-1
run rollback 12-1
[ "$(cat "$tmp/service")" = inactive ]
candidate_files
echo migrated > "$root/.data/ticktale/record"
touch "$tmp/fail-public"
reject run apply 11-1 "$candidate"
rm "$tmp/fail-public"
run rollback 11-1
check_old
[ "$(cat "$tmp/service")" = active ]
[ ! -e "$root/apps/server/release.json" ]
[ ! -e "$web/release.json" ]

# Successful first stamp followed by a normal versioned deploy and rollback.
run prepare 13-1
node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
rsync -a --delete "$root/apps/web/dist/" "$web/"
run apply 13-1 "$old"
run rollback 13-1
check_old
echo monitored > "$tmp/capability"
echo 1 > "$tmp/games"
reject run prepare 14-1
[ "$(cat "$tmp/service")" = active ]
check_old
echo 0 > "$tmp/games"
run prepare 15-1
candidate_files
echo migrated > "$root/.data/ticktale/record"
touch "$tmp/fail-public"
reject run apply 15-1 "$candidate"
rm "$tmp/fail-public"
run rollback 15-1
check_old
node "$root/scripts/ai-release.mjs" verify "$old" "$web" >/dev/null

# A previously stopped version stays stopped on failure. Preserve manual admission holds.
echo inactive > "$tmp/service"
echo manual > "$drain"
run prepare 16-1
candidate_files
run rollback 16-1
[ "$(cat "$tmp/service")" = inactive ]
[ "$(cat "$drain")" = manual ]
rm "$drain"
check_old
# A monitored first install with zero games exposes its drain receipt.
rm "$root/apps/server/release.json" "$web/release.json"
echo null > "$tmp/running-build"
echo active > "$tmp/service"
run prepare 17-1
node -e 'const r=require(process.argv[1]).release; if(r.drained!==true || r.build!==null) process.exit(1)' "$TICKTALE_DEPLOY_HOME/.ticktale-deploy-17-1/drain.json"
run rollback 17-1
check_old

# If only one side has a stamp, fail before stopping or overwriting the previous backup.
node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
num_stops=$(wc -l < "$tmp/stops")
reject run prepare 18-1
[ "$(wc -l < "$tmp/stops")" = "$num_stops" ]
[ "$(cat "$TICKTALE_DEPLOY_HOME/backup/ticktale-previous-release/deployment-id")" = 17-1 ]
rm "$root/apps/server/release.json"

# Preserve the absence of a database on a stopped, freshly provisioned development instance.
echo inactive > "$tmp/service"
mv "$root/.data" "$tmp/saved-data"
run prepare 19-1
candidate_files
mkdir -p "$root/.data/ticktale"
echo initialized > "$root/.data/ticktale/record"
run rollback 19-1
[ ! -e "$root/.data" ]
[ "$(cat "$tmp/service")" = inactive ]

echo 'Verified unstamped and versioned deployment, active-room draining, backup ownership, and database rollback.'
