# Executed by the application's login zsh only when no installed w2 was found.
set -eu
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null 2>&1 && [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  source "$HOME/.nvm/nvm.sh"
fi
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  print -u2 '缺少 Node.js/npm，请先安装 Node.js LTS（包含 npm）后重试。'
  exit 1
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)'; then
  print -u2 'Node.js 无法运行或版本低于 20，请安装 Node.js LTS 后重试。'
  exit 1
fi
# Recheck after loading the login environment; never upgrade an existing install.
if ! command -v w2 >/dev/null 2>&1; then
  cafe_global_root=$(npm root -g) || { print -u2 '无法读取 npm 全局目录，已取消自动安装，避免覆盖已有 Whistle。'; exit 1; }
  if [[ -z "$cafe_global_root" || -e "$cafe_global_root/whistle" ]]; then
    print -u2 '全局已存在 Whistle 但找不到可用的 w2。请检查 PATH 或手动修复现有安装；工具不会自动覆盖它。'
    exit 1
  fi
  if ! npm install -g whistle --no-audit --no-fund --fetch-retries=1 --fetch-timeout=30000 >&2; then
    print -u2 '自动安装 Whistle 失败，请检查网络或 npm 全局目录权限；也可手动执行 npm install -g whistle 后重试。'
    exit 1
  fi
fi
rehash
if ! command -v w2 >/dev/null 2>&1; then
  print -u2 'Whistle 已安装但找不到 w2，请检查 npm 全局可执行目录是否已加入 PATH。'
  exit 1
fi
whence -p w2
