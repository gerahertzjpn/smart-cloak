# Google Cloud の操作（Cloud Shell で実行）。手順は docs/deploy.md を参照。
#   make check         自分の権限を確認（何も変更しない）
#   make create        初期構築（Cloud SQL・バケット・権限）
#   make migrate-init  初期スキーマとマスタデータを Cloud SQL に適用
#   make secrets       DBパスワードとスタッフ用パスコードを設定（自分で入力）
#   make deploy        Cloud Run にデプロイ
#
# VM で公開する場合（学生アカウントの権限で可能）
#   make vm-create     VM・固定IP・ファイアウォールを作成、Cloud SQL を起動して VM からの接続を許可
#   make vm-secrets    DBパスワードとスタッフ用パスコードを設定（自分で入力）
#   make vm-deploy     VM のアプリを最新のコードに更新
#   make vm-logs       VM のアプリのログを表示
#   make vm-selftest   VM から DB と写真の保存先に接続できるか確認（何も変更しない）
#   make vm-mail       引換券メールの送信設定（Gmail など。自分で入力）と送信の確認
#   make vm-mail-off   引換券メールの送信をやめる
.PHONY: check create migrate-init secrets deploy test vm-create vm-secrets vm-deploy vm-logs vm-selftest vm-mail vm-mail-off

check:
	bash infra/check.sh

create:
	bash infra/01-create.sh

migrate-init:
	bash infra/02-migrate.sh db/migrations/001_init.sql db/migrations/002_app_user.sql db/seed.sql

secrets:
	bash infra/03-secrets.sh

deploy:
	bash infra/04-deploy.sh

test:
	cd backend && npm ci && npm test

vm-create:
	bash infra/05-vm-create.sh

vm-secrets:
	bash infra/06-vm-secrets.sh

vm-deploy:
	bash infra/07-vm-deploy.sh

vm-logs:
	bash -c 'source infra/config.sh && gcloud compute ssh $$VM_NAME --zone $$ZONE --quiet --command "sudo journalctl -u smart-cloak -u caddy -n 60 --no-pager"'

vm-selftest:
	bash infra/08-vm-selftest.sh

vm-mail:
	bash infra/09-vm-mail.sh

vm-mail-off:
	bash infra/09-vm-mail.sh --off
