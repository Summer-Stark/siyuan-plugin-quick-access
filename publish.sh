#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# 避免本机代理 7890 未启动导致 GitHub 失败
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy || true
export GIT_CONFIG_COUNT=2
export GIT_CONFIG_KEY_0=http.proxy
export GIT_CONFIG_VALUE_0=
export GIT_CONFIG_KEY_1=https.proxy
export GIT_CONFIG_VALUE_1=

OWNER="Summer-Stark"
REPO="siyuan-plugin-quick-access"
VERSION="$(python3 -c "import json;print(json.load(open('plugin.json'))['version'])")"

echo "==> version: $VERSION"
echo "==> check gh auth"
gh auth status

echo "==> build package.zip"
rm -f package.zip
zip -r package.zip plugin.json index.js index.css icon.png preview.png README.md README_zh_CN.md LICENSE i18n

echo "==> create or update GitHub repo"
if gh repo view "$OWNER/$REPO" >/dev/null 2>&1; then
  echo "repo exists"
else
  gh repo create "$OWNER/$REPO" --public --source=. --remote=origin --description "SiYuan plugin: FlowUs-style quick access dock"
fi

# ensure remote
if ! git remote get-url origin >/dev/null 2>&1; then
  git remote add origin "https://github.com/$OWNER/$REPO.git"
fi

echo "==> push main"
git push -u origin main

echo "==> create release $VERSION"
if gh release view "$VERSION" >/dev/null 2>&1; then
  echo "release exists, uploading asset..."
  gh release upload "$VERSION" package.zip --clobber
else
  gh release create "$VERSION" package.zip \
    --title "v$VERSION" \
    --notes "$(cat <<NOTE
## 快捷访问 $VERSION

- 文档面包屑 ⚡ 加入/移出快捷访问
- 左侧 Dock 一键打开
- 拖拽排序、悬停移除

首次上架请向 https://github.com/siyuan-note/bazaar 的 plugins.txt 提交：
\`$OWNER/$REPO\`
NOTE
)"
fi

echo "==> done"
echo "Repo: https://github.com/$OWNER/$REPO"
echo "Release: https://github.com/$OWNER/$REPO/releases/tag/$VERSION"
echo
echo "Next: fork siyuan-note/bazaar and add one line to plugins.txt:"
echo "  $OWNER/$REPO"
