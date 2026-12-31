import { basename } from 'node:path'
import { createHash } from 'node:crypto'
import {
  componentPlan,
  componentScope,
  plannedClass,
  plannedContext,
  plannedLinkId,
  systemBoundaryId,
  systemCanvas,
  systemLevel,
  withManualPlan,
} from './plan-layer.mjs'
import { rulesFor } from './rules.mjs'
import { databaseCatalog } from './tables.mjs'
import { areasFor, localAreas } from './table-areas.mjs'

const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 24)
const auxiliary =
  /(?:^|\/)(?:__tests__|tests?|integration_checks|specs?|fixtures?|__mocks__|mocks?|docs?|examples?|samples?|benchmarks?|openspec|storybook|prototypes?|migrations)(?:\/|$)|(?:^|\/)(?:test_[^/]+\.py|tests?\.rs)$|[._](?:spec|tests?|stories)\./i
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
  PAGE: 0,
  HTTP_REQUEST: 0,
  STARTS: 1,
  SOCKET: 1,
  PUBLISHES: 2,
  CONSUMES: 2,
  READS: 3,
  WRITES: 3,
  FOREIGN_KEY: 3,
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

// Версия каталога меняется независимо от формата принятой архитектуры.
const catalogVersion = 1

export function needsCatalog(map) {
  if (map.catalogVersion === catalogVersion && map.tables && map.tableAreas) return false
  return map.units.some((n) => !n.support && ['database', 'cache'].includes(n.kind))
}

function storageCatalog(index, units, files, links) {
  const tables = databaseCatalog(index, units, files, links)
  const tableAreas = units
    .filter((n) => n.tableCount)
    .flatMap((db) => localAreas({ tables, links }, db))
  return { tables, tableAreas, catalogVersion }
}

export function upgradeCatalog(index, map) {
  // Пересобираем только производные данные, сохраняя решения ИИ и ручной план.
  const units = map.units.map(({ tableCount, ...unit }) => unit)
  const links = map.links.filter((l) => !l.to.startsWith('table:'))
  const files = new Map(map.files.map((file) => [file.file, file]))
  const catalog = storageCatalog(index, units, files, links)
  const signature = digest(JSON.stringify([map.signature, catalog, links]))
  return rebuildOverview({ ...map, ...catalog, units, links, signature })
}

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
      /(^|\/)(?:[^/]*Dockerfile[^/]*|[^/]+\.service|Package\.swift|(?:requirements[^/]*\.txt)|scripts\/[^/]+\.swift|build\.rs|vite\.config\.[cm]?[jt]s|[^/]*entitlements\.plist|ci\/.*)$/i.test(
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
      types: [],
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
    const mainDart = /(^|\/)lib\/main\.dart$/.test(f.file)
    const pattern = mainDart
      ? /^[ \t]*(?:Future<void>|void)?\s*main\s*\(/m
      : /^[ \t]*(?:(?:const|let|var)\s+)?(?:\w+\s*=\s*)?(?:createApp|createRoot|FastAPI|Flask|uvicorn\.run|createServer)\s*\(|^[ \t]*(?:(?:static|async)\s+)?(?:func|fn|fun|def)\s+main\(/m
    const signal = entries.get(f.file).text.match(pattern)
    const entryWeight = mainDart ? 14 : 12
    const score = signal && start ? entryWeight : signal ? 9 : start ? 8 : 1
    const ref = location(
      f.file,
      signal ? entries.get(f.file).text.slice(0, signal.index).split('\n').length : 1,
    )
    anchor(f.unit, ref, score)
    anchor(f.component, ref, score)
  }
  const classes = new Map()
  for (const item of facts.nodes) {
    if (item.type !== 'TYPE') continue
    const { id, name, kind, line, end } = item
    const type = { id, name, kind, line, end, methods: 0 }
    files.get(item.file).types.push(type)
    classes.set(id, type)
  }
  const members = new Map(facts.nodes.filter((n) => n.ownerType).map((n) => [n.id, n.ownerType]))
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
      owner: members.get(fn.id),
      endpoint: fn.endpoint,
      testOnly: fn.testOnly,
    }
    if (method.owner) classes.get(method.owner).methods++
    file.methods.push(method)
    owners.set(fn.id, file)
    symbols.set(fn.id, method)
    if (file.support || fn.testOnly) continue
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
    const support = !!(
      left?.support ||
      right?.support ||
      symbols.get(from)?.testOnly ||
      symbols.get(to)?.testOnly
    )
    const source = location(edge.file, edge.line)
    if (!support) {
      if (!left) anchor(from, source, 1)
      if (!right) anchor(to, source, 1)
      if (!right && edge.connectionFile)
        anchor(to, location(edge.connectionFile, edge.connectionLine), 2)
    }
    if (!support && edge.page && right) {
      right.page = true
      const part = parts.get(right.part)
      if (part) part.page = true
    }
    links.push({
      from,
      to,
      type: edge.page ? 'PAGE' : edge.type,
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
  const deviceStores = new Set(
    links.filter((link) => link.action === 'Secure Storage').map((link) => link.to),
  )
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
        ...(deviceStores.has(n.id) && { deviceLocal: true }),
        role: groups.get(n.id)?.role,
        tech,
        source: anchors.get(n.id),
        support: !anchors.has(n.id),
        uncertain: !!resource && !resource.identified,
      }
    })
    .sort((a, b) => unitOrder.indexOf(a.kind) - unitOrder.indexOf(b.kind))
  const components = [...parts.values()].map((p) => ({ ...p, source: anchors.get(p.id) }))
  const { tables, tableAreas } = storageCatalog(index, units, files, links)
  const rules = rulesFor(index)
  const signature = digest(
    JSON.stringify([
      5,
      index.version,
      rules.text,
      units,
      components,
      tables,
      tableAreas,
      links,
      [...files.values()],
    ]),
  )
  const map = {
    schemaVersion: 5,
    catalogVersion,
    version: index.version,
    signature,
    project: sourceModel.title,
    languages: rules.languages,
    units,
    components,
    tables,
    tableAreas,
    files: [...files.values()],
    links,
    unresolved: facts.unresolved,
    excluded: facts.excluded,
    errors: index.errors,
    analyses: [],
  }
  return rebuildOverview(map)
}

