import { basename, dirname, join } from 'node:path'
import { socketRoutes } from './sockets.mjs'
import { routerPaths } from './python.mjs'

export function routeIndex(entries, files, ownerAt) {
  return {
    socket: socketRoutes(entries, files),
    mounts: routerPaths(entries, files),
    local: swiftRoutes(entries, files, ownerAt),
  }
}

export function axumHandler(file, handler, files) {
  const parts = handler.split('::')
  const name = parts.pop()
  let module = file
  if (parts.length) {
    const root = dirname(file)
    const dir = /^(lib|main|mod)\.rs$/.test(basename(file)) ? root : file.slice(0, -3)
    const base = join(dir, ...parts)
    const matches = [base + '.rs', join(base, 'mod.rs')].filter((p) => files.has(p))
    if (matches.length !== 1) return
    module = matches[0]
  }
  const matches = files.get(module).filter((fn) => fn.name === name && !fn.testOnly)
  if (matches.length === 1) return matches[0]
}

// Axum допускает несколько методов на пути и квалифицированное имя обработчика.
export function axumRoutes(file, lines, index, files) {
  if (!lines[index].includes('.route(')) return []
  const call = lines
    .slice(index, index + 8)
    .join('\n')
    .match(/\.route\(\s*"([^"]+)"\s*,\s*((?:\.?(?:get|post|patch|put|delete)\(\s*[\w:]+\s*\)\s*)+)/)
  if (!call) return []
  const routes = []
  for (const [, verb, handler] of call[2].matchAll(
    /(get|post|patch|put|delete)\(\s*([\w:]+)\s*\)/g,
  )) {
    const fn = axumHandler(file, handler, files)
    if (fn) routes.push({ path: call[1], fn, method: verb.toUpperCase() })
  }
  return routes
}

// Для локального Swift-сервера требуются адрес слушателя, порт и ветка диспетчера путей.
function swiftRoutes(entries, files, ownerAt) {
  const listeners = new Map()
  for (const [file, members] of files) {
    if (!file.endsWith('.swift')) continue
    const text = entries.get(file).text
    if (!text.includes('127.0.0.1') || !text.includes('NWListener')) continue
    const type = basename(file, '.swift')
    const port = text.match(/\bport\s*:\s*UInt16\s*=\s*(\d{2,5})/)?.[1]
    if (port && text.includes('class ' + type)) listeners.set(members[0].unit + ':' + type, port)
  }
  const routes = []
  for (const [file, members] of files) {
    if (!file.endsWith('.swift')) continue
    const text = entries.get(file).text
    for (const match of text.matchAll(
      /=\s*(?:try\s+)?(\w+)\([^)\n]*\)\s*\{\s*(\w+)\s+in\s*switch\s+\2\.path\s*\{([^]*?)\n\s*default:/g,
    )) {
      const port = listeners.get(members[0].unit + ':' + match[1])
      if (!port) continue
      const start = text.slice(0, match.index).split('\n').length
      const fn = ownerAt(members, start)
      if (!fn) continue
      const offset = match[0].slice(0, match[0].indexOf(match[3])).split('\n').length - 1
      for (const [i, line] of match[3].split('\n').entries()) {
        if (!/^\s*case /.test(line)) continue
        for (const [, path] of line.matchAll(/"(\/[\w./-]+)"/g))
          routes.push({ fn, port, path, line: start + offset + i })
      }
    }
  }
  return routes
}

// Два обычных вида JS-клиентов — fetch(BASE + path) и request(method, path) внутри фабрики.
export function prefixedRequest(state, target, args) {
  const direct = target.source.match(
    /\bfetch\s*\(\s*(\w+)\s*\+\s*(\w+)\s*,\s*\{\s*method\s*:\s*['"](\w+)['"]/,
  )
  const request = args?.match(
    /^\(\s*['"](GET|PUT|POST|DELETE|PATCH)['"]\s*,\s*['"\x60](\/[^'"\x60]*)['"\x60]/,
  )
  if (!direct && !request) return
  const text = state.entries.get(target.file).text
  const constants = new Map(
    Array.from(text.matchAll(/\bconst\s+(\w+)\s*=\s*['"]([^'"]+)['"]/g), (m) => [m[1], m[2]]),
  )
  if (direct) {
    const path = args?.match(/^\(\s*['"\x60](\/[^'"\x60]+)['"\x60]/)?.[1]
    const base = constants.get(direct[1])
    if (
      path &&
      /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(base) &&
      target.source.match(/\(\s*(\w+)/)?.[1] === direct[2]
    ) {
      return { path: base + path, method: direct[3] }
    }
    return
  }
  const template = target.source.match(/(\w+)\(\x60\$\{(\w+)\}\$\{(\w+)\}\x60\s*,\s*\{\s*method\b/)
  if (
    !template ||
    !target.calls.some((id) => {
      const fn = state.symbols.get(id)
      return fn?.name === template[1] && /\bfetch\s*\(/.test(fn.source)
    })
  )
    return
  const params = target.source.match(/\(\s*method\s*,\s*(\w+)/)
  if (params?.[1] !== template[3]) return
  const bindings = [...text.matchAll(/function\s+\w+\(\s*(\w+)\s*=\s*(\w+)/g)].filter(
    (m) => m[1] === template[2],
  )
  const base = bindings.length === 1 && constants.get(bindings[0][2])
  if (typeof base === 'string' && base.startsWith('/'))
    return { path: base + request[2], method: request[1] }
}
