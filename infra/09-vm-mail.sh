#!/usr/bin/env bash
# 引換券メールの送信設定（Gmail など。パスワードは自分で入力する。入力した文字は画面に表示されない）。
#   make vm-mail        … 設定して、見本のメールを1通送って確認する
#   make vm-mail-off    … メール送信をやめる（設定を消す）
# 設定は VM の /etc/smart-cloak/app.env（root だけが読める）にだけ保存する。GitHub には入れない。
set -euo pipefail
cd "$(dirname "$0")/.."
# メールアドレスとして受け付ける形（記号の入ったコマンドが VM で実行されないよう、使える文字を限る）
EMAIL_RE='^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
source infra/config.sh
gcloud config set project "$PROJECT_ID" >/dev/null

APP_ENV=/etc/smart-cloak/app.env
# app.env からメールの設定（SMTP_*、MAIL_FROM*）だけを取り除き、標準入力の内容を足して書き戻す
REPLACE_MAIL_SETTINGS="sudo sh -c 'umask 077; { grep -v -E \"^(SMTP_|MAIL_FROM)\" $APP_ENV || true; cat; } > $APP_ENV.new && mv $APP_ENV.new $APP_ENV' \
  && sudo systemctl restart smart-cloak && sleep 3 && sudo journalctl -u smart-cloak --no-pager -n 2 --output=cat"

if [ "${1:-}" = "--off" ]; then
  echo "== メール送信をやめます"
  printf '' | gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet --command "$REPLACE_MAIL_SETTINGS"
  echo "完了。メールは送信しません（画面の QR を使います）。"
  exit 0
fi

echo "引換券メールを送るアカウントを設定します（例：プロジェクト用の Gmail）。"
echo "Gmail の場合は、2段階認証をオンにして「アプリ パスワード」（16文字）を作っておいてください。"
echo

read -rp "送信に使うメールアドレス（例：smartcloak.demo@gmail.com）: " SMTP_USER
if [[ ! "$SMTP_USER" =~ $EMAIL_RE ]]; then
  echo "メールアドレスの形式が正しくありません。" >&2
  exit 1
fi

if [[ "$SMTP_USER" == *@gmail.com ]]; then
  SMTP_HOST=smtp.gmail.com
  SMTP_PORT=465
else
  read -rp "メールサーバー（SMTP）のホスト名: " SMTP_HOST
  read -rp "ポート番号（465 または 587）: " SMTP_PORT
fi
if [[ ! "$SMTP_HOST" =~ ^[A-Za-z0-9.-]+$ || ! "$SMTP_PORT" =~ ^(465|587)$ ]]; then
  echo "ホスト名かポート番号が正しくありません。" >&2
  exit 1
fi

while true; do
  read -rsp "アプリ パスワード（表示されません。空白は入れても入れなくても可）: " a; echo
  read -rsp "もう一度入力: " b; echo
  a=${a// /}; b=${b// /}
  if [ "$a" != "$b" ]; then echo "  一致しません。もう一度。"; continue; fi
  if [ -z "$a" ]; then echo "  空です。もう一度。"; continue; fi
  if [[ ! "$a" =~ ^[A-Za-z0-9._!@%+=-]+$ ]]; then echo "  使えない文字があります。もう一度。"; continue; fi
  SMTP_PASS=$a
  break
done
unset a b

read -rp "確認のメールを送る先（自分のアドレス）: " TEST_TO
if [[ ! "$TEST_TO" =~ $EMAIL_RE ]]; then
  echo "メールアドレスの形式が正しくありません。" >&2
  exit 1
fi

echo "== VM に設定を書き込み、アプリを再起動します（SSH）"
printf 'SMTP_HOST=%s\nSMTP_PORT=%s\nSMTP_USER=%s\nSMTP_PASS=%s\nMAIL_FROM=%s\n' \
  "$SMTP_HOST" "$SMTP_PORT" "$SMTP_USER" "$SMTP_PASS" "$SMTP_USER" \
  | gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet --command "$REPLACE_MAIL_SETTINGS"
unset SMTP_PASS

VM_IP=$(gcloud compute addresses describe "$VM_IP_NAME" --region "$REGION" --format='value(address)')
echo "== 見本の引換券メールを $TEST_TO に送ります"
gcloud compute ssh "$VM_NAME" --zone "$ZONE" --quiet --command \
  "sudo bash -c 'set -a; . $APP_ENV; set +a; export PUBLIC_URL=https://${VM_DOMAIN:-${VM_IP//./-}.sslip.io}; cd /opt/smart-cloak/backend && sudo -E -u cloak /usr/local/bin/node scripts/mailtest.js \"$TEST_TO\"'"
echo "完了。メールが届かない場合は、迷惑メールのフォルダも確認してください。"
