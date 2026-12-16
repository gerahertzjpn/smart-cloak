#!/usr/bin/env bash
# VM の起動スクリプト（Compute Engine の startup-script。起動のたびに root で実行される）。
# 何度実行しても同じ状態になるように書いてある。
#   1. Caddy（HTTPS を自動で設定する Web サーバー）・git を Debian 公式リポジトリから、
#      Node.js 24 LTS を nodejs.org の公式配布物から導入（Debian の Node.js 20 は古く、依存パッケージが動かない）
#   2. アプリのコードを /opt/smart-cloak に取得
#   3. Caddy：https://<独自ドメイン>（あれば）と https://<IP>.sslip.io → アプリ（127.0.0.1:8080）
#   4. systemd：アプリを常駐させる（設定ファイル /etc/smart-cloak/app.env がある場合のみ起動）
set -euxo pipefail

REPO=https://github.com/gerahertzjpn/smart-cloak.git
APP_DIR=/opt/smart-cloak
NODE_MAJOR=24
md() { curl -fs -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/$1"; }
BRANCH=$(md instance/attributes/app-branch || echo main)
DOMAIN=$(md instance/attributes/app-domain || true) # 独自ドメイン（infra/config.sh の VM_DOMAIN）

# 1. ソフトウェア
if ! command -v git >/dev/null || ! command -v caddy >/dev/null; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y git caddy curl xz-utils
fi
if ! /usr/local/bin/node --version 2>/dev/null | grep -q "^v${NODE_MAJOR}\."; then
  tmp=$(mktemp -d)
  base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  file=$(grep -oE "node-v${NODE_MAJOR}\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz" "$tmp/SHASUMS256.txt" | head -n 1)
  curl -fsSL "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -)   # 改ざんされていないか確認
  tar -xJf "$tmp/$file" -C /usr/local --strip-components=1
  rm -rf "$tmp"
fi
/usr/local/bin/node --version

# 2. アプリ用ユーザーとコード
id cloak >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin cloak
if [ ! -d "$APP_DIR/.git" ]; then
  git clone "$REPO" "$APP_DIR"
  chown -R cloak:cloak "$APP_DIR"
fi
mkdir -p /etc/smart-cloak

# 3. Caddy（HTTPS 証明書は Let's Encrypt から自動取得）
IP=$(md instance/network-interfaces/0/access-configs/0/external-ip)
SITE="${IP//./-}.sslip.io"
# 独自ドメインがあれば両方で受け付ける（片方が学校のネットワークで開けなくても、もう片方で開ける）
cat > /etc/caddy/Caddyfile <<EOF
${DOMAIN:+$DOMAIN, }$SITE {
	encode gzip
	reverse_proxy 127.0.0.1:8080
}
EOF
systemctl enable caddy
systemctl restart caddy

# 4. アプリの常駐設定
cat > /etc/systemd/system/smart-cloak.service <<'EOF'
[Unit]
Description=Smart Cloak (Node.js)
After=network-online.target
Wants=network-online.target
ConditionPathExists=/etc/smart-cloak/app.env

[Service]
User=cloak
WorkingDirectory=/opt/smart-cloak
EnvironmentFile=/etc/smart-cloak/app.env
Environment=HOST=127.0.0.1 PORT=8080 REQUIRE_CLOUD_CONFIG=1 NODE_ENV=production
ExecStart=/usr/local/bin/node backend/src/server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
# 独自ドメインがあれば、メールや引換券のリンクは常にそのドメインにする（PUBLIC_URL）
mkdir -p /etc/systemd/system/smart-cloak.service.d
if [ -n "$DOMAIN" ]; then
  printf '[Service]\nEnvironment=PUBLIC_URL=https://%s\n' "$DOMAIN" > /etc/systemd/system/smart-cloak.service.d/domain.conf
else
  rm -f /etc/systemd/system/smart-cloak.service.d/domain.conf
fi
systemctl daemon-reload
systemctl enable smart-cloak

# 5. 指定ブランチに切り替えてから、コードを最新にして（設定ファイルがあれば）起動
#    （update.sh 自体がブランチ側にしかない場合があるため、先に切り替える）
sudo -u cloak -H git -C "$APP_DIR" fetch -q origin
sudo -u cloak -H git -C "$APP_DIR" checkout -q -B "$BRANCH" "origin/$BRANCH"
bash "$APP_DIR/infra/vm/update.sh" "$BRANCH"
echo "startup 完了：https://${DOMAIN:-$SITE}"
