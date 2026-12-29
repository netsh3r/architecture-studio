import { digest } from './repository.mjs'

// Отпечатки нужны и после перезапуска. Строки кода и аргументы в снимок не входят.
const cache = new WeakMap()
const categories = [
  ['filter', /\b(?:filter|reject|exclude|where|having|some|every|any|all)\b/i],
  ['condition', /\b(?:if|elif|unless|else|switch|case|when|guard|while)\b|[<>!=]=|&&|\|\||\?\?/],
  ['formula', /(?:[\w)\]]\s*[-+*/%]\s*[\w(]|[-+*/%]=)|\b(?:sum|min|max|avg|round|reduce)\s*\(/i],
  ['result', /\b(?:return|yield|throw|raise)\b|=>/],
]
const hashComments = new Set(['Python', 'Ruby', 'Shell', 'Bash', 'YAML', 'TOML', 'R'])
const passive = new Set([
  'Text',
  'Markdown',
  'JSON',
  'JSON Lines',
  'HTML',
  'CSS',
  'SCSS',
  'Less',
  'YAML',
  'TOML',
  'XML',
])
function tokens(text, language) {
  if (passive.has(language)) return {}
  const hash = hashComments.has(language)
  const sql = language === 'SQL'
  // Сохраняем литералы и границы слов. В Python значимы и уровни отступов.
  const pattern =
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|[\p{L}\p{N}_$]+|===?|!==?|>=|<=|&&|\|\||=>|\?\?|\S/gu
  const normal = []
  const signals = new Map()
  let block = false
  for (const row of text.split('\n')) {
    const values = []
    let cursor = 0
    if (block) {
      cursor = row.indexOf('*/') + 2
      if (cursor === 1) continue
      block = false
    }
    pattern.lastIndex = cursor
    for (const part of row.matchAll(pattern)) {
      if (part.index < cursor) continue
      if (!hash && row.startsWith('/*', part.index)) {
        cursor = row.indexOf('*/', part.index + 2) + 2
        if (cursor === 1) {
          block = true
          break
        }
        continue
      }
      if (hash ? part[0] === '#' : row.startsWith(sql ? '--' : '//', part.index)) break
      values.push(part[0])
    }
    if (!values.length) continue
    const code = values.join(' ')
    const expression = values.map((v) => (/^['"\x60]/.test(v) ? 'literal' : v)).join(' ')
    normal.push((language === 'Python' ? row.match(/^\s*/)[0] : '') + code)
    for (const [key, test] of categories) {
      if (!test.test(expression)) continue
      if (!signals.has(key)) signals.set(key, [])
      signals.get(key).push(code)
    }
  }
  return {
    normalized: digest(normal.join('\n')),
    signals: Object.fromEntries(
      Array.from(signals, ([key, rows]) => [key, digest(rows.join('\n'))]),
    ),
  }
}

export function fingerprints(map, index) {
  map.checks = map.files.map((f) => {
    const entry = index.entries.get(f.file)
    if (cache.has(entry)) return cache.get(entry)
    const text = entry.text
    const lines = text.split('\n')
    const checks = {
      hash: digest(text),
      ...(!f.support && f.language !== 'Text' ? tokens(text, f.language) : {}),
      methods: f.methods.map((m) => digest(lines.slice(m.line - 1, m.end).join('\n'))),
    }
    cache.set(entry, checks)
    return checks
  })
}

function signals(old, next) {
  if (!old?.signals || !next?.signals || old.normalized === next.normalized) return []
  return categories.flatMap(([key]) => (old.signals[key] === next.signals[key] ? [] : [key]))
}
export function logicHints(before, after, language) {
  return signals(tokens(before.join('\n'), language), tokens(after.join('\n'), language))
}

// Служебный id метода зависит от строки. Вставка комментария не добавляет новый метод или вызов.
function identities(file) {
  const counts = new Map()
  return file.methods.map((m) => {
    const name = JSON.stringify([m.type, m.name])
    const ordinal = counts.get(name) || 0
    counts.set(name, ordinal + 1)
    return name + ordinal
  })
}
function difference(left, right) {
  const a = new Set(left),
    b = new Set(right)
  return { added: b.difference(a).size, removed: a.difference(b).size }
}
function linkKeys(map) {
  const aliases = new Map()
  for (const file of map.files) {
    const names = identities(file)
    file.methods.forEach((m, i) => aliases.set(m.id, file.file + ':' + names[i]))
  }
  return map.links.map((e) =>
    JSON.stringify([
      aliases.get(e.from) || e.from,
      aliases.get(e.to) || e.to,
      e.type,
      e.action,
      e.route?.endpoint,
      e.route?.file,
    ]),
  )
}
const parts = (map) =>
  [
    ...map.units.filter((n) => !n.support),
    ...map.components.filter((n) => n.source),
    ...(map.tables || []),
  ].map((n) => n.id)
function fileTable(map) {
  return new Map(map.files.map((f, i) => [f.file, { f, check: map.checks?.[i] }]))
}

export function compareArchitecture(base, next, model) {
  if (base === next) return null
  const before = fileTable(base),
    after = fileTable(next)
  const rows = []
  const affected = new Set()
  const aliases = new Map()
  // При сверке с локальным индексом у тех же файлов нет групп ИИ.
  // Смена группировки сама по себе не является изменением исходника.
  const differentBuilders = !!base.architect !== !!next.architect
  const legacy = !base.checks && base.version !== next.version
  for (const path of new Set([...after.keys(), ...before.keys()])) {
    const old = before.get(path),
      current = after.get(path)
    const a = old?.f,
      b = current?.f
    if (
      a &&
      b &&
      old.check?.hash &&
      old.check.hash === current.check?.hash &&
      (differentBuilders || (a.unit === b.unit && a.part === b.part))
    )
      continue
    const file = b || a
    const left = a ? identities(a) : [],
      right = b ? identities(b) : []
    const known = new Map(left.map((key, i) => [key, i]))
    const remaining = new Set(right)
    for (const [i, key] of left.entries())
      if (!remaining.has(key)) {
        const m = a.methods[i]
        affected.add(m.id)
        if (m.owner) affected.add(m.owner)
      }
    const methods = []
    let structure =
      !a ||
      !b ||
      (!differentBuilders && (a.unit !== b.unit || a.part !== b.part)) ||
      left.length !== right.length ||
      JSON.stringify(a.types.map((t) => t.name)) !== JSON.stringify(b.types.map((t) => t.name))
    for (const [i, key] of right.entries()) {
      const j = known.get(key)
      const m = b.methods[i],
        prev = a?.methods[j]
      if (prev && prev.id !== m.id) aliases.set(prev.id, m.id)
      if (!prev || prev.endpoint !== m.endpoint) structure = true
      if (prev && (legacy || old.check?.methods[j] === current.check?.methods[i])) continue
      affected.add(m.id)
      if (prev) affected.add(prev.id)
      if (m.owner) affected.add(m.owner)
      methods.push({ name: m.name, type: m.type, line: m.line, scope: m.owner || b.id, id: m.id })
    }
    if (legacy && !structure) continue
    for (const f of [a, b])
      if (f)
        for (const id of [f.id, f.part, f.unit, f.support ? '@support' : '@system'])
          if (id) affected.add(id)
    const hints = !legacy && !file.support ? signals(old?.check, current?.check) : []
    rows.push({
      file: path,
      scope: file.id,
      kind: !a ? 'added' : !b ? 'removed' : 'changed',
      structure,
      hints,
      method: methods[0],
      methodCount: methods.length,
      formatting: !!old?.check?.normalized && old.check.normalized === current?.check?.normalized,
    })
  }
  if (!rows.length && !legacy) return null
  const blocks = difference(parts(base), parts(next))
  const links = difference(linkKeys(base), linkKeys(next))
  const token = digest(
    JSON.stringify([base.signature, next.signature, model, next.checks.map((c) => c.hash)]),
  )
  const review = {
    token,
    legacy,
    ...(base.architect && !next.architect && { localPreview: true }),
    blocks,
    links,
    files: rows,
    logic: rows.filter((r) => r.hints.length).length,
    structural: rows.filter((r) => r.structure).length,
    technical: rows.filter((r) => !r.structure && !r.hints.length).length,
  }
  return { review, affected, aliases }
}

export function reviewedView(before, after, diff, preview) {
  if (!diff) return after
  const { review, affected, aliases } = diff
  if (!preview)
    return {
      ...before,
      review,
      nodes: before.nodes.map((n) => (affected.has(n.id) ? { ...n, delta: 'changed' } : n)),
    }
  const rename = (id) => aliases.get(id) || id
  const key = (e) => JSON.stringify([rename(e.from), rename(e.to), e.type, e.action])
  const previous = new Map(before.nodes.map((n) => [rename(n.id), n]))
  const edges = new Map(before.links.map((e) => [key(e), e]))
  const nodes = after.nodes.map((n) => {
    const old = previous.get(n.id)
    previous.delete(n.id)
    const delta = !old ? 'added' : affected.has(n.id) ? 'changed' : undefined
    return delta ? { ...n, delta } : n
  })
  for (const n of previous.values()) nodes.push({ ...n, delta: 'removed', expandable: false })
  const links = after.links.map((e) => {
    const old = edges.get(key(e))
    edges.delete(key(e))
    return old?.count === e.count ? e : { ...e, delta: old ? 'changed' : 'added' }
  })
  for (const e of edges.values())
    links.push({ ...e, from: rename(e.from), to: rename(e.to), delta: 'removed' })
  return { ...after, review, preview: true, nodes, links }
}
