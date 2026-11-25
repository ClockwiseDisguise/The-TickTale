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
cp -r "$scripts/../packages/content/"{knowledge,role-strategies,personas,manifest.json} "$root/packages/content/"
cp -r "$scripts/../packages/llm/content" "$root/packages/llm/"
cp "$scripts/../apps/server/src/application/ai-player/config/timing.json" "$root/apps/server/src/application/ai-player/config/"
echo old > "$web/index.html"
cp "$web/index.html" "$root/apps/web/dist/index.html"
echo active > "$tmp/service"
echo legacy > "$tmp/capability"
echo 0 > "$tmp/games"
echo 0 > "$tmp/physical"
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
      if [ "$drain" = true ] && [ "$count" = 0 ] && [ "$(cat "$FIXTURE/physical")" = 0 ]; then done=true; fi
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
}

# A healthy unstamped build that can count rooms must not lose an active room.
echo monitored > "$tmp/capability"
echo 1 > "$tmp/games"
reject run prepare 10-1
[ ! -e "$tmp/stops" ]
check_old
echo 0 > "$tmp/games"

# Even a zero-game active instance requires current paired stamps.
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
# Refuse obsolete stamps even if the previous release's verifier accepts them.
echo active > "$tmp/service"
node -e 'const fs=require("node:fs"),p=process.argv[1],s=require(p); s.presetsSha256=s.playerBundleSha256; delete s.playerBundleSha256; fs.writeFileSync(p,JSON.stringify(s))' "$root/apps/server/release.json"
cp "$root/apps/server/release.json" "$web/release.json"
reject run prepare 17-1
rm "$web/release.json"
# If only one side has a stamp, fail before stopping or overwriting the previous backup.
node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
num_stops=$(wc -l < "$tmp/stops")
reject run prepare 18-1
[ "$(wc -l < "$tmp/stops")" = "$num_stops" ]
[ "$(cat "$TICKTALE_DEPLOY_HOME/backup/ticktale-previous-release/deployment-id")" = 16-1 ]
rm "$root/apps/server/release.json"

# Preserve the absence of a database on a stopped, freshly provisioned development instance.
echo inactive > "$tmp/service"
reject run prepare 19-1
mv "$root" "$tmp/candidate-root"
mkdir "$root"
find "$web" -mindepth 1 -delete
run prepare 19-1
rsync -ac --exclude '.data/' "$tmp/candidate-root/" "$root/"
candidate_files
mkdir -p "$root/.data/ticktale"
echo initialized > "$root/.data/ticktale/record"
run rollback 19-1
[ ! -e "$root/.data" ]
[ "$(cat "$tmp/service")" = inactive ]

