import { pathKey, proxyRoutes } from '../evidence.mjs'

export function caller(file, line) {
  const methods = file.methods.filter((m) => m.line <= line && line <= m.end && !m.testOnly)
  return methods.sort((a, b) => a.end - a.line - (b.end - b.line))[0]?.id || file.id
}

// Совпадение пути само по себе не доказывает вызов. Передаём варианты на проверку ИИ.
export function routeCandidates(index, map) {
  const files = map.files.filter((f) => !f.support)
  const endpoints = files.flatMap((file) => {
    return file.methods.flatMap((method) => {
      if (!method.endpoint || method.testOnly) return []
      const [verb, path] = method.endpoint.split(' ')
      return path ? [{ file, method, verb, path }] : []
    })
  })
  const modules = Map.groupBy(index.functions, (fn) => fn.file)
  const proxies = proxyRoutes(index.entries, modules)
  const seen = new Set()
  for (const edge of map.links) {
    if (edge.type === 'HTTP_REQUEST') seen.add(edge.source.file + ':' + edge.source.line)
  }
  const candidates = []
  for (const file of files) {
    if (!/^(Dart|TypeScript|TSX|JavaScript|Vue|Swift|Kotlin|Python)$/.test(file.language)) continue
    const lines = index.entries.get(file.file).text.split('\n')
    for (const [i, text] of lines.entries()) {
      if (/^\s*(?:\/\/|#|\*)/.test(text)) continue
      const isDeclaration =
        /^\s*(?:@|(?:app|router|server)\.(?:get|post|put|delete|patch|route)\s*\()/i
      if (isDeclaration.test(text)) continue
      const url = text.match(/['"\x60](\/[^'"\x60\s]+)['"\x60]/)?.[1]
      if (!url || url.startsWith('//')) continue
      const line = i + 1
      const continuation = /^\s*['"\x60]/.test(text)
      const previous = continuation ? [line, i, i - 1] : [line]
      if (previous.some((n) => seen.has(file.file + ':' + n))) continue
      const key = pathKey(url)
      const matches = endpoints.filter(
        ({ path, file }) =>
          path === key || (file.language === 'C#' && path.toLowerCase() === key.toLowerCase()),
      )
      const context = lines.slice(Math.max(0, i - 2), i + 1).join('\n')
      const explicit = (text + (lines[i + 1] || '')).match(/method\s*:\s*['"](\w+)/i)?.[1]
      const verb =
        explicit ||
        context.match(
          /\.(get|put|post|patch|delete)\(\s*(?:\w+\.resolve\(\s*)?['"\x60]\/[^\n]*$/i,
        )?.[1]
      const targets = matches.filter((m) => {
        if (m.file === file && m.method.line === line) return false
        return !verb || m.verb === verb.toUpperCase()
      })
      const choices = targets.filter(
        (target) => targets.filter((other) => other.verb === target.verb).length === 1,
      )
      if (!choices.length) continue
      const via = proxies.filter((p) => file.file.startsWith(p.folder) && key.startsWith(p.prefix))
      if (via.length > 1) continue
      const source = { file: file.file, line }
      for (const target of choices) {
        candidates.push({ file, source, target, proxy: via[0], verb })
        if (candidates.length === 200) return candidates
      }
    }
  }
  return candidates
}

export function attachRoute(map, { file, source, target, proxy }) {
  const edge = { type: 'HTTP_REQUEST', action: 'HTTP', architect: true, inferred: true }
  const from = caller(file, source.line)
  const location = { file: target.file.file, line: target.method.line }
  const end = {
    to: target.method.id,
    target: location,
    route: { ...location, endpoint: target.method.endpoint },
  }
  if (proxy) {
    const id = 'file:' + proxy.fn.file
    const via = { file: proxy.fn.file, line: proxy.line }
    map.links.push({ ...edge, from, source, to: id, target: via })
    map.links.push({ ...edge, ...end, from: id, source: via, via: source })
  } else {
    map.links.push({ ...edge, ...end, from, source })
  }
}
