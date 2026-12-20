#!/bin/zsh
local_base=$0:A:h:h
export PATH="${PATH#*:}"
exec "$local_base/node" "$local_base/runner.mjs" "$0:t" "$@"
