# Google Cloud へのデプロイ

> 担当：DB担当（このリポジトリの管理者）。メンバーは読むだけでOKです。
> パスワードやパスコードは、このファイルにもリポジトリにも書かないこと。

## 全体の構成

```
 スタッフのPC / お客様のスマホ
            │ https
            ▼
 ┌─────────────────────┐   ┌──────────────────────┐
 │ Cloud Run            │──▶│ Cloud SQL（PostgreSQL）│  お預かり・荷物・棚
 │ smart-cloak          │   │ smart-cloak-db         │
 │ （サーバー＋画面）   │   └──────────────────────┘
 │                      │──▶ Cloud Storage            荷物の写真
 │                      │──▶ Secret Manager           DBパスワード、スタッフ用パスコード
 └─────────────────────┘
            ▲
            │ make deploy でビルド・デプロイ（Cloud Build）※ main への自動デプロイは今後
   Cloud Shell（GitHub から取得したコード）
```

| 項目             | 値                                                        |
|------------------|-----------------------------------------------------------|
| プロジェクト     | `project-pjwork12-ai07ae`                                 |
| リージョン       | `asia-northeast1`（東京）                                 |
| Cloud SQL        | インスタンス `smart-cloak-db`、DB `smartcloak`            |
| DBユーザー       | `postgres`（DB担当）、`app_user`（サーバー用・構造変更不可） |
| Cloud Storage    | バケット `smart-cloak-photos-pjwork12`（公開しない）      |
| Secret Manager   | `db-password`（app_user のパスワード）、`staff-passcode`  |
| Cloud Run        | サービス `smart-cloak`                                    |

## 現在の公開方法：VM（Compute Engine）

学生アカウントには Cloud Run の権限がないため、**現在は VM で公開している**
（VM・ファイアウォール・IP は学生アカウントで作成できる）。Cloud Run の手順は、権限をもらえたとき用。

```
 スタッフのPC / お客様のスマホ
            │ https://104-198-84-140.sslip.io
            ▼
 ┌──────────────── VM smart-cloak-vm（e2-micro、Debian 13）────────────────┐
 │ Caddy（HTTPS 証明書を自動取得）──▶ Node.js アプリ（127.0.0.1:8080）         │
 └───────────────────────────────────────┬───────────────────────────────┘
                     SSL（暗号化必須）    │            既定のサービスアカウント
                                          ▼                     ▼
                         Cloud SQL smart-cloak-db      Cloud Storage（写真）
                     （この VM の IP からのみ接続可）
```

| 項目           | 値                                                             |
|----------------|----------------------------------------------------------------|
| VM             | `smart-cloak-vm`（`asia-northeast1-b`、e2-micro）              |
| 固定の外部IP   | `smart-cloak-ip`（104.198.84.140）                             |
| URL            | https://104-198-84-140.sslip.io （sslip.io は IP をそのまま名前にする無料サービス） |
| ファイアウォール | `smart-cloak-allow-web`（80/443）、`smart-cloak-allow-ssh`（22） |
| 設定ファイル   | VM の `/etc/smart-cloak/app.env`（root のみ読める。DBパスワード等） |
| アプリの場所   | VM の `/opt/smart-cloak`（GitHub から取得）、常駐は systemd `smart-cloak` |

```bash
make vm-create     # 1回だけ：Cloud SQL を起動、固定IP・ファイアウォール・VM を作成、DB への接続を VM の IP だけに許可
make vm-secrets    # 1回だけ：app_user のパスワードとスタッフ用パスコードを入力（表示されない）→ VM に設定
make vm-deploy     # コードを更新したとき：VM が GitHub の main を取得して再起動
make vm-logs       # うまく動かないとき：アプリと Caddy のログを表示
make vm-selftest   # 接続確認：VM から DB と写真の保存先に実際に接続してみる（何も変更しない）
```

費用（VM 側）：e2-micro 約 $8/月 ＋ 外部IP 約 $3.6/月 ＋ ディスク 約 $0.5/月 ≈ **約 $12/月**。
Cloud SQL（約 $11.5/月）と合わせて **約 $24/月**。使わない期間は止める：

