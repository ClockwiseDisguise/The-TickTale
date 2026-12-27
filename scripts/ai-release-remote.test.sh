#!/usr/bin/env bash
# Offline exercise of the same prepare/apply/rollback helper sent by the workflow.
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
helper="$scripts/ai-release-remote.sh"
tmp=$(mktemp -d)
trap 'chmod -R u+w "$tmp"; rm -rf -- "$tmp"' EXIT
export TICKTALE_DEPLOY_HOME="$tmp/home" TICKTALE_DEPLOY_WEB="$tmp/site/dist"
export TICKTALE_MAINTENANCE_DIR="$tmp/maintenance"
snapshot="$TICKTALE_MAINTENANCE_DIR/maintenance.json"
export FIXTURE="$tmp"
root="$TICKTALE_DEPLOY_HOME/ticktale"
web="$TICKTALE_DEPLOY_WEB"
drain="$root/.data/.release-drain"
old=$(printf a%.0s {1..40})
candidate=$(printf b%.0s {1..40})
mkdir -p "$root/.data/ticktale" "$web" "$root/apps/web/dist" "$root/apps/server"
printf '%s\n' original > "$root/.data/ticktale/record"
echo old > "$web/index.html"
cp "$web/index.html" "$root/apps/web/dist/index.html"
echo active > "$tmp/service"
echo null > "$tmp/running-build"
echo fixture-environment > "$root/.env"
chmod a-w "$(dirname "$web")"

# Only systemd and its local health listener are simulated.
# All filesystem permissions, locking, rsync and tar operations are real.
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
    */api/notices/maintenance)
      [ -f "$FIXTURE/notices" ] || return 1
      cat "$FIXTURE/notices" ;;
    */api/health)
      [ ! -f "$FIXTURE/fail-health" ] || return 1
      echo '{"ok":true}' ;;
    */api/health?release=1)
      [ ! -f "$FIXTURE/fail-release" ] || return 1
      local drain_flag=false verify_flag=false
      [ ! -f "$TICKTALE_DEPLOY_HOME/ticktale/.data/.release-drain" ] || drain_flag=true
      [ ! -f "$TICKTALE_DEPLOY_HOME/ticktale/.data/.release-verify" ] || verify_flag=true
      printf '{"ok":true,"release":{"schema":1,"build":%s,"draining":%s,"verifying":%s}}\n' \
        "$(cat "$FIXTURE/running-build")" "$drain_flag" "$verify_flag" ;;
    *) return 1 ;;
  esac
}
sleep() { :; }
export -f sudo systemctl curl sleep
run() { bash "$helper" "$@"; }
reject() { if "$@"; then echo "Unexpected success: $*" >&2; exit 1; fi; }
write_stamp() {
  local rev=$1 body
  body=$(printf '{"revision":"%s","serverSha256":"%064d","webSha256":"%064d","knowledgeSha256":"%064d","playerProtocol":"ticktale-ai-player","playerBundleSha256":"%064d"}\n' "$rev" 1 2 3 4)
  printf '%s' "$body" > "$root/apps/server/release.json"
  printf '%s' "$body" > "$root/apps/web/dist/release.json"
  rsync -ac --delete "$root/apps/web/dist/" "$web/"
}
candidate_files() {
  echo candidate > "$root/apps/web/dist/index.html"
  write_stamp "$candidate"
}
check_old() {
  [ "$(cat "$web/index.html")" = old ]
  [ "$(cat "$root/.data/ticktale/record")" = original ]
  [ ! -e "$drain" ]
  [ ! -e "$root/.data/.release-verify" ]
  [ "$(cat "$root/.env")" = fixture-environment ]
}
write_notices() {
  node -e '
    const now = Date.now();
    const item = {
      kind: "maintenance", title: "维护预告", summary: "预计短暂中断", body: "", id: "one",
      state: "published", publishAt: null, startsAt: now, endsAt: now + 60000, scopes: ["online"],
      outcome: "planned", revision: 1, reminderRevision: 1, updatedAt: now, updatedBy: "private"
    };
    console.log(JSON.stringify({ now, expiresAt: now + 60000, notices: [
      { ...item, id: "custom", reminderPolicy: { lobbyLeadMinutes: 0, roomLeadMinutes: 30,
        repeatMinutes: [10, 3], remindAtStart: false, recoveryHours: 0, privateNote: "private" } },
      item, { ...item, state: "draft" }, { ...item, outcome: "cancelled" },
      { ...item, publishAt: now + 60000 }, { ...item, kind: "announcement" }
    ] }));
  ' > "$tmp/notices"
}

