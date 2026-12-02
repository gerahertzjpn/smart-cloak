#!/usr/bin/env bash
# VM 上で実行：アプリを指定ブランチ（省略時 main）の最新にして再起動する。root で実行する。
#   sudo bash /opt/smart-cloak/infra/vm/update.sh [ブランチ名]
set -euo pipefail
BRANCH=${1:-main}
APP_DIR=/opt/smart-cloak

as_cloak() { sudo -u cloak -H bash -c "$1"; }
as_cloak "git -C $APP_DIR fetch -q origin"
as_cloak "git -C $APP_DIR checkout -q -B '$BRANCH' 'origin/$BRANCH'"
as_cloak "cd $APP_DIR/backend && /usr/local/bin/npm ci --omit=dev --no-audit --no-fund --cache /tmp/npm-cache-cloak"

if [ -f /etc/smart-cloak/app.env ]; then
  systemctl restart smart-cloak
  sleep 3
  systemctl --no-pager --lines=5 status smart-cloak || true
else
  echo "設定ファイル /etc/smart-cloak/app.env がまだありません（make vm-secrets で作成）"
fi
echo "コード：$(as_cloak "git -C $APP_DIR log --oneline -1")"