export function rebuildOverview(map) {
  resetViews(map)
  const { nodes, links: summary } = localView(map)
  map.overview = { nodes, links: summary }
  map.context = systemContext(map, map.overview)
  return map
}

const scopeTypes = ['C2', 'C3', 'C4', 'C4']
const count = (items) => items.reduce((sum, f) => sum + f.methods.length, 0)
const unique = (items) => [...new Set(items)]
const shortName = (file) => basename(file)
const supportLabel = 'Тесты и служебные файлы'

// Берём роль из замысла, а при его отсутствии помечаем её как предположение.
function systemContext(map, overview) {
  const external = new Map(
    overview.nodes.filter((n) => n.kind === 'external' && !n.deviceLocal).map((n) => [n.id, n]),
  )
  const internal = overview.nodes.filter((n) => !external.has(n.id))
  const clients = internal.filter(
    (n) => ['client', 'mobile', 'native'].includes(n.kind) && n.source,
  )
  const actor = map.actor
  const inferred = !actor || !!actor.inferred
  const entries = actor
    ? internal.filter((n) => actor.uses.includes(n.id) && n.source)
    : clients.slice(0, 1)
  const [entry] = entries
  const name = actor?.name || 'Пользователь'
  const main = entry || internal.find((n) => n.expandable)
  const nodes = []
  const links = new Map()
  if (entry) {
    nodes.push({
      id: '@user',
      name,
      kind: 'person',
      source: entry.source,
      inferred,
    })
    links.set('entry', {
      id: 'entry',
      type: 'ENTRY',
      from: '@user',
      to: '@system',
      fromName: name,
      toName: map.project,
      action: actor?.action || (entry.kind === 'mobile' ? 'Приложение' : 'Веб-интерфейс'),
      count: 1,
      inferred,
      refs: entries.map((n) => ({ source: n.source })),
    })
  }
  if (internal.length)
    nodes.push({
      id: '@system',
      kind: 'system',
      name: map.project,
      expandable: true,
      files: internal.reduce((total, n) => total + n.files, 0),
      methods: internal.reduce((total, n) => total + n.methods, 0),
      source: main?.source,
    })
  nodes.push(...external.values())
  for (const link of overview.links) {
    const from = external.get(link.from)?.id || '@system'
    const to = external.get(link.to)?.id || '@system'
    if (from === to) continue
    const key = digest(JSON.stringify([from, to, link.action]))
    if (!links.has(key))
      links.set(key, {
        ...link,
        id: key,
        from,
        to,
        count: 0,
        refs: [],
        fromName: external.get(from)?.name || map.project,
        toName: external.get(to)?.name || map.project,
      })
    const edge = links.get(key)
    edge.count += link.count
    edge.refs.push(...link.refs.slice(0, 8 - edge.refs.length))
  }
  return { nodes, links: [...links.values()] }
}

