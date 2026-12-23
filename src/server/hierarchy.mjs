import { basename } from 'node:path'
import { createHash } from 'node:crypto'
import { rulesFor } from './rules.mjs'

const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 24)
const auxiliary =
  /(?:^|\/)(?:__tests__|tests?|integration_checks|specs?|fixtures?|__mocks__|mocks?|docs?|examples?|samples?|benchmarks?|openspec|storybook|prototypes?)(?:\/|$)|(?:^|\/)test_[^/]+\.py$|[._](?:spec|test|stories)\./i
const relations = new Set([
  'CALLS',
  'IMPORTS',
  'STARTS',
  'HTTP_REQUEST',
  'SOCKET',
  'PUBLISHES',
  'CONSUMES',
  'READS',
  'WRITES',
  'ACCESSES',
])
const rank = {
  HTTP_REQUEST: 0,
  STARTS: 1,
  SOCKET: 1,
  PUBLISHES: 2,
  CONSUMES: 2,
  READS: 3,
  WRITES: 3,
  ACCESSES: 4,
  CALLS: 5,
  IMPORTS: 6,
}
const location = (file, line = 1) => ({ file, line })
const title = (origin) =>
  basename(origin.replace(/^@part:/, ''))
    .replace(/\.[a-z0-9]+$/i, '')
    .replaceAll('_', ' ')
const unitOrder = [
  'client',
  'mobile',
  'native',
  'service',
  'worker',
  'proxy',
  'database',
  'cache',
  'queue',
  'external',
  'library',
]

