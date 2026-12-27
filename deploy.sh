#!/usr/bin/env bash
set -Eeuo pipefail
trap 'printf "\033[1;31m[deploy]\033[0m 失败于第 %s 行，退出码 %s\n" "$LINENO" "$?" >&2' ERR

# TickTale 一键部署：接收仓库 zip，校验 -> 同步源码 -> 安装依赖 -> 构建 Web -> 发布 -> 重启服务
#
# 用法:
#   ./deploy-ticktale.sh /path/to/ticktale.zip [选项]
#
# 选项:
#   --no-restart     只同步和构建，不重启服务（服务继续跑旧代码）
#   --skip-install   跳过 pnpm install
#   --check          构建前执行 pnpm typecheck
#   --loose-install  依赖安装不使用 --frozen-lockfile
#   --keep-staging   保留临时解压目录
#   -h, --help       显示帮助

# 以部署用户（如 admin）直接运行，不要 sudo 整个脚本：
# sudo 会丢失该用户的 PATH（找不到 pnpm），且会把 node_modules / 构建产物变成 root 所有。
# 只有 restart/start 需要提权，脚本会自动加 sudo；可配置
# admin ALL=(root) NOPASSWD: /usr/bin/systemctl restart ticktale, /usr/bin/systemctl start ticktale

REPO_DIR="${TICKTALE_REPO_DIR:-/home/admin/ticktale}"
WEB_DEPLOY_DIR="${TICKTALE_WEB_DIR:-/srv/ticktale/apps/web/dist}"
# 备份放在仓库内（ubuntu 可写）；/srv/ticktale/apps/web 属于 root，不能在其下创建文件
BACKUP_DIR="${TICKTALE_BACKUP_DIR:-$REPO_DIR/.deploy-backups}"
PORT="${TICKTALE_PORT:-8787}"
PUBLIC_URL="${TICKTALE_PUBLIC_URL:-https://ticktale.online/}"
PNPM="${PNPM:-pnpm}"
# 服务进程由 systemd 管理，生产环境变量（HOST/PORT/CORS/Cookie 等）在单元文件里配置，
# 本脚本不向其注入环境；PORT 仅用于部署后的本机健康检查。
SERVICE="${TICKTALE_SERVICE:-ticktale}"
if [[ -n "${SYSTEMCTL:-}" ]]; then
  read -r -a SYSTEMCTL_CMD <<< "$SYSTEMCTL"
else
  SYSTEMCTL_CMD=(sudo systemctl)
fi

ZIP=""
RESTART=1
SKIP_INSTALL=0
RUN_CHECK=0
LOOSE_INSTALL=0
KEEP_STAGING=0

log()  { printf '\033[1;34m[deploy]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[deploy]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[deploy]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '4,17p' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-restart)   RESTART=0 ;;
    --skip-install) SKIP_INSTALL=1 ;;
    --check)        RUN_CHECK=1 ;;
    --loose-install) LOOSE_INSTALL=1 ;;
    --keep-staging) KEEP_STAGING=1 ;;
    -h|--help)      usage; exit 0 ;;
    -*)             die "未知选项: $1" ;;
    *)              [[ -z "$ZIP" ]] || die "只能指定一个 zip"; ZIP="$1" ;;
  esac
  shift
done

[[ -n "$ZIP" ]] || { usage; die "请提供仓库 zip 路径"; }
[[ -f "$ZIP" ]] || die "找不到文件: $ZIP"
[[ $EUID -ne 0 ]] || die "请用部署用户直接运行 ./deploy.sh，不要 sudo 整个脚本（root 的 PATH 找不到 pnpm，且产物会变成 root 所有）"
[[ -d "$REPO_DIR" ]] || die "仓库目录不存在: $REPO_DIR"
command -v unzip >/dev/null || die "缺少 unzip"
command -v rsync >/dev/null || die "缺少 rsync"
command -v "$PNPM" >/dev/null || die "缺少 pnpm"