export function searchHierarchy(map, query) {
  const text = String(query || '')
    .trim()
    .toLowerCase()
  if (!text) return []
  const hits = []
  const areas = areasFor(map)
  const hidden = new Set(map.units.filter((n) => n.support).map((n) => n.id))
  const matches = (name) => name?.toLowerCase().includes(text)
  for (const t of map.tables || []) {
    if (hidden.has(t.database)) continue
    const named = matches(t.name) || matches(t.entity?.split('.').at(-1))
    const field = named ? undefined : t.columns.find((c) => matches(c.name) || matches(c.member))
    if (named || field)
      hits.push({
        ...(field?.source || t.source),
        name: field ? t.name + '.' + field.name : t.name,
        scope: areas.find((g) => g.members.includes(t.id))?.id || t.database,
        method: t.id,
      })
  }
  for (const f of map.files) {
    if (f.file.toLowerCase().includes(text)) hits.push({ file: f.file, line: 1, scope: f.id })
    for (const m of [...f.types, ...f.methods]) {
      if (m.name.toLowerCase().includes(text) || m.endpoint?.toLowerCase().includes(text)) {
        hits.push({
          file: f.file,
          line: m.line,
          name: (m.type ? m.type + '.' : '') + m.name,
          scope: m.owner || f.id,
          method: m.id,
        })
      }
    }
  }
  return hits.slice(0, 100)
}

function tableDirectory(catalog, groups) {
  if (!groups.length) return
  const parents = new Map(groups.flatMap((g) => g.members.map((id) => [id, g])))
  return catalog.map((table) => {
    const group = parents.get(table.id)
    return {
      id: table.id,
      name: table.name,
      entity: table.entity?.split('.').at(-1),
      fields: table.columns.flatMap((c) => [c.name, c.member]).filter(Boolean),
      scope: group?.id || table.database,
      area: group?.name,
    }
  })
}

function tableDetails(map, areas, catalog) {
  const tables = new Map(map.tables.map((t) => [t.id, t]))
  const parents = new Map(areas.flatMap((g) => g.members.map((id) => [id, g.id])))
  const relations = new Map(catalog.map((t) => [t.id, []]))
  for (const link of map.links) {
    if (link.type !== 'FOREIGN_KEY' || link.support) continue
    for (const id of new Set([link.from, link.to])) {
      const rows = relations.get(id)
      const incoming = id !== link.from
      const peer = tables.get(incoming ? link.from : link.to)
      if (!rows || !peer) continue
      rows.push({
        id: peer.id,
        name: peer.name,
        scope: parents.get(peer.id) || peer.database,
        incoming,
        fields: link.fields,
        keys: link.keys,
        source: link.source,
      })
    }
  }
  return catalog.map((table) => ({ ...table, relations: relations.get(table.id) }))
}

export function contextSystem(map, scope) {
  if (!map.context || !map.plan) return
  const detail = scope.startsWith('@components:')
  const id = detail ? scope.slice('@components:'.length) : scope
  if (!id.startsWith('@plan:') || (detail && !componentPlan(map, id))) return
  return slice(map, '@context').nodes.find((n) => n.contextSystem && n.id === id)
}

