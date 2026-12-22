#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="$HOME/.nvm/versions/node/v22.17.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
port=''
for candidate in {4317..4323}; do
  url=http://127.0.0.1:$candidate
  if [[ "$(curl -fs --max-time 1 "$url/health")" == kontur-studio ]]; then
    if [[ "$(curl -fs --max-time 1 "$url/build-status")" == current ]]; then
      open "$url" && exit 0
    fi
  elif [[ -z "$port" ]] && ! nc -z 127.0.0.1 "$candidate"; then
    port=$candidate
  fi
done
[[ -n "$port" ]] || { echo "Нет свободного порта для Контура"; exit 1; }
url=http://127.0.0.1:$port
command -v node >/dev/null || { echo "Для запуска нужен Node.js 22 или новее"; exit 1; }
(for n in {1..60}; do sleep .25; if [[ "$(curl -fs --max-time 1 "$url/health")" == kontur-studio ]]; then open "$url"; break; fi; done) &
PORT=$port exec node server.mjs
