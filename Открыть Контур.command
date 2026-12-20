#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="$HOME/.nvm/versions/node/v22.17.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
url=http://127.0.0.1:4317
if [[ "$(curl -fs --max-time 1 "$url/health")" == kontur-studio ]]; then
  open "$url" && exit 0
fi
command -v node >/dev/null || { echo "Для запуска нужен Node.js 22 или новее"; exit 1; }
(for n in {1..60}; do sleep .25; if [[ "$(curl -fs --max-time 1 "$url/health")" == kontur-studio ]]; then open "$url"; break; fi; done) &
PORT=4317 exec node server.mjs