// Для экрана возвращаем только один уровень. Межуровневые переходы сохраняют обе строки вызова.
function localView(map, scope = '') {
  const planned = plannedClass(map, scope)
  if (planned) {
    const parent = localView(map, planned.part)
    return {
      ...parent,
      scope,
      methods: true,
      plannedMethods: planned.methods.scope,
      className: planned.name,
      trail: [...parent.trail, { id: scope, name: planned.name }],
      nodes: [],
      links: [],
    }
  }
  const system = contextSystem(map, scope)
  if (system) {
    if (scope === system.id) return systemLevel(map, slice(map, ''), system)
    const parent = slice(map, system.id)
    const app = parent.nodes.find((node) => node.id === system.id)
    return {
      ...parent,
      scope,
      level: 'C3',
      trail: [...parent.trail, { id: scope, name: app.name }],
      nodes: [],
      links: [],
    }
  }
  if (scope === '@context') {
    const view = slice(map, '')
    const person = map.context?.nodes.find((n) => n.kind === 'person')
    const entries = view.nodes.filter((n) =>
      map.context?.links
        .find((l) => l.type === 'ENTRY')
        ?.refs.some((r) => r.source.file === n.source?.file),
    )
    return {
      ...view,
      ...plannedContext(map, view),
      // Только геометрия следующего уровня, без исходников и ссылок на методы.
      outline: {
        nodes: view.nodes.map(({ id, kind, planned }) => ({ id, kind, planned })),
        links: [
          ...entries.map((n) => ({ from: person.id, to: n.id, type: 'ENTRY', count: 1 })),
          ...view.links.map(({ from, to, type, count }) => ({ from, to, type, count })),
        ],
      },
      scope,
      level: 'C1',
      trail: view.trail.slice(0, 1),
      analysis: map.analyses.find((a) => a.scope === scope),
    }
  }
  if (scope === '@system') scope = ''
  const units = new Map(map.units.map((n) => [n.id, n]))
  const parts = new Map(map.components.map((n) => [n.id, n]))
  const files = new Map(map.files.map((n) => [n.id, n]))
  const classFile =
    scope.startsWith('type:') && map.files.find((f) => f.types.some((t) => t.id === scope))
  const type = classFile && classFile.types.find((t) => t.id === scope)
  if (map.plan && scope) {
    for (const n of map.plan.nodes) if (!units.has(n.id)) units.set(n.id, { ...n, planned: true })
    for (const c of map.plan.components) {
      const id = 'component:' + c.unit + ':' + (c.origin || c.id)
      if (!parts.has(id)) parts.set(id, { ...c, id })
    }
  }
  const file = classFile || files.get(scope)
  const areas = areasFor(map)
  const area = areas.find((g) => g.id === scope)
  const part = area ? { ...area, unit: area.database } : parts.get(file?.part || scope)
  const unit = units.get(part?.unit || scope)
  const catalog =
    unit?.tableCount &&
    map.tables?.filter((t) => (area ? area.members.includes(t.id) : t.database === scope))
  const groups = catalog && !area ? areas.filter((g) => g.database === scope) : []
  const visibleTables = catalog && !groups.length && tableDetails(map, areas, catalog)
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
    page: f.page,
    entry: units.get(f.unit)?.source?.file === f.file,
    kind: 'file',
  })
  const unbound = new Set(
    map.units.filter((n) => n.uncertain && !n.logical && n.kind === 'database').map((n) => n.id),
  )
  const data =
    level === 0
      ? map.units.filter((n) => !n.support && !unbound.has(n.id))
      : level === 1
        ? groups.length
          ? groups
          : visibleTables || map.components.filter((p) => p.unit === scope && grouped.has(p.id))
        : level === 2
          ? visibleTables || own.map(leaf)
          : [
              ...(type
                ? []
                : file.types.map((t) => ({
                    id: t.id,
                    name: t.name,
                    kind: 'class',
                    tech: t.kind,
                    methods: t.methods,
                    source: location(file.file, t.line),
                    end: t.end,
                  }))),
              ...file.methods
                .filter((m) => (type ? m.owner === type.id : !m.owner))
                .map((m) => ({
                  id: m.id,
                  name: m.type && !type ? m.type + '.' + m.name : m.name,
                  tech: m.endpoint || file.language,
                  source: location(file.file, m.line),
                  kind: 'method',
                  testOnly: m.testOnly,
                  end: m.end,
                })),
            ]
  const nodes = data.map(({ files, ...n }) => {
    const members = grouped.get(n.id) || []
    return {
      ...n,
      kind: n.kind || 'component',
      files: members.length,
      methods: n.methods ?? count(members),
      languages: unique(members.map((f) => f.language)).slice(0, 4),
      expandable:
        !!n.tableCount ||
        (n.kind === 'class'
          ? n.methods > 0
          : level < 3 &&
            members.length > 0 &&
            (level !== 2 || members[0].methods.length > 0 || members[0].types.length > 0)),
    }
  })
  // Вызов или вход уровня модуля нельзя приписывать ближайшему методу.
  let body
  if (catalog && !area) {
    body = {
      id: '@body:' + scope,
      kind: 'database',
      name: 'Подключение',
      tech: unit.name.split(' · ')[0],
      source: unit.source,
      body: true,
      description: 'Здесь приложение устанавливает соединение с базой.',
    }
    nodes.unshift(body)
  }
  if (file && !type) {
    const entry = map.context?.links
      .find((l) => l.type === 'ENTRY')
      ?.refs.find((r) => r.source.file === file.file)?.source
    const startsHere =
      entry?.file === file.file &&
      !file.methods.some((m) => m.line <= entry.line && m.end >= entry.line)
    const moduleLink = map.links.find((e) => !e.support && e.from === file.id)
    if (
      !nodes.length ||
      startsHere ||
      moduleLink ||
      map.links.some((e) => !e.support && e.to === file.id)
    ) {
      body = {
        id: '@body:' + file.id,
        name: !nodes.length
          ? 'Содержимое файла'
          : startsHere || moduleLink
            ? 'Код модуля'
            : 'Импорт файла',
        source: startsHere ? entry : moduleLink?.source || location(file.file),
        kind: 'file',
        body: true,
        description: nodes.length
          ? 'Эти связи относятся к файлу целиком. Конкретный метод не установлен.'
          : 'В файле не распознаны классы и методы.',
      }
      nodes.push(body)
    }
  }
  const names = new Map(nodes.map((n) => [n.id, n.name]))
  const owners = new Map()
  if (catalog && !area) owners.set(scope, body.id)
  for (const t of map.tables || []) if (!names.has(t.id)) owners.set(t.id, t.database)
  for (const g of areas) {
    if (!catalog || g.database !== unit.id || g.id === area?.id) continue
    for (const id of g.members) owners.set(id, g.id)
  }
  for (const f of map.files) {
    const id = children(f)
    owners.set(f.id, f === file && body ? body.id : id)
    for (const m of f.methods)
      owners.set(m.id, level === 3 ? (!type && f === file && m.owner) || m.id : id)
  }
  const allNames = new Map([...units, ...parts].map(([id, n]) => [id, n.name]))
  if (area) for (const g of areas) allNames.set(g.id, g.name)
  if (file)
    for (const f of map.files) {
      allNames.set(f.id, shortName(f.file))
      for (const m of f.methods) allNames.set(m.id, shortName(f.file) + ' · ' + m.name)
    }
  const edges = new Map()
  const sql = []
  for (const e of map.links) {
    if (e.support && !extra && !file?.support) continue
    const from = owners.get(e.from) || e.from
    const to = owners.get(e.to) || e.to
    if (unbound.has(e.to) && !e.support) {
      sql.push({ ...e.source, type: 'SQL', action: e.action })
      continue
    }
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
    if (e.inferred && !link.count) link.inferred = true
    if (!e.inferred) delete link.inferred
    if (e.architect) link.architect = true
    link.count++
    if (link.refs.length < 8) link.refs.push(linkReference(e))
  }
  const links = [...edges.values()].sort((a, b) => rank[a.type] - rank[b.type] || b.count - a.count)
  const trail = [
    { id: '@context', name: 'Контекст' },
    { id: '', name: map.project },
  ]
  if (extra || file?.support) trail.push({ id: '@support', name: supportLabel })
  else for (const n of [unit, part]) if (n) trail.push({ id: n.id, name: n.name })
  if (file) trail.push({ id: file.id, name: shortName(file.file) })
  if (type) trail.push({ id: type.id, name: type.name })
  const analysis = map.analyses.find((a) => a.scope === scope)
  return {
    scope,
    level: scopeTypes[level],
    tableCount: catalog?.length,
    canGroupTables: !area && catalog?.length > 6,
    tableIndex: tableDirectory(catalog, groups),
    levelTitle: groups.length
      ? 'Области данных'
      : area
        ? 'Таблицы области'
        : catalog
          ? 'Таблицы базы данных'
          : undefined,
    areaDescription: area?.description,
    methods: !!file,
    file: file?.file,
    className: type?.name,
    classLine: type?.line,
    version: map.version,
    signature: map.signature,
    trail,
    nodes,
    links,
    languages: map.languages,
    planOnly:
      !!map.plan?.details.some((plan) => plan.scope.startsWith('@canvas:') && plan.nodes.length) &&
      map.files.every((file) => file.language === 'Markdown' || file.language === 'Text'),
    analysis,
    errors: map.errors,
    gaps: [...map.unresolved, ...sql],
    stats: {
      files: map.files.length,
      methods: count(map.files),
      classes: map.files.reduce((total, f) => total + f.types.length, 0),
      support: map.files.length - active.length,
      unresolved: map.unresolved.length + sql.length,
      unboundSQL: sql.length,
      imports: map.links.filter((e) => e.type === 'IMPORTS' || e.type === 'PAGE').length,
      calls: map.links.filter((e) => e.type === 'CALLS').length,
    },
  }
}