# First maintenance cutover. All paths, credentials, operators' admission and
# physical-request instrumentation below are fixture-local. The helper is unchanged.
cold="$tmp/immutable-old"
unpacked="$tmp/restored-old"
envfile="$tmp/service.env"
artifact="$tmp/current-artifact"
mkdir -m 700 "$cold" "$unpacked" "$artifact"
rsync -ac --exclude '.data/' "$tmp/candidate-root/" "$artifact/"
echo candidate > "$artifact/apps/web/dist/index.html"
node "$artifact/scripts/ai-release.mjs" stamp "$candidate" >/dev/null
node "$artifact/scripts/ai-release.mjs" verify "$candidate" >/dev/null
rsync -ac "$tmp/candidate-root/" "$root/"
echo original > "$root/.data/ticktale/record"
echo legacy-code > "$root/legacy-version"
node "$root/scripts/ai-release.mjs" stamp "$old" >/dev/null
node -e 'const fs=require("node:fs"),p=process.argv[1],s=require(p);s.presetsSha256=s.playerBundleSha256;delete s.playerBundleSha256;fs.writeFileSync(p,JSON.stringify(s))' "$root/apps/server/release.json"
rsync -ac "$root/apps/web/dist/" "$web/"
cp "$root/apps/server/release.json" "$web/release.json"
printf 'TICKTALE_AI_CREDENTIAL_KEY=%s\n' "$(printf '%032d' 0 | base64)" > "$envfile"
chmod 600 "$envfile"
systemctl start ticktale
reject run prepare 20-1
touch "$tmp/external-admission-closed"
old_drained() {
  test -f "$tmp/external-admission-closed" && test "$(cat "$tmp/games")" = 0 && test "$(cat "$tmp/physical")" = 0
}
echo 1 > "$tmp/physical"
reject old_drained
echo 0 > "$tmp/physical"
old_drained
systemctl stop ticktale
tar czf "$cold/server.tgz" -C "$root" .
tar czf "$cold/web.tgz" -C "$web" .
cp -p "$envfile" "$cold/service.env"
(cd "$cold" && sha256sum server.tgz web.tgz service.env > SHA256SUMS && chmod 400 ./* && sha256sum -c SHA256SUMS)
mkdir "$unpacked/server" "$unpacked/web"
tar xzf "$cold/server.tgz" -C "$unpacked/server"
tar xzf "$cold/web.tgz" -C "$unpacked/web"
compare_tree() {
  local differences
  differences=$(rsync -rcnil --delete "$1/" "$2/") || return 1
  test -z "$differences"
}
compare_tree "$root" "$unpacked/server"
compare_tree "$web" "$unpacked/web"
cmp "$envfile" "$cold/service.env"

blank_target() {
  mv "$root" "$tmp/parked-server-$1"
  # The real server may only own the contents of web, as in this fixture.
  mkdir "$tmp/parked-web-$1"
  find "$web" -mindepth 1 -maxdepth 1 -exec mv -t "$tmp/parked-web-$1" -- {} +
  mkdir "$root"
  run prepare "$1"
  rsync -ac --delete --exclude '.data/' "$artifact/" "$root/"
  rsync -ac --delete "$artifact/apps/web/dist/" "$web/"
  rsync -ac "$unpacked/server/.data/ticktale/" "$root/.data/ticktale/"
  install -m 600 "$cold/service.env" "$envfile"
  compare_tree "$unpacked/server/.data/ticktale" "$root/.data/ticktale"
  cmp "$envfile" "$cold/service.env"
  test "$(cat "$drain")" = "$1"
  test ! -e "$root/.data/.release-verify"
}
restore_original() {
  test "$(cat "$tmp/service")" = inactive
  test -f "$tmp/external-admission-closed"
  (cd "$cold" && sha256sum -c SHA256SUMS)
  rsync -ac --delete "$unpacked/server/" "$root/"
  rsync -ac --delete "$unpacked/web/" "$web/"
  install -m 600 "$cold/service.env" "$envfile"
  compare_tree "$unpacked/server" "$root"
  compare_tree "$unpacked/web" "$web"
  cmp "$envfile" "$cold/service.env"
  systemctl start ticktale
  cmp "$tmp/running-build" "$unpacked/server/apps/server/release.json"
  old_drained
}

blank_target 21-1
touch "$tmp/fail-public"
reject run apply 21-1 "$candidate"
rm "$tmp/fail-public"
run rollback 21-1
test ! -e "$root/.data/ticktale"
restore_original
old_drained
systemctl stop ticktale
blank_target 22-1
run apply 22-1 "$candidate"
node "$root/scripts/ai-release.mjs" verify "$candidate" "$web" >/dev/null
compare_tree "$unpacked/server/.data/ticktale" "$root/.data/ticktale"
cmp "$envfile" "$cold/service.env"
test ! -e "$drain" && test ! -e "$root/.data/.release-verify"
rm "$tmp/external-admission-closed"
# Rollback after admission. Account writes since cutover belong to the new pair.
echo changed > "$root/.data/ticktale/record"
touch "$tmp/external-admission-closed"
echo rollback > "$drain"
drained_current() {
  curl -fsS 'http://127.0.0.1:8787/api/health?release=1' |
    node -e 'const r=JSON.parse(require("fs").readFileSync(0)).release;process.exit(r.draining && r.drained && r.active.ordinary===0 && r.active.simulator===0 ? 0 : 1)'
}
echo 1 > "$tmp/physical"
reject drained_current
echo 0 > "$tmp/physical"
drained_current
systemctl stop ticktale
restore_original
rm "$tmp/external-admission-closed"

echo 'Verified cold first cutover, failed bootstrap recovery, and post-open whole-pair rollback.'
echo 'Verified current-only deployment, rejection of obsolete/unmonitored instances, empty stopped bootstrap, active-room draining, backup ownership, and database rollback.'