# 防止两个部署同时进行
exec 9>"${TMPDIR:-/tmp}/ticktale-deploy.lock"
flock -n 9 || die "已有部署正在进行，稍后再试"

STAGING=$(mktemp -d /tmp/ticktale-deploy.XXXXXX)
cleanup() {
  if [[ "$KEEP_STAGING" == 1 ]]; then
    warn "保留临时目录: $STAGING"
  else
    rm -rf "$STAGING"
  fi
}
trap cleanup EXIT

log "解压 $ZIP ..."
unzip -q "$ZIP" -d "$STAGING" \
  -x 'node_modules/*'  '*/node_modules/*' \
     '.data/*'         '*/.data/*' \
     '.git/*'          '*/.git/*' \
     'artifacts/*'     '*/artifacts/*' \
     'logs/*'          '*/logs/*' \
     'dist/*'          '*/dist/*' \
     '__MACOSX/*'      '*/__MACOSX/*' \
  || die "解压失败（zip 可能损坏）"

# 兼容“压缩包里套一层目录”的情况
ROOT="$STAGING"
if [[ ! -f "$STAGING/package.json" ]]; then
  mapfile -t tops < <(find "$STAGING" -mindepth 1 -maxdepth 1 -type d ! -name '__MACOSX')
  if [[ ${#tops[@]} -eq 1 && -f "${tops[0]}/package.json" ]]; then
    ROOT="${tops[0]}"
  fi
fi

required=(
  package.json
  pnpm-lock.yaml
  pnpm-workspace.yaml
  apps/server/package.json
  apps/server/src/main.ts
  apps/web/package.json
  apps/web/src
)
for f in "${required[@]}"; do
  [[ -e "$ROOT/$f" ]] || die "zip 缺少 $f —— 请在仓库根目录打包完整项目（排除 node_modules 和 .data 即可）"
done
grep -q '"name"[[:space:]]*:[[:space:]]*"the-ticktale"' "$ROOT/package.json" \
  || warn "package.json 的 name 不是 the-ticktale，继续执行"

# .data 是 PGlite 账号库，绝不能被覆盖或删除
[[ -d "$REPO_DIR/.data" ]] && log "检测到数据目录 $REPO_DIR/.data（已排除，不会改动）"

log "同步源码到 $REPO_DIR ..."
rsync -a --delete \
  --exclude='.data/' \
  --exclude='node_modules/' \
  --exclude='.git/' \
  --exclude='artifacts/' \
  --exclude='logs/' \
  --exclude='.run/' \
  --include='public/live2d/' \
  --include='public/live2d/1/' \
  --include='public/live2d/1/***' \
  --include='public/live2d/2/' \
  --include='public/live2d/2/***' \
  --include='public/live2d/3/' \
  --include='public/live2d/3/***' \
  --exclude='public/live2d/*' \
  --exclude='resources/' \
  --exclude='examples/' \
  --exclude='docs/superpowers/' \
  --exclude='docs/core-map/' \
  --exclude='docs/learning/core-map/' \
  --exclude='docs/records/plans/local/' \
  --exclude='.deploy-backups/' \
  --exclude='*.log' \
  "$ROOT"/ "$REPO_DIR"/

if [[ "$SKIP_INSTALL" == 0 ]]; then
  log "安装依赖 ..."
  INSTALL_ARGS=(install)
  [[ "$LOOSE_INSTALL" == 1 ]] && INSTALL_ARGS+=(--no-frozen-lockfile) || INSTALL_ARGS+=(--frozen-lockfile)
  ( cd "$REPO_DIR" && "$PNPM" "${INSTALL_ARGS[@]}" ) \
    || die "依赖安装失败（若 lockfile 与平台不匹配，可加 --loose-install 重试）"
fi

if [[ "$RUN_CHECK" == 1 ]]; then
  log "运行类型检查 ..."
  ( cd "$REPO_DIR" && "$PNPM" typecheck ) || die "类型检查失败，未发布"
fi

log "构建 Web ..."
( cd "$REPO_DIR" && "$PNPM" build ) || die "构建失败，未发布（旧版本仍在运行）"
[[ -f "$REPO_DIR/apps/web/dist/index.html" ]] || die "构建产物 apps/web/dist/index.html 不存在"

mkdir -p "$WEB_DEPLOY_DIR" 2>/dev/null || die "无法创建/写入 $WEB_DEPLOY_DIR（父目录可能属于 root）"
[[ -w "$WEB_DEPLOY_DIR" ]] || die "没有写权限: $WEB_DEPLOY_DIR"
if [[ -n "$(ls -A "$WEB_DEPLOY_DIR" 2>/dev/null)" ]]; then
  mkdir -p "$BACKUP_DIR"
  rm -rf "$BACKUP_DIR/web-dist"
  rsync -a "$WEB_DEPLOY_DIR/" "$BACKUP_DIR/web-dist/"
  log "已备份旧静态文件到 $BACKUP_DIR/web-dist"
fi
log "发布静态文件到 $WEB_DEPLOY_DIR ..."
rsync -a --delete "$REPO_DIR/apps/web/dist/" "$WEB_DEPLOY_DIR"/

if command -v curl >/dev/null; then
  code=$(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_URL" || true)
  if [[ "$code" == "200" ]]; then
    log "静态站点检查通过: $PUBLIC_URL"
  else
    warn "静态站点返回 $code（nginx 未运行或端口配置不同？）"
  fi
fi

restart_server() {
  log "重启服务 $SERVICE ..."
  "${SYSTEMCTL_CMD[@]}" restart "$SERVICE" \
    || die "无法重启 $SERVICE：请确认单元存在且有权限"
  local i
  for i in $(seq 1 60); do
    # is-active 只读，不需要提权；避免健康检查反复触发 sudo
    if systemctl is-active --quiet "$SERVICE" \
      && curl -fsS "http://127.0.0.1:$PORT/api/config" >/dev/null 2>&1; then
      log "后端健康检查通过 (http://127.0.0.1:$PORT)"
      return 0
    fi
    sleep 0.5
  done
  warn "后端未通过健康检查，最近 30 行日志："
  journalctl -u "$SERVICE" -n 30 --no-pager || true
  return 1
}

if [[ "$RESTART" == 1 ]]; then
  on_signal() {
    printf '\033[1;31m[deploy]\033[0m 收到中断信号，部署中止，尝试恢复服务...\n' >&2
    "${SYSTEMCTL_CMD[@]}" start "$SERVICE" 2>/dev/null || true
    exit 130
  }
  trap on_signal INT TERM HUP
  warn "注意：重启会清空当前所有房间和对局（账号数据保留）"
  snapshot="$REPO_DIR/scripts/maintenance-snapshot.sh"
  if [[ -f "$snapshot" ]]; then
    bash "$snapshot" publish "$STAGING" "$PORT" || warn "未能保存维护快照，继续发布。"
  fi
  restart_server || die "部署已完成，但服务启动失败，请查看 journalctl -u $SERVICE"
  if [[ -f "$STAGING/maintenance-owner" ]]; then
    bash "$snapshot" clear "$STAGING" || warn "维护快照清理失败，请检查静态目录。"
  fi
else
  warn "已跳过重启：服务仍在运行旧代码。需要时手动重启后生效（systemctl restart $SERVICE）。"
fi

log "部署完成。"
log "  源码: $REPO_DIR"
log "  静态: $WEB_DEPLOY_DIR"
[[ "$RESTART" == 1 ]] && log "  服务: $SERVICE (http://127.0.0.1:$PORT, 状态: systemctl status $SERVICE)"
log "  回滚静态文件: rsync -a --delete $BACKUP_DIR/web-dist/ $WEB_DEPLOY_DIR/"
