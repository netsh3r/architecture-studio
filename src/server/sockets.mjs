function* shellExports(file, text) {
  const base = text.match(/^\s*(?:local )?(\w+)=\$HOME\/([\w./-]+)$/m)
  const path = text.match(/^\s*(\w+)=\$(\w+)\/([\w./-]+)\/\$(\w+)\[device\]-\$\4\[inode\]\.sock$/m)
  if (!base || !path || path[2] !== base[1]) return
  const functions = text.matchAll(/^function (\w+)\(\) \{([^]*?)^\}/gm)
  for (const fn of functions) {
    const binding = fn[2].match(/^[ \t]*export (\w+)=\$(\d+)$/m)
    if (!binding) continue
    const calls = new RegExp('^[ \\t]*' + fn[1] + '[ \\t]+(.+)$', 'gm')
    for (const call of text.matchAll(calls)) {
      const value = call[1].split(/\s+/)[Number(binding[2]) - 1]
      if (value?.replaceAll('"', '') !== '$' + path[1]) continue
      const line = text.slice(0, call.index).split('\n').length
      yield { file, line, key: binding[1], directory: base[2] + '/' + path[3] }
    }
  }
}

function listener(text) {
  if (!text.includes('node:net') || !/\{\s*dev,\s*ino\s*\}\s*=\s*statSync\(/.test(text)) return
  const base = text.match(/const (\w+) = join\(homedir\(\)((?:, ['"][\w.-]+['"])+)\)/)
  const path = text.match(/const (\w+) = join\((\w+), dev \+ ['"]-['"] \+ ino \+ ['"]\.sock['"]\)/)
  if (!base || !path) return
  const fallback = new RegExp('\\b' + path[2] + '\\s*=\\s*' + base[1] + '\\b')
  if (path[2] !== base[1] && !fallback.test(text)) return
  const listen = text.match(new RegExp('\\.listen\\(' + path[1] + '\\)'))
  if (!listen) return
  const directory = base[2]
    .split(', ')
    .slice(1)
    .map((part) => part.slice(1, -1))
    .join('/')
  return { directory, line: text.slice(0, listen.index).split('\n').length }
}

export function socketRoutes(entries, files) {
  const bindings = []
  const servers = []
  for (const [file, members] of files) {
    const { text } = entries.get(file)
    if (!text.includes('.sock') || members[0].unit.endsWith('_tests')) continue
    if (/\.(zsh|sh)$/.test(file)) bindings.push(...shellExports(file, text))
    if (!/\.[cm]?[jt]s$/.test(file)) continue
    const server = listener(text)
    if (server) servers.push({ ...server, members })
  }
  const byKey = Map.groupBy(bindings, (item) => item.key)
  return (key) => {
    const options = byKey.get(key)
    if (options?.length !== 1) return
    const [binding] = options
    const matches = servers.filter((server) => server.directory === binding.directory)
    if (matches.length === 1) return { ...matches[0], binding }
  }
}
