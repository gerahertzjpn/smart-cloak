#!/usr/bin/env bash
# VM のアプリを最新のコードに更新する（GitHub から取得して再起動）。
#   make vm-deploy                       … main ブランチ
#   BRANCH=feature/xxx make vm-deploy    … 別のブランチ
set -euo pipefail
cd "$(dirname "$0")/.."
source infra/config.sh
gcloud config set project "$PROJECT_ID" >/dev/null
BRANCH=${BRANCH:-main}

# 起動スクリプトと使うブランチも最新にしておく（VM を再起動したときに使われる）
gcloud compute instances add-metadata "$VM_NAME" --zone "$ZONE" \
  --metadata app-branch="$BRANCH",app-domain="${VM_DOMAIN:-}" --metadata-from-file startup-script=infra/vm/startup.sh >/dev/null

# 起動スクリプトをもう一度実行する（足りないソフトの導入、設定の更新、ブランチの切り替え、
# アプリの更新と再起動まで行う。何度実行しても同じ状態になる）
gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet --command "
  sudo google_metadata_script_runner startup 2>&1 | grep -E 'node --version|^v[0-9]|startup 完了|コード：|Active:|ERROR|failed' ;
  sudo systemctl --no-pager --lines=8 status smart-cloak"
VM_IP=$(gcloud compute addresses describe "$VM_IP_NAME" --region "$REGION" --format='value(address)')
[ -n "${VM_DOMAIN:-}" ] && echo "URL：https://$VM_DOMAIN"
echo "URL：https://${VM_IP//./-}.sslip.io"