# 1. Active unstamped instance (including extra files in web dir) can prepare, reject concurrent runs, and commit.
mkdir -p "$web/lobby-demo"
echo preview > "$web/lobby-demo/index.html"
run prepare 12-1
reject run prepare 13-1
run rollback 13-1
[ "$(cat "$tmp/service")" = inactive ]
candidate_files
run apply 12-1 "$candidate"
# Repeated rollback after commit is a no-op.
run rollback 12-1
[ "$(cat "$tmp/service")" = active ]
[ "$(cat "$web/index.html")" = candidate ]
[ ! -e "$drain" ] && [ ! -e "$root/.data/.release-verify" ]

# 2. Failed health/release verification rolls back code, web, and database together.
mkdir -p "$root/scripts" "$TICKTALE_MAINTENANCE_DIR"
cp "$scripts/maintenance-snapshot.sh" "$root/scripts/"
write_notices
echo old > "$root/apps/web/dist/index.html"
write_stamp "$old"
run prepare 15-1
node -e '
  const assert = require("node:assert/strict");
  const { notices } = require(process.argv[1]);
  assert.deepEqual(notices.map(n => n.id), ["custom", "one"]);
  assert.ok(notices.every(n => !("updatedBy" in n)));
  assert.deepEqual(notices[0].reminderPolicy, {
    lobbyLeadMinutes: 0, roomLeadMinutes: 30, repeatMinutes: [10, 3], remindAtStart: false, recoveryHours: 0
  });
  assert.ok(!("reminderPolicy" in notices[1]));
' "$snapshot"
candidate_files
echo migrated > "$root/.data/ticktale/record"
touch "$tmp/fail-release"
reject run apply 15-1 "$candidate"
[ -f "$snapshot" ]
rm "$tmp/fail-release"
run rollback 15-1
[ ! -e "$snapshot" ]
check_old
[ "$(cat "$tmp/service")" = active ]

# 3. Mismatched candidate revision or split web/server release.json is rejected and rolled back cleanly.
run prepare 16-1
[ -f "$snapshot" ]
echo '{"manual":true}' > "$TICKTALE_MAINTENANCE_DIR/manual"
mv "$TICKTALE_MAINTENANCE_DIR/manual" "$snapshot"
candidate_files
reject run apply 16-1 "$old"
echo '{"revision":"bad"}' > "$web/release.json"
reject run apply 16-1 "$candidate"
run rollback 16-1
[ "$(cat "$snapshot")" = '{"manual":true}' ]
rm "$snapshot"
check_old

# 4. A previously stopped instance stays stopped on failure and preserves manual drain holds.
echo inactive > "$tmp/service"
echo manual > "$drain"
run prepare 17-1
[ ! -e "$snapshot" ]
candidate_files
run rollback 17-1
[ "$(cat "$tmp/service")" = inactive ]
[ "$(cat "$drain")" = manual ]
rm "$drain"
check_old

# 5. Preserve the absence of a database on a stopped, freshly provisioned instance.
mv "$root" "$tmp/candidate-root"
mkdir "$root"
find "$web" -mindepth 1 -delete
run prepare 18-1
mkdir -p "$root/apps/server" "$root/apps/web/dist" "$root/.data/ticktale"
candidate_files
echo initialized > "$root/.data/ticktale/record"
run rollback 18-1
[ ! -e "$root/.data" ]
[ "$(cat "$tmp/service")" = inactive ]

# 6. Damaged old stamp never blocks a new deployment from taking a snapshot and recovering.
rsync -ac "$tmp/candidate-root/" "$root/"
rsync -ac --delete "$root/apps/web/dist/" "$web/"
echo '{"revision":"broken","playerProtocol":"obsolete"}' > "$root/apps/server/release.json"
cp "$root/apps/server/release.json" "$web/release.json"
echo active > "$tmp/service"
echo '{"expiresAt":1}' > "$snapshot"
run prepare 19-1
grep -q '维护预告' "$snapshot"
candidate_files
run apply 19-1 "$candidate"
[ ! -e "$snapshot" ]
[ "$(cat "$web/index.html")" = candidate ]
[ "$(cat "$root/.data/ticktale/record")" = original ]
[ "$(cat "$root/.env")" = fixture-environment ]

# 7. A legacy, empty or expired endpoint never prevents a release or leaves a new snapshot.
rm "$tmp/notices"
run prepare 20-1
[ ! -e "$snapshot" ]
run rollback 20-1
echo '{"now":1,"expiresAt":2,"notices":[{}]}' > "$tmp/notices"
run prepare 21-1
[ ! -e "$snapshot" ]
run rollback 21-1
echo '{"now":1,"expiresAt":253402300799999,"notices":[]}' > "$tmp/notices"
run prepare 22-1
[ ! -e "$snapshot" ]
run rollback 22-1

echo 'Verified release prepare, maintenance snapshots, candidate stamp check, health verification, and paired rollback.'
