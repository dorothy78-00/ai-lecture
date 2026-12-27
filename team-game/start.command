#!/bin/bash
# 맥에서 더블클릭하면 설치하고, 서버를 켜고, 큰 화면을 엽니다.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js가 없어요. 열리는 페이지에서 LTS 버전을 설치한 뒤 다시 더블클릭해 주세요."
  open "https://nodejs.org/"
  read -r -p "엔터를 누르면 닫힙니다."
  exit 1
fi

if [ ! -f node_modules/socket.io/package.json ] || [ ! -f node_modules/express/package.json ] || [ ! -f node_modules/qrcode/package.json ]; then
  echo "처음 한 번만 필요한 것을 설치합니다..."
  if ! npm install --no-audit --no-fund; then
    echo "설치하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요."
    read -r -p "엔터를 누르면 닫힙니다."
    exit 1
  fi
fi

echo "서버를 켭니다. 게임하는 동안 이 창을 닫지 마세요. 창을 닫으면 서버가 꺼집니다."
node server.js --open
read -r -p "엔터를 누르면 닫힙니다."