```bash
gcloud compute instances stop smart-cloak-vm --zone asia-northeast1-b   # VM を停止（IP は残る）
gcloud sql instances patch smart-cloak-db --activation-policy=NEVER     # DB を停止
```

> 注意：固定IPは VM を止めている間も少し費用がかかる（約 $7/月）。長期間使わないなら DB担当に相談。

> 注意：学校のネットワークでは、通信を検査する装置（Fortinet）がこのサイトの証明書を置き換えるため、
> 「安全ではない」と表示されたり開けなかったりする（サーバーの問題ではない）。
> 確認するときは、スマートフォンのモバイル回線（Wi-Fi をオフ）や自宅のネットワークを使う。
> 発表・実演で学校のネットワークを使う場合は、事前に先生（情報担当）に `*.sslip.io` の許可を相談する。

## 費用の目安

| サービス        | 目安                                                     |
|-----------------|----------------------------------------------------------|
| Cloud SQL       | db-f1-micro（東京）$0.014/時間 ≈ 月 $10.2 ＋ HDD 10GB ≈ 月 $1.2 → **合計 約 $11.5/月**（**停止中はディスク代のみ**） |
| Cloud Run       | 授業・発表で使う程度なら無料枠内の見込み                 |
| Cloud Storage   | 写真数百枚なら数円                                       |
| Secret Manager  | 無料枠内の見込み                                         |

> 注意：コンソールの作成画面のプリセット「サンドボックス」でも 2 vCPU / 8 GB（約 $100/月）になる。
> 必ず下のスクリプト（db-f1-micro）で作成すること。

使わない期間は Cloud SQL を停止すると費用を抑えられます：

```bash
gcloud sql instances patch smart-cloak-db --activation-policy=NEVER    # 停止
gcloud sql instances patch smart-cloak-db --activation-policy=ALWAYS   # 再開
```

## 手順（Cloud Shell で実行）

コンソール右上の「Cloud Shell をアクティブにする」で開いたターミナルで実行します。
設定値は `infra/config.sh`、各処理は `infra/` のスクリプトにあります。

```bash
git clone https://github.com/gerahertzjpn/smart-cloak.git
cd smart-cloak
make check         # 0. 自分の権限を確認（何も変更しない）
make create        # 1. API の有効化、Cloud SQL・DB・バケット・権限
make migrate-init  # 2. 001・002 のマイグレーションと seed.sql（マスタ）を Cloud SQL に適用
make secrets       # 3. app_user のパスワードとスタッフ用パスコードを入力（画面に表示されない）※要管理者権限
make deploy        # 4. ビルドして Cloud Run にデプロイ → URL が表示される ※要管理者権限
```

- `make create` は作成済みのものをスキップするので、途中で失敗しても再実行できる。
- `db/seed_test.sql`（テスト用のお客様）は本番には入れない。
- `db/seed.sql` のスタッフ名と棚は、本番前に実際の内容へ変更する（新しいSQLで更新する）。
- Cloud Run は「未認証の呼び出しを許可」で公開する（お客様の引換券ページのため）。
  スタッフ画面と API はスタッフ用パスコードで保護される。

### Cloud Run の設定（スクリプトが設定する内容）

| 名前             | 種類         | 値                                                              |
|------------------|--------------|-----------------------------------------------------------------|
| `DB_HOST`        | 環境変数     | `/cloudsql/project-pjwork12-ai07ae:asia-northeast1:smart-cloak-db` |
| `DB_NAME`        | 環境変数     | `smartcloak`                                                    |
| `DB_USER`        | 環境変数     | `app_user`                                                      |
| `PHOTO_BUCKET`   | 環境変数     | `smart-cloak-photos-pjwork12`                                   |
| `DB_PASSWORD`    | シークレット | `db-password`（latest）                                         |
| `STAFF_PASSCODE` | シークレット | `staff-passcode`（latest）                                      |

