#!/usr/bin/env bash
# VM（Compute Engine）でアプリを公開するための構築（最初に1回）。Cloud Shell で実行する：
#   make vm-create                       … main ブランチのコードを使う
#   BRANCH=feature/xxx make vm-create    … 別のブランチを使う
# 作成済みのものはスキップするので、途中で失敗しても再実行できる。
set -euo pipefail
cd "$(dirname "$0")/.."
source infra/config.sh
gcloud config set project "$PROJECT_ID" >/dev/null
BRANCH=${BRANCH:-main}

echo "== 1/6 Compute Engine API を有効化"
gcloud services enable compute.googleapis.com

echo "== 2/6 Cloud SQL を起動（止まっている場合）"
if [ "$(gcloud sql instances describe "$SQL_INSTANCE" --format='value(settings.activationPolicy)')" != "ALWAYS" ]; then
  gcloud sql instances patch "$SQL_INSTANCE" --activation-policy=ALWAYS --quiet
else
  echo "   起動済み"
fi

echo "== 3/6 固定の外部IP（$VM_IP_NAME）"
if ! gcloud compute addresses describe "$VM_IP_NAME" --region "$REGION" >/dev/null 2>&1; then
  gcloud compute addresses create "$VM_IP_NAME" --region "$REGION"
fi
VM_IP=$(gcloud compute addresses describe "$VM_IP_NAME" --region "$REGION" --format='value(address)')
echo "   $VM_IP"

echo "== 4/6 ファイアウォール（HTTP/HTTPS、SSH）"
if ! gcloud compute firewall-rules describe smart-cloak-allow-web >/dev/null 2>&1; then
  gcloud compute firewall-rules create smart-cloak-allow-web --network default \
    --allow tcp:80,tcp:443 --target-tags "$VM_TAG" --source-ranges 0.0.0.0/0
fi
if ! gcloud compute firewall-rules describe smart-cloak-allow-ssh >/dev/null 2>&1 \
   && ! gcloud compute firewall-rules describe default-allow-ssh >/dev/null 2>&1; then
  gcloud compute firewall-rules create smart-cloak-allow-ssh --network default \
    --allow tcp:22 --target-tags "$VM_TAG" --source-ranges 0.0.0.0/0
fi

echo "== 5/6 VM（$VM_NAME：e2-micro、Debian 13）"
if gcloud compute instances describe "$VM_NAME" --zone "$ZONE" >/dev/null 2>&1; then
  echo "   作成済み"
else
  gcloud compute instances create "$VM_NAME" --zone "$ZONE" \
    --machine-type e2-micro \
    --image-family debian-13 --image-project debian-cloud \
    --boot-disk-size 10GB --boot-disk-type pd-standard \
    --address "$VM_IP" --tags "$VM_TAG" \
    --service-account "$RUN_SA_EMAIL" --scopes cloud-platform \
    --metadata app-branch="$BRANCH" \
    --metadata-from-file startup-script=infra/vm/startup.sh
fi

echo "== 6/6 Cloud SQL：この VM からの接続だけを許可し、暗号化を必須にする"
gcloud sql instances patch "$SQL_INSTANCE" --authorized-networks="$VM_IP/32" --ssl-mode=ENCRYPTED_ONLY --quiet

echo
echo "完了。VM の初期設定（ソフトの導入）に数分かかります。"
echo "次は：make vm-secrets（DBパスワードとスタッフ用パスコードを入力）"
echo "URL：https://${VM_IP//./-}.sslip.io"