// На каждом уровне сохраняем ближайшие границы и входы/выходы всей системы.
// Храним ограниченное число срезов только для текущего снимка индекса.
const views = new WeakMap()
function linkReference({ source, target, via, route, statement, architect }) {
  return {
    source,
    target,
    via,
    route,
    ...(statement && { statement }),
    ...(architect && { architect }),
  }
}

function slice(map, scope) {
  if (!views.has(map)) views.set(map, new Map())
  const cache = views.get(map)
  if (!cache.has(scope)) {
    if (cache.size >= 12) cache.delete(cache.keys().next().value)
    cache.set(scope, withManualPlan(map, localView(map, scope)))
  }
  return cache.get(scope)
}
export function resetViews(map) {
  views.delete(map)
  owners.delete(map)
}
export function hierarchyView(map, scope = '', expanded = []) {
  if (scope === '@system') scope = ''
  const view = slice(map, scope)
  const parents = []
  if (map.context && !view.trail.some((n) => n.id === '@support')) {
    for (let i = view.trail.length - 1; i > 0; i--) {
      const current = view.trail[i]
      const child = current.id || '@system'
      const parent = slice(map, view.trail[i - 1].id)
      const id = parent.nodes.find((n) => n.child === child)?.id || child
      const links = parent.links.filter((l) => l.from === id || l.to === id)
      const node = parent.nodes.find((n) => n.id === id)
      parents.push({
        level: parent.level,
        scope: parent.scope,
        id,
        kind: node?.kind,
        name: node?.name || current.name,
        links,
      })
    }
  }
  let nodes = view.nodes
  if (!scope && map.context && map.plan) {
    const context = slice(map, '@context')
    const systems = new Set(context.nodes.filter((n) => n.contextSystem).map((n) => n.id))
    if (systems.size)
      nodes = nodes.map((n) =>
        systems.has(n.id) ? { ...n, contextSystem: true, expandable: true } : n,
      )
  }
  return {
    ...view,
    nodes,
    parents,
    canvas: parents.length ? projectCanvas(map, view, expanded) : undefined,
    analysis: map.analyses.find((a) => a.scope === scope),
  }
}

