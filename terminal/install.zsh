#!/bin/zsh
set -eu
umask 077

source_dir=${0:A:h}
shared=$source_dir/../bridge/extension
base=$HOME/.local/share/kontur
profile=${ZDOTDIR:-$HOME}/.zshrc
[[ ! -L $profile && ! -L $base && $base != *' '* ]] || exit 1
mkdir -p "$base/run" "$base/python" "$base/bin" "$base/node_modules"
install -m 600 "$source_dir"/{runner,workspace,probes,events}.mjs "$base/"
install -m 600 "$source_dir"/{Observer.cs,observer.rs,observer.dart} "$base/"
dependencies=$source_dir/../node_modules
cp -R "$dependencies/kontur-parser" "$base/node_modules/"
install -m 600 "$dependencies"/tree-sitter-wasms/out/tree-sitter-{dart,rust,c_sharp}.wasm "$base/"
ln -sfn "$(command -v node)" "$base/node"
for engine in dotnet flutter cargo; do
  install -m 700 "$source_dir/adapter.zsh" "$base/bin/$engine"
done
install -m 600 "$source_dir"/{kontur.zsh,node.mjs,ruby.rb} "$base/"
install -m 600 "$shared"/{recorder.js,locals.js,trace.rb} "$base/"
install -m 600 "$source_dir/python/sitecustomize.py" "$base/python/"
install -m 600 "$shared/trace.py" "$base/python/_kontur_trace.py"

startup='[[ ! -r "$HOME/.local/share/kontur/kontur.zsh" ]] || source "$HOME/.local/share/kontur/kontur.zsh"'
if ! grep -Fqx -- "$startup" "$profile" 2>/dev/null; then
  if [[ -f $profile ]]; then cp -n "$profile" "$base/zshrc.before"; fi
  printf '\n%s\n' "$startup" >> "$profile"
fi