Cloud Run は既定のサービスアカウント `1062656635598-compute@developer.gserviceaccount.com` で動く。
必要な権限：Cloud SQL クライアント、Secret Manager のシークレット アクセサー、
バケットの Storage オブジェクト ユーザー（バケットの権限は `make create` が付与する）。

## 管理者（先生）に依頼すること

学生アカウントでは、Cloud SQL とバケットの操作はできるが、Cloud Run へのデプロイ、
Secret Manager、プロジェクトの権限変更はできない（`make check` で確認できる）。
デプロイする人のアカウントと、既定のサービスアカウントに次のロールが必要：

| 対象                                                     | ロール                                   | 理由 |
|----------------------------------------------------------|------------------------------------------|------|
| デプロイする学生のアカウント                             | Cloud Run 管理者（`roles/run.admin`）    | サービスの作成・公開 |
| 〃                                                       | Cloud Build 編集者（`roles/cloudbuild.builds.editor`） | ソースからのビルド |
| 〃                                                       | Artifact Registry 管理者（`roles/artifactregistry.admin`） | ビルドしたイメージの保存先の作成 |
| 〃                                                       | Secret Manager 管理者（`roles/secretmanager.admin`） | パスワードの安全な保存 |
| `1062656635598-compute@developer.gserviceaccount.com`    | Cloud SQL クライアント（`roles/cloudsql.client`） | アプリから DB への接続 |
| 〃                                                       | Secret Manager のシークレット アクセサー（`roles/secretmanager.secretAccessor`） | アプリがパスワードを読む |
| 〃                                                       | Cloud Run ビルダー（`roles/run.builder`） | ソースからのビルド（Cloud Build が使う） |

付与されたら `make check` で確認し、`make secrets` → `make deploy` を実行する。

## スキーマを変更したとき（新しいマイグレーション）

1. PR が `main` にマージされたら、DB担当が Cloud Shell で適用する：
   `bash infra/02-migrate.sh db/migrations/00N_xxx.sql`
2. 実行済みかどうかは Cloud SQL Studio で `SELECT * FROM schema_migrations;` を確認する。
3. **マイグレーションの適用 → サーバーのデプロイ（make deploy）** の順にする。

## 引換券メール（任意）

設定しない場合は、画面に表示される QR をお客様のスマートフォンで撮影していただく運用になる。

### VM の場合（今の本番）

> **独自ドメインが必要**：メールの本文に `…sslip.io` のリンクがあると、送信側の迷惑メール判定（SpamAssassin）で
> 止められることがある（実際に Proton で `550 5.7.0 Blocked by SpamAssassin` になった）。
> `infra/config.sh` の `VM_DOMAIN`（例：`cloak.yarik.tokyo`）を設定し、DNS で A レコードを固定IPに向けてから
> `make vm-deploy` を実行する。メールや引換券のリンクは、そのドメインになる（`PUBLIC_URL`）。

1. 送信用のアカウントを用意する。例：プロジェクト用の Gmail。
   - Google アカウントで **2段階認証** をオンにする。
   - 「**アプリ パスワード**」（16文字）を作る（Google アカウント → セキュリティ → アプリ パスワード）。
   - 学校の Google アカウントでは作れないことがあるので、個人の Gmail を新しく作るとよい。
2. Cloud Shell で `make vm-mail` を実行し、聞かれた順に入力する（Proton の独自ドメインのアドレスなら、ホストは `smtp.protonmail.ch`、ポートは `587`、パスワードは SMTP トークン）：
   送信に使うアドレス → アプリ パスワード（2回・表示されない）→ 確認のメールを送る自分のアドレス。
3. 「送信 OK」と表示され、自分のアドレスに見本の引換券メールが届けば完了（迷惑メールのフォルダも確認する）。

- パスワードは VM の `/etc/smart-cloak/app.env`（root だけが読める）にだけ保存される。GitHub・チャット・スライドには書かない。
- やめるとき：`make vm-mail-off`。`make vm-secrets` をやり直しても、メールの設定は消えない。
- Gmail から送れるのは1日500通まで（宴会1回なら十分）。

### Cloud Run の場合

Cloud Run に `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`MAIL_FROM` と、シークレット `SMTP_PASS` を追加する。
