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
  "$root/apps/server/src/application/ai-player/config" "$root/packages/content/src" "$root/packages/llm/src" \
  "$root/packages/characters/src" "$root/packages/persistence/src" "$root/packages/persistence/migrations"
printf '%s\n' original > "$root/.data/ticktale/record"
for file in package.json apps/server/package.json packages/{characters,llm,persistence}/package.json; do
  echo '{}' > "$root/$file"
done
echo pinned > "$root/pnpm-lock.yaml"
cp "$scripts/ai-release.mjs" "$root/scripts/"
cp "$scripts/../packages/content/package.json" "$root/packages/content/"
cp "$scripts/../packages/content/src/assets.mjs" "$root/packages/content/src/"
cp -r "$scripts/../packages/content/"{knowledge,role-strategies,personas,repository,manifest.json} "$root/packages/content/"
cp -r "$scripts/../packages/llm/content" "$root/packages/llm/"
cp "$scripts/../apps/server/src/application/ai-player/config/timing.json" "$root/apps/server/src/application/ai-player/config/"
echo old > "$web/index.html"
cp "$web/index.html" "$root/apps/web/dist/index.html"
echo active > "$tmp/service"
echo legacy > "$tmp/capability"
echo 0 > "$tmp/games"
echo 0 > "$tmp/physical"
echo null > "$tmp/running-build"
echo fixture-environment > "$root/.env"
artifact="$tmp/current-artifact"
mkdir "$artifact"
rsync -ac --exclude '.data/' --exclude '.env' "$root/" "$artifact/"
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
      if [ "$drain" = true ] && [ "$count" = 0 ] && [ "$(cat "$FIXTURE/physical")" = 0 ]; then done=true; fi
      printf '{"ok":true,"release":{"schema":1,"build":%s,"draining":%s,"verifying":%s,"drained":%s,"active":{"ordinary":%d,"simulator":0}}}\n' \
        "$(cat "$FIXTURE/running-build")" "$drain" "$verify" "$done" "$count" ;;
    */release.json\?*) [ ! -f "$FIXTURE/fail-public" ] && cat "$TICKTALE_DEPLOY_WEB/release.json" ;;
    */index.html\?*) [ ! -f "$FIXTURE/fail-public" ] && cat "$TICKTALE_DEPLOY_WEB/index.html" ;;
    *) return 1 ;;
  esac
}
sleep() { :; }
export -f sudo systemctl curl sleep
run() { bash "$helper" "$@"; }
reject() { if "$@"; then echo "Unexpected success: $*" >&2; exit 1; fi; }
candidate_files() {
  rsync -ac --delete --exclude '.data/' --exclude '.env' "$artifact/" "$root/"
  echo candidate > "$root/apps/web/dist/index.html"
  node "$root/scripts/ai-release.mjs" stamp "$candidate" >/dev/null
  # Different manifests can have identical sizes and mtimes after a fast copy.
  # Exercise this deterministically so quick-check copying cannot pass by timing.
  if [ -f "$web/release.json" ]; then
    touch -r "$root/apps/web/dist/release.json" "$web/release.json"
  fi
  rsync -ac --delete "$root/apps/web/dist/" "$web/"
}
check_old() {
  [ "$(cat "$web/index.html")" = old ]
  [ "$(cat "$root/.data/ticktale/record")" = original ]
  [ ! -e "$drain" ]
  [ ! -e "$root/.data/.release-verify" ]
  [ "$(cat "$root/.env")" = fixture-environment ]
}
legacy_files() {
  cp "$scripts/fixtures/ai-release-previous.mjs" "$root/scripts/ai-release.mjs"
  mkdir -p "$root/packages/characters/src/knowledge" "$root/apps/server/src/application/ai-player/presets"
  echo '{}' > "$root/packages/characters/src/knowledge/manifest.json"
  echo '{}' > "$root/apps/server/src/application/ai-player/presets/manifest.json"
  echo legacy-code > "$root/legacy-version"
  echo old > "$root/apps/web/dist/index.html"
  node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
  rsync -ac --delete "$root/apps/web/dist/" "$web/"
}

# A healthy unstamped build that can count rooms must not lose an active room.
echo monitored > "$tmp/capability"
echo 1 > "$tmp/games"
reject run prepare 10-1
[ ! -e "$tmp/stops" ]
check_old
echo 0 > "$tmp/games"

# Basic liveness cannot prove an active, unmonitored instance is drained.
echo legacy > "$tmp/capability"
reject run prepare 11-1
[ ! -e "$tmp/stops" ]
node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
rsync -ac --delete "$root/apps/web/dist/" "$web/"
cp "$web/release.json" "$tmp/running-build"
run prepare 12-1
reject run prepare 13-1
run rollback 13-1
[ "$(cat "$tmp/service")" = inactive ]
candidate_files
run apply 12-1 "$candidate"
run rollback 12-1
[ "$(cat "$tmp/service")" = active ]
node "$root/scripts/ai-release.mjs" verify "$candidate" "$web" >/dev/null
run prepare 13-1
echo old > "$root/apps/web/dist/index.html"
node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
rsync -ac --delete "$root/apps/web/dist/" "$web/"
run apply 13-1 "$old"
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
# A previous release is verified by its own verifier, without converting its stamp.
echo active > "$tmp/service"
legacy_files
systemctl start ticktale
cp "$web/release.json" "$tmp/legacy-stamp"
run prepare 17-1
candidate_files
echo migrated > "$root/.data/ticktale/record"
touch "$tmp/fail-public"
reject run apply 17-1 "$candidate"
rm "$tmp/fail-public"
run rollback 17-1
check_old
cmp "$tmp/legacy-stamp" "$root/apps/server/release.json"
cmp "$tmp/legacy-stamp" "$web/release.json"
[ "$(cat "$root/legacy-version")" = legacy-code ]
node "$root/scripts/ai-release.mjs" verify "$old" "$web" >/dev/null
rm "$web/release.json"
# If only one side has a stamp, fail before stopping or overwriting the previous backup.
node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
num_stops=$(wc -l < "$tmp/stops")
reject run prepare 18-1
[ "$(wc -l < "$tmp/stops")" = "$num_stops" ]
[ "$(cat "$TICKTALE_DEPLOY_HOME/backup/ticktale-previous-release/deployment-id")" = 17-1 ]
rm "$root/apps/server/release.json"
rm "$root/apps/web/dist/release.json"