// Стабильные исходные ID связывают уровни. Тексты исходников остаются только в локальном индексе.
export function buildHierarchy(index) {
  const { facts, sourceModel, entries } = index
  const groups = new Map(facts.nodes.filter((n) => n.type === 'UNIT').map((n) => [n.id, n]))
  const files = new Map()
  const parts = new Map()
  const symbols = new Map()
  const anchors = new Map()
  const scores = new Map()
  function anchor(id, ref, score) {
    if (!id || scores.get(id) >= score) return
    scores.set(id, score)
    anchors.set(id, ref)
  }
  const owners = new Map()
  const modules = new Map()
  for (const f of facts.nodes) {
    if (f.type !== 'FILE') continue
    const role = groups.get(f.unit)?.role
    const support =
      !f.unit ||
      role === 'tests' ||
      role === 'scripts' ||
      auxiliary.test(f.file) ||
      /(^|\/)(?:[^/]*Dockerfile[^/]*|[^/]+\.service|Package\.swift|(?:requirements[^/]*\.txt)|scripts\/[^/]+\.swift|build\.rs|ci\/.*)$/i.test(
        f.file,
      )
    const file = {
      id: f.id,
      file: f.file,
      language: f.language,
      unit: f.unit,
      part: f.component,
      support,
      methods: [],
    }
    files.set(f.file, file)
    owners.set(f.id, file)
    if (!f.component) continue
    if (!parts.has(f.component))
      parts.set(f.component, {
        id: f.component,
        unit: f.unit,
        name: title(f.origin),
        basis: f.basis,
        files: [],
      })
    parts.get(f.component).files.push(f.file)
    if (support) continue
    const start = /(?:^|\/)(main|app|server|index|program)\.[^/]+$/i.test(f.file)
    const signal = entries
      .get(f.file)
      .text.match(
        /^[ \t]*(?:(?:const|let|var)\s+)?(?:\w+\s*=\s*)?(?:createApp|createRoot|FastAPI|Flask|uvicorn\.run|createServer)\s*\(|^[ \t]*(?:(?:static|async)\s+)?(?:func|fn|fun|def)\s+main\(/m,
      )
    const score = signal && start ? 12 : signal ? 9 : start ? 8 : 1
    const ref = location(
      f.file,
      signal ? entries.get(f.file).text.slice(0, signal.index).split('\n').length : 1,
    )
    anchor(f.unit, ref, score)
    anchor(f.component, ref, score)
  }
  for (const fn of index.functions) {
    const file = files.get(fn.file)
    if (fn.module) {
      modules.set(fn.id, file.id)
      continue
    }
    const method = {
      id: fn.id,
      name: fn.name,
      line: fn.line,
      end: fn.end,
      type: fn.typeName,
      endpoint: fn.endpoint,
    }
    file.methods.push(method)
    owners.set(fn.id, file)
    symbols.set(fn.id, method)
    if (file.support) continue
    const score = fn.endpoint ? 4 : /^(?:main|run|serve)$/.test(fn.name) ? 6 : 2
    anchor(file.unit, location(fn.file, fn.line), score)
    anchor(file.part, location(fn.file, fn.line), score)
  }
  const links = []
  for (const edge of facts.edges) {
    if (!relations.has(edge.type)) continue
    const from = modules.get(edge.source) || edge.source
    const to = modules.get(edge.target) || edge.target
    const left = owners.get(from),
      right = owners.get(to)
    const support = !!(left?.support || right?.support)
    const source = location(edge.file, edge.line)
    if (!support) {
      if (!left) anchor(from, source, 1)
      if (!right) anchor(to, source, 1)
      if (!right && edge.connectionFile)
        anchor(to, location(edge.connectionFile, edge.connectionLine), 2)
    }
    links.push({
      from,
      to,
      type: edge.type,
      action: edge.projection?.label,
      source,
      support,
      route: edge.route,
      target: right ? location(right.file, edge.entryLine || symbols.get(to)?.line) : undefined,
      via: edge.connectionFile
        ? location(edge.connectionFile, edge.connectionLine)
        : edge.registrationSource,
    })
  }
  const resources = new Map(index.resources.map((n) => [n.id, n]))
  const runtimeFiles = Map.groupBy(
    [...files.values()].filter((f) => !f.support),
    (f) => f.unit,
  )
  const units = sourceModel.nodes
    .map((n) => {
      const resource = resources.get(n.id)
      const unresolved = resource && !resource.identified && n.kind === 'database'
      const base = n.name.replace(/ · [\da-f]{6}$/, '')
      const pool = anchors.get(n.id)?.file
      const name = unresolved
        ? base + ' · без привязки'
        : resource?.identified && n.kind === 'database' && scores.get(n.id) === 2
          ? base + ' · ' + pool.split('/').slice(-2).join('/')
          : n.name
      const tech = resource
        ? n.tech
        : unique((runtimeFiles.get(n.id) || []).map((f) => f.language))
            .slice(0, 4)
            .join(' · ')
      return {
        id: n.id,
        name,
        kind: n.kind,
        role: groups.get(n.id)?.role,
        tech,
        source: anchors.get(n.id),
        support: !anchors.has(n.id),
        uncertain: !!resource && !resource.identified,
      }
    })
    .sort((a, b) => unitOrder.indexOf(a.kind) - unitOrder.indexOf(b.kind))
  const components = [...parts.values()].map((p) => ({ ...p, source: anchors.get(p.id) }))
  const rules = rulesFor(index)
  const signature = digest(
    JSON.stringify([3, index.version, rules.text, units, components, links, [...files.values()]]),
  )
  const map = {
    schemaVersion: 3,
    version: index.version,
    signature,
    project: sourceModel.title,
    languages: rules.languages,
    units,
    components,
    files: [...files.values()],
    links,
    unresolved: facts.unresolved,
    excluded: facts.excluded,
    errors: index.errors,
    analyses: [],
  }
  const { nodes, links: summary } = hierarchyView(map)
  map.overview = { nodes, links: summary }
  return map
}

const scopeTypes = ['C2', 'C3', 'C4', 'Методы']
const count = (items) => items.reduce((sum, f) => sum + f.methods.length, 0)
const unique = (items) => [...new Set(items)]
const shortName = (file) => basename(file)
const supportLabel = 'Тесты и служебные файлы'

export function searchHierarchy(map, query) {
  const text = String(query || '')
    .trim()
    .toLowerCase()
  if (!text) return []
  const hits = []
  for (const f of map.files) {
    if (f.file.toLowerCase().includes(text)) hits.push({ file: f.file, line: 1, scope: f.id })
    for (const m of f.methods) {
      if (m.name.toLowerCase().includes(text) || m.endpoint?.toLowerCase().includes(text)) {
        hits.push({ file: f.file, line: m.line, name: m.name, scope: f.id, method: m.id })
      }
    }
  }
  return hits.slice(0, 100)
}

// Для экрана возвращаем только один уровень. Межуровневые переходы сохраняют обе строки вызова.
export function hierarchyView(map, scope = '') {
  const units = new Map(map.units.map((n) => [n.id, n]))
  const parts = new Map(map.components.map((n) => [n.id, n]))
  const files = new Map(map.files.map((n) => [n.id, n]))
  const file = files.get(scope)
  const part = parts.get(file?.part || scope)
  const unit = units.get(part?.unit || scope)
  const extra = scope === '@support'
  if (scope && !unit && !part && !file && !extra)
    throw Error('Состав проекта изменился. Вернитесь к обзору.')
  const level = file ? 3 : part || extra ? 2 : unit ? 1 : 0
  const active = map.files.filter((f) => !f.support)
  const children = (f) => (level === 0 ? f.unit : level === 1 ? f.part : level === 2 ? f.id : null)
  const own = map.files.filter((f) =>
    extra
      ? f.support
      : file
        ? f.id === file.id
        : !f.support && (!unit || f.unit === unit.id) && (!part || f.part === part.id),
  )
  const grouped = Map.groupBy(own, children)
  const duplicates = Map.groupBy(own, (f) => shortName(f.file))
  const leaf = (f) => ({
    id: f.id,
    name: duplicates.get(shortName(f.file)).length > 1 ? f.file : shortName(f.file),
    source: location(f.file),
    tech: f.language,
    kind: 'file',
  })
  const data =
    level === 0
      ? map.units.filter((n) => !n.support)
      : level === 1
        ? map.components.filter((p) => p.unit === scope && grouped.has(p.id))
        : level === 2
          ? own.map(leaf)
          : file.methods.map((m) => ({
              id: m.id,
              name: m.type ? m.type + '.' + m.name : m.name,
              tech: m.endpoint || file.language,
              source: location(file.file, m.line),
              kind: 'method',
              end: m.end,
            }))
  const nodes = data.map(({ files, ...n }) => {
    const members = grouped.get(n.id) || []
    return {
      ...n,
      kind: n.kind || 'component',
      files: members.length,
      methods: count(members),
      languages: unique(members.map((f) => f.language)).slice(0, 4),
      expandable: level < 3 && members.length > 0 && (level !== 2 || members[0].methods.length > 0),
    }
  })
  const names = new Map(nodes.map((n) => [n.id, n.name]))
  const owners = new Map()
  for (const f of map.files) {
    const id = children(f)
    owners.set(f.id, id)
    for (const m of f.methods) owners.set(m.id, level === 3 ? m.id : id)
  }
  const allNames = new Map([...units, ...parts].map(([id, n]) => [id, n.name]))
  if (file)
    for (const f of map.files) {
      allNames.set(f.id, shortName(f.file))
      for (const m of f.methods) allNames.set(m.id, shortName(f.file) + ' · ' + m.name)
    }
  const edges = new Map()
  for (const e of map.links) {
    if (e.support && !extra && !file?.support) continue
    const from = owners.get(e.from) || e.from
    const to = owners.get(e.to) || e.to
    if (from === to || (!names.has(from) && !names.has(to))) continue
    const action = e.action || e.type
    const key = JSON.stringify([from, to, action])
    if (!edges.has(key))
      edges.set(key, {
        id: digest(key),
        from,
        to,
        action,
        type: e.type,
        fromName: names.get(from) || allNames.get(from) || shortName(e.source.file),
        toName: names.get(to) || allNames.get(to) || shortName(e.target?.file || to),
        count: 0,
        refs: [],
      })
    const link = edges.get(key)
    link.count++
    if (link.refs.length < 8)
      link.refs.push({ source: e.source, target: e.target, via: e.via, route: e.route })
  }
  const links = [...edges.values()].sort((a, b) => rank[a.type] - rank[b.type] || b.count - a.count)
  const trail = [{ id: '', name: map.project }]
  if (extra || file?.support) trail.push({ id: '@support', name: supportLabel })
  else for (const n of [unit, part]) if (n) trail.push({ id: n.id, name: n.name })
  if (file) trail.push({ id: file.id, name: shortName(file.file) })
  const analysis = map.analyses.find((a) => a.scope === scope)
  return {
    scope,
    level: scopeTypes[level],
    version: map.version,
    signature: map.signature,
    trail,
    nodes,
    links,
    languages: map.languages,
    analysis,
    errors: map.errors,
    gaps: map.unresolved.slice(0, 40),
    stats: {
      files: map.files.length,
      methods: count(map.files),
      support: map.files.length - active.length,
      unresolved: map.unresolved.length,
      imports: map.links.filter((e) => e.type === 'IMPORTS').length,
      calls: map.links.filter((e) => e.type === 'CALLS').length,
    },
  }
}
