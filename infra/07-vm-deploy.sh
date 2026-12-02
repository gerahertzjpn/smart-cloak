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
  --metadata app-branch="$BRANCH" --metadata-from-file startup-script=infra/vm/startup.sh >/dev/null

# ブランチを切り替えてから更新スクリプトを実行する
gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet --command "
  sudo -u cloak -H git -C /opt/smart-cloak fetch -q origin &&
  sudo -u cloak -H git -C /opt/smart-cloak checkout -q -B '$BRANCH' 'origin/$BRANCH' &&
  sudo bash /opt/smart-cloak/infra/vm/update.sh '$BRANCH'"
VM_IP=$(gcloud compute addresses describe "$VM_IP_NAME" --region "$REGION" --format='value(address)')
echo "URL：https://${VM_IP//./-}.sslip.io"
