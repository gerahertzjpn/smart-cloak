#!/usr/bin/env bash
# VM のアプリを最新のコードに更新する（GitHub から取得して再起動）。
#   make vm-deploy                       … main ブランチ
#   BRANCH=feature/xxx make vm-deploy    … 別のブランチ
set -euo pipefail
cd "$(dirname "$0")/.."
source infra/config.sh
gcloud config set project "$PROJECT_ID" >/dev/null
BRANCH=${BRANCH:-main}

gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet \
  --command "sudo bash /opt/smart-cloak/infra/vm/update.sh '$BRANCH'"
VM_IP=$(gcloud compute addresses describe "$VM_IP_NAME" --region "$REGION" --format='value(address)')
echo "URL：https://${VM_IP//./-}.sslip.io"
