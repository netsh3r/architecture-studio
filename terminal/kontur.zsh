#!/bin/zsh
autoload -Uz add-zsh-hook

function kontur_test_prepare() {
  emulate -L zsh
  [[ $KONTUR_AUTO != 0 && -z $KONTUR_TEST_SOCKET ]] || return 0
  local base=$HOME/.local/share/kontur
  [[ -d $base/run ]] || return 0
  local -a words
  words=(${(z)3})
  while [[ $words[1] =~ '^[a-zA-Z_][a-zA-Z0-9_]*=' ]]; do
    shift words
  done
  local command_name=${words[1]:t} argument=$words[2] engine
  case "$command_name:$argument" in
    dotnet:test|flutter:test|cargo:test) engine=compiled ;;
    node:--test|node:*.test.?*|node:*.spec.?*) engine=node ;;
    npm:test|npm:t|yarn:test|pnpm:test) engine=node ;;
    npm:run|pnpm:run) [[ $words[3] == (test|test:*) ]] && engine=node ;;
    jest:*|mocha:*|npx:jest|npx:mocha) engine=node ;;
    vitest:*|npx:vitest) engine=node ;;
    python*:-m) [[ $words[3] == (pytest|unittest) ]] && engine=python ;;
    pytest*:*|py.test:*) engine=python ;;
    ruby:*_test.rb|ruby:*_spec.rb|rspec:*) engine=ruby ;;
    bundle:exec) [[ $words[3] == rspec || $words[4] == *_test.rb ]] && engine=ruby ;;
    *) return 0 ;;
  esac
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local -A info
  local folder=${PWD:A} endpoint
  while [[ $folder != / ]]; do
    zstat -H info -- "$folder" 2>/dev/null || return 0
    endpoint=$base/run/$info[device]-$info[inode].sock
    [[ -S $endpoint ]] && break
    folder=${folder:h}
  done
  [[ -n $engine && -S $endpoint ]] || return 0
  kontur_test_environment "$engine" "$base" "$endpoint"
}

function kontur_test_environment() {
  emulate -L zsh
  local base=$2 variable prefix separator=' '
  case $1 in
    compiled) variable=PATH prefix=$base/bin separator=: ;;
    node) variable=NODE_OPTIONS prefix="--import=file://$base/node.mjs" ;;
    python) variable=PYTHONPATH prefix=$base/python separator=: ;;
    ruby) variable=RUBYOPT prefix="-r$base/ruby.rb" ;;
  esac
  typeset -g _kontur_variable=$variable
  typeset -g _kontur_exists=${+parameters[$variable]}
  typeset -g _kontur_previous=${(P)variable}
  [[ -n $_kontur_previous ]] || separator=''
  typeset -g _kontur_setting="$prefix$separator$_kontur_previous"
  export "$variable=$_kontur_setting"
  export KONTUR_TEST_SOCKET=$3
}

function kontur_test_restore() {
  [[ -n $_kontur_variable ]] || return 0
  if [[ ${(P)_kontur_variable} == "$_kontur_setting" ]]; then
    if (( _kontur_exists )); then
      export "$_kontur_variable=$_kontur_previous"
    else
      unset "$_kontur_variable"
    fi
  fi
  unset _kontur_variable _kontur_exists _kontur_previous _kontur_setting
  unset KONTUR_TEST_SOCKET
}

add-zsh-hook preexec kontur_test_prepare
add-zsh-hook precmd kontur_test_restore