# A nonempty, stopped and unstamped instance can upgrade without clearing its data.
echo inactive > "$tmp/service"
run prepare 19-1
candidate_files
echo migrated > "$root/.data/ticktale/record"
run rollback 19-1
[ "$(cat "$tmp/service")" = inactive ]
check_old
[ ! -e "$root/apps/server/release.json" ] && [ ! -e "$web/release.json" ]

# Preserve the absence of a database on a stopped, freshly provisioned instance.
mv "$root" "$tmp/candidate-root"
mkdir "$root"
find "$web" -mindepth 1 -delete
run prepare 20-1
candidate_files
mkdir -p "$root/.data/ticktale"
echo initialized > "$root/.data/ticktale/record"
run rollback 20-1
[ ! -e "$root/.data" ]
[ "$(cat "$tmp/service")" = inactive ]

# An active unstamped instance drains, upgrades and restores its exact old files.
rsync -ac "$tmp/candidate-root/" "$root/"
rsync -ac --delete "$root/apps/web/dist/" "$web/"
echo monitored > "$tmp/capability"
systemctl start ticktale
run prepare 21-1
candidate_files
echo migrated > "$root/.data/ticktale/record"
touch "$tmp/fail-public"
reject run apply 21-1 "$candidate"
rm "$tmp/fail-public"
run rollback 21-1
check_old
[ "$(cat "$tmp/service")" = active ]
[ ! -e "$root/apps/server/release.json" ] && [ ! -e "$web/release.json" ]
[ "$(cat "$root/legacy-version")" = legacy-code ]

# In-flight physical requests still prevent a stamped old instance from stopping.
legacy_files
systemctl start ticktale
echo 1 > "$tmp/physical"
num_stops=$(wc -l < "$tmp/stops")
reject run prepare 22-1
[ "$(wc -l < "$tmp/stops")" = "$num_stops" ]
check_old
echo 0 > "$tmp/physical"

# The same workflow transaction installs only the current candidate and keeps data/config.
run prepare 23-1
candidate_files
run apply 23-1 "$candidate"
node "$root/scripts/ai-release.mjs" verify "$candidate" "$web" >/dev/null
[ "$(cat "$root/.data/ticktale/record")" = original ]
[ "$(cat "$root/.env")" = fixture-environment ]
[ ! -e "$root/legacy-version" ]
[ ! -e "$drain" ] && [ ! -e "$root/.data/.release-verify" ]
node -e 'const s=require(process.argv[1]),p=require(process.argv[2]); if(s.playerProtocol!==p.protocolVersion || "presetsSha256" in s)process.exit(1)' "$root/apps/server/release.json" "$artifact/packages/llm/content/player/manifest.json"

# A damaged current stamp cannot be treated as an unstamped or old instance.
node -e 'const fs=require("node:fs"),p=process.argv[1],s=require(p);s.playerProtocol="obsolete";fs.writeFileSync(p,JSON.stringify(s))' "$root/apps/server/release.json"
cp "$root/apps/server/release.json" "$web/release.json"
num_stops=$(wc -l < "$tmp/stops")
reject run prepare 24-1
[ "$(wc -l < "$tmp/stops")" = "$num_stops" ]
[ ! -e "$TICKTALE_DEPLOY_HOME/.ticktale-deploy-owner" ]

# Old-format candidates are never accepted by apply, even though the previous release can be old.
node "$root/scripts/ai-release.mjs" stamp "$candidate" >/dev/null
rsync -ac --delete "$root/apps/web/dist/" "$web/"
systemctl start ticktale
run prepare 25-1
legacy_files
reject run apply 25-1 "$old"
run rollback 25-1
node "$root/scripts/ai-release.mjs" verify "$candidate" "$web" >/dev/null
[ "$(cat "$web/index.html")" = candidate ]
[ ! -e "$drain" ] && [ ! -e "$root/.data/.release-verify" ]

# Out-of-band previews invalidate the old Web release before stopping or rotating backups.
mkdir "$web/lobby-demo"
echo preview > "$web/lobby-demo/index.html"
echo preview > "$web/new-lobby.html"
num_stops=$(wc -l < "$tmp/stops")
reject run prepare 26-1
[ "$(wc -l < "$tmp/stops")" = "$num_stops" ]
[ ! -e "$TICKTALE_DEPLOY_HOME/.ticktale-deploy-owner" ]
# Hosting those same files outside the managed Web root restores the original stamp.
mkdir "$tmp/previews"
mv "$web/lobby-demo" "$web/new-lobby.html" "$tmp/previews/"
node "$root/scripts/ai-release.mjs" verify "$candidate" "$web" >/dev/null
run prepare 27-1
run rollback 27-1
[ "$(cat "$root/.data/ticktale/record")" = original ]
[ "$(cat "$web/index.html")" = candidate ]
[ -f "$tmp/previews/lobby-demo/index.html" ] && [ -f "$tmp/previews/new-lobby.html" ]

echo 'Verified direct stamped/unstamped upgrades, exact previous-release recovery, stopped bootstrap, admission and physical-request draining, current candidate validation, and transaction ownership.'