// При раскрытии один конец вызова может быть методом, а другой всё ещё приложением.
// Приводим оба к ближайшим видимым владельцам, не меняя исходные строки вызова.
const owners = new WeakMap()
function parentIndex(map) {
  if (owners.has(map)) return owners.get(map)
  const index = new Map()
  for (const table of map.tables || []) index.set(table.id, table.database)
  for (const g of areasFor(map)) {
    index.set(g.id, g.database)
    for (const id of g.members) index.set(id, g.id)
  }
  for (const part of map.components) index.set(part.id, part.unit)
  for (const f of map.files) {
    index.set(f.id, f.part || f.unit)
    for (const type of f.types) index.set(type.id, f.id)
    for (const m of f.methods) index.set(m.id, m.owner || f.id)
  }
  owners.set(map, index)
  return index
}

// Раскрытые ветки образуют дерево. Выбор блока для инспектора не меняет
// соседние ветки. Повторно открываем только потомков уже проверенных узлов.
function projectCanvas(map, view, expanded) {
  const context = slice(map, '@context')
  if (view.systemId) {
    const open = new Set(expanded)
    open.add(systemBoundaryId(view.systemId))
    if (view.level === 'C3') open.add(view.systemId)
    // Порядок задаёт C1, чтобы смена фокуса не переставляла системы.
    const systems = context.nodes
      .filter((n) => n.contextSystem && open.has(systemBoundaryId(n.id)))
      .map((n) => slice(map, n.id))
    const details = systems.flatMap((system) => {
      if (!open.has(system.scope)) return []
      const plan = componentPlan(map, system.scope)
      if (!plan) return []
      return [{ ...slice(map, componentScope(system.scope)), edges: plan.edges }]
    })
    return systemCanvas(context, slice(map, ''), view, systems, details)
  }
  const owners = parentIndex(map)
  const requested = new Set([...expanded, ...view.trail.slice(2).map((n) => n.id)])
  const root = context.nodes.find((n) => n.id === '@system') || { id: '@system', name: map.project }
  const levels = [],
    visible = new Map(),
    local = new Set(view.nodes.map((n) => n.id))
  const open = new Map()
  const planned = []
  function collect(parent, scope, key) {
    const level = key === view.scope ? view : slice(map, key)
    const frame = {
      id: parent.id,
      scope,
      key,
      name: parent.name,
      kind: parent.kind,
      level: level.level,
      current: key === view.scope,
      nodes: key === view.scope ? undefined : level.nodes,
      topology: level.links.map(({ from, to, count, type }) => ({ from, to, count, type })),
    }
    levels.push(frame)
    open.set(parent.id, frame)
    for (const l of level.links) if (l.planned) planned.push(l)
    for (const n of level.nodes) {
      if (
        requested.has(n.id) &&
        (n.expandable || (n.kind === 'file' && !n.body && !n.planned)) &&
        !open.has(n.id)
      )
        collect(n, key, n.id)
      else visible.set(n.id, n)
    }
  }
  collect(root, '@context', '')
  // У плана по документации ещё нет вызовов, по которым можно восстановить окружение.
  const surroundings = context.nodes.filter((n) => n.id !== root.id && !n.contextSystem)
  for (const n of surroundings) visible.set(n.id, n)
  const plan = map.plan?.details.find((part) => part.scope === '@canvas:@context')
  const explicit = new Set(plan?.edges.map(plannedLinkId))
  for (const link of context.links) {
    if (link.planned && explicit.has(link.id)) planned.push(link)
  }
  const resolved = new Map()
  function owner(id) {
    if (resolved.has(id)) return resolved.get(id)
    let node = id
    while (node && !visible.has(node) && !open.has(node)) node = owners.get(node)
    const result = visible.get(node) || visible.get('@body:' + node)
    resolved.set(id, result)
    return result
  }

  // Связываем концы из одного исходного вызова. Нельзя склеивать
  // две агрегированные связи разных веток по совпадению имени.
  const grouped = new Map()
  for (const e of map.links) {
    if (e.support) continue
    const from = owner(e.from),
      to = owner(e.to)
    if (!from || !to || from.id === to.id || (local.has(from.id) && local.has(to.id))) continue
    const action = e.action || e.type
    const key = JSON.stringify([from.id, to.id, e.type, action])
    if (!grouped.has(key))
      grouped.set(key, {
        id: digest(key),
        type: e.type,
        action,
        from: from.id,
        to: to.id,
        fromName: from.name,
        toName: to.name,
        count: 0,
        refs: [],
      })
    const link = grouped.get(key)
    if (e.inferred && !link.count) link.inferred = true
    if (!e.inferred) delete link.inferred
    if (e.architect) link.architect = true
    link.count++
    if (link.refs.length < 8) link.refs.push(linkReference(e))
  }
  const links = [...grouped.values()].sort(
    (a, b) => rank[a.type] - rank[b.type] || b.count - a.count,
  )
  const endpoints = new Set([...visible.keys(), ...open.keys()])
  for (const l of planned) {
    const alreadyLocal = local.has(l.from) && local.has(l.to)
    if (!alreadyLocal && endpoints.has(l.from) && endpoints.has(l.to)) links.push(l)
  }
  const entry = context.links.find((l) => l.type === 'ENTRY')
  const person = context.nodes.find((n) => n.id === entry?.from)
  for (const ref of person && entry ? entry.refs : []) {
    const src = ref.source
    const file = map.files.find((f) => f.file === src.file)
    const method = file?.methods.find((m) => m.line <= src.line && m.end >= src.line)
    const target = owner(method?.id || file?.id)
    if (target) {
      const id = entry.refs.length > 1 ? 'entry:' + target.id : entry.id
      links.unshift({ ...entry, id, refs: [ref], to: target.id, toName: target.name })
      // Закрепляем вход на каждом уровне до раскрытого файла.
      for (let id = target.id; id; id = id.startsWith('@body:') ? id.slice(6) : owners.get(id)) {
        const parent = levels.find((l) => (l.nodes || view.nodes).some((n) => n.id === id))
        parent?.topology.unshift({ from: person.id, to: id, type: 'ENTRY', count: 1 })
      }
    }
  }
  return { levels, links, person, surroundings }
}
