#!/usr/bin/env bash
# VM 上で本番の接続確認を行う（DB と写真の保存先。何も変更しない）。
#   make vm-selftest
set -euo pipefail
cd "$(dirname "$0")/.."
source infra/config.sh
gcloud config set project "$PROJECT_ID" >/dev/null

gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet --command \
  'sudo bash -c "set -a; . /etc/smart-cloak/app.env; set +a; cd /opt/smart-cloak/backend && sudo -E -u cloak /usr/local/bin/node scripts/selftest.js"'
