#!/usr/bin/env bash
# VM 用のパスワード設定（DB担当が自分で入力する。入力した文字は画面に表示されない）。
#   make vm-secrets
# - app_user（サーバー用DBユーザー）のパスワードを Cloud SQL に設定
# - VM の /etc/smart-cloak/app.env（root だけが読める）に接続設定を書き込み、アプリを再起動
#   （メールの設定 SMTP_*・MAIL_FROM は make vm-mail で入れたものをそのまま残す）
set -euo pipefail
cd "$(dirname "$0")/.."
source infra/config.sh
gcloud config set project "$PROJECT_ID" >/dev/null

ask() { # ask <説明> <最小文字数> → 変数 REPLY_VALUE
  local label=$1 min=$2 a b
  while true; do
    read -rsp "$label（${min}文字以上、英数字と - _ . ! @ % + = のみ・表示されません）: " a; echo
    read -rsp "もう一度入力: " b; echo
    if [ "$a" != "$b" ]; then echo "  一致しません。もう一度。"; continue; fi
    if [ "${#a}" -lt "$min" ]; then echo "  短すぎます。もう一度。"; continue; fi
    if [[ ! "$a" =~ ^[A-Za-z0-9._!@%+=-]+$ ]]; then echo "  使えない文字があります。もう一度。"; continue; fi
    REPLY_VALUE=$a
    return
  done
}

echo "== DB（app_user）のパスワード"
ask "app_user のパスワード" 12
DB_PASS=$REPLY_VALUE
gcloud sql users set-password app_user --instance="$SQL_INSTANCE" --password="$DB_PASS" >/dev/null
echo "   Cloud SQL の app_user に設定しました"

echo "== スタッフ用パスコード（スタッフが画面を開くときに入力する）"
ask "スタッフ用パスコード" 8
STAFF=$REPLY_VALUE
unset REPLY_VALUE

SQL_IP=$(gcloud sql instances describe "$SQL_INSTANCE" --format=json \
  | python3 -c 'import json,sys; print(next(a["ipAddress"] for a in json.load(sys.stdin)["ipAddresses"] if a["type"]=="PRIMARY"))')
CA=$(gcloud sql instances describe "$SQL_INSTANCE" --format='value(serverCaCert.cert)')

echo "== VM に設定を書き込みます（SSH）"
printf '%s\n' "$CA" | gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet \
  --command 'sudo mkdir -p /etc/smart-cloak && sudo install -m 644 /dev/stdin /etc/smart-cloak/server-ca.pem'
printf 'DB_HOST=%s\nDB_NAME=%s\nDB_USER=app_user\nDB_PASSWORD=%s\nDB_SSL_CA=/etc/smart-cloak/server-ca.pem\nPHOTO_BUCKET=%s\nSTAFF_PASSCODE=%s\n' \
  "$SQL_IP" "$DB_NAME" "$DB_PASS" "$BUCKET" "$STAFF" \
  | gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet \
      --command 'sudo sh -c "umask 077; { cat; grep -E \"^(SMTP_|MAIL_FROM)\" /etc/smart-cloak/app.env 2>/dev/null || true; } > /etc/smart-cloak/app.env.new && mv /etc/smart-cloak/app.env.new /etc/smart-cloak/app.env" && if systemctl cat smart-cloak >/dev/null 2>&1; then sudo systemctl restart smart-cloak && sleep 3 && sudo systemctl --no-pager --lines=5 status smart-cloak; else echo "VM はまだ準備中です。準備が終わると自動でアプリが起動します。"; fi'
unset DB_PASS STAFF
echo "完了。設定を VM に保存しました。"
