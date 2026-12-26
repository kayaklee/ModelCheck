#!/bin/sh
# Run as the Jenkins agent user on Debian 13 amd64. Everything lives on the agent work volume.
set -eu
umask 077
unset API_KEY MODEL_CHECK_API_KEY
revision=3231a99c1662b79a58c3a76d164baf4adfdec43f
prefix=/home/jenkins/agent/model-check
release="$prefix/$revision"
if [ -f "$release/ready" ]; then
  echo "ModelCheck $revision is ready"
  exit 0
fi
test "$(uname -m)" = x86_64
mkdir -p "$prefix"
stage=$(mktemp -d "$prefix/.install.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
cd "$stage"
mkdir runtime app clients
fetch() {
  curl -fsSL --proto '=https' --retry 3 --max-time 300 "$1" -o "$2"
  printf '%s  %s\n' "$3" "$2" | "${4:-sha256sum}" -c -
}
fetch https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.gz node.tgz \
  dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
tar -xzf node.tgz -C runtime --strip-components=1
export PATH="$stage/runtime/bin:$stage/clients/node_modules/.bin:$PATH"
fetch "https://codeload.github.com/kayaklee/ModelCheck/tar.gz/$revision" app.tgz \
  bcb8f74dc5240bf34af42e3bc7bc6012ed4fb6746e8929a6997ff4b91396fedb
tar -xzf app.tgz -C app --strip-components=1
export npm_config_cache="$stage/npm-cache"
(
  cd app
  npm ci --no-audit --no-fund
  npm run build
  npm prune --omit=dev --no-audit --no-fund
)
npm install --prefix clients --include=optional --no-fund --no-audit \
  @openai/codex@0.180.0 @anthropic-ai/claude-code@2.1.358
fetch 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.4-4620199824064512/linux-x64/cli_linux_x64.tar.gz' agy.tgz \
  ec5844c3130cd78b9ccdb10ec9bf6f6ec960933b4cc3efe7c23c6a80b4635591d2a4b3cc9d8e25c5afe0b60adddca3452cbea67112bade42f09240ad5e1d3272 sha512sum
tar -xzf agy.tgz antigravity
install -m 0755 antigravity runtime/bin/agy
node --version
codex --version
claude --version
agy --version
node app/scripts/smoke-harnesses.mjs

# Resolve browser libraries using the agent's Debian keyring. Download and unpack locally,
# without running package installation scripts or changing the system package database.
mkdir -p apt/lists/partial apt/archives/partial apt/empty browser
echo 'deb [signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] https://deb.debian.org/debian trixie main' > apt/sources.list
echo 'deb [signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] https://deb.debian.org/debian-security trixie-security main' >> apt/sources.list
cat > apt/local.conf <<EOF
Dir::Etc::Parts "$stage/apt/empty";
Dir::Etc::main "/dev/null";
Dir::Etc::sourcelist "$stage/apt/sources.list";
Dir::Etc::sourceparts "$stage/apt/empty";
Dir::State::lists "$stage/apt/lists";
Dir::Cache "$stage/apt";
Dir::Log "$stage/apt";
Debug::NoLocking "true";
Acquire::Languages "none";
Acquire::Retries "3";
EOF
export APT_CONFIG="$stage/apt/local.conf"
apt-get -qq update
apt-get -qq --download-only --no-install-recommends -y install chromium-headless-shell fonts-noto-cjk
for package in apt/archives/*.deb; do dpkg-deb -x "$package" browser; done
cat > runtime/bin/chromium <<'SH'
#!/bin/sh
root=$(cd "$(dirname "$0")/../../browser" && pwd)
lib="$root/usr/lib/x86_64-linux-gnu"
export LD_LIBRARY_PATH="$lib:$lib/pulseaudio:$root/usr/lib/chromium"
export FONTCONFIG_FILE="$root/fonts.conf"
exec "$root/usr/lib/chromium/chromium-headless-shell" "$@"
SH
chmod 755 runtime/bin/chromium
printf '<fontconfig><include>/etc/fonts/fonts.conf</include><dir>%s/browser/usr/share/fonts</dir></fontconfig>\n' "$release" > browser/fonts.conf
chromium --version
rm -rf apt npm-cache antigravity app.tgz node.tgz agy.tgz
touch ready
cd "$prefix"
mv -T "$stage" "$release"
trap - EXIT
echo "Ready: $release"
