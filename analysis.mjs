import { edgeKey, operationEvidence } from './graph.mjs'
import { schemaCatalog } from './schema.mjs'

const documentation = /\.(mdx?|rst|txt|adoc)$/i
const priority = /(^|\/)(architecture|архитектур|domain|decisions|adr|requirements)/i
const infrastructure =
  /(^|\/)(dockerfile[^/]*|(?:docker-)?compose[^/]*\.ya?ml|nginx[^/]*|.*\.conf|(?:appsettings|config|application)[.-].*|package\.json|cargo\.toml|go\.mod|.*\.csproj|requirements\.txt)$/i
const directive =
  /\b(from|expose|entrypoint|cmd|services|image|depends_on|build|ports|networks|listen|server_name|location|upstream|proxy_pass|database|datasource|redis|mongo|sql|postgres|kafka|rabbitmq|dependencies|packagereference|require)\b/i
const sensitive =
  /password|passwd|secret|credential|api[-_]?key|authorization|bearer\s|token|connectionstrings?|private.key|:\/\/[^/\s]+@|\b(?:sk-|ghp_)[\w-]{12,}/i

function documentRank(file) {
  const depth = file.split('/').length
  if (priority.test(file)) return depth - 30
  if (/readme\./i.test(file)) return depth * 3
  return file.startsWith('docs/') ? depth + 6 : depth + 15
}

function excerpt(entry, kind, include) {
  const lines = []
  let room = kind === 'document' ? 3200 : 1100
  for (const [i, raw] of entry.text.split('\n').entries()) {
    const text = raw.trim()
    if (!text || sensitive.test(text) || !include(text, i + 1)) continue
    const part = text.slice(0, Math.min(360, room))
    lines.push([i + 1, part])
    room -= part.length
    if (!room || lines.length === 60) break
  }
  return { file: entry.file, kind, lines }
}

function configSample(entry) {
  let section = -1
  const rows = entry.text.split('\n')
  return excerpt(entry, 'config', (text, line) => {
    const indent = rows[line - 1].search(/\S/)
    if (indent <= section) section = -1
    const list = /^"?(depends_on|ports|networks|dependencies|devDependencies)"?\s*:\s*[{[]?$/i
    if (list.test(text)) {
      section = indent
      return true
    }
    const item = /^-\s+["']?[\w.:/-]+["']?$/.test(text)
    const dependency = /^"[@\w./-]+"\s*:\s*"[~^\d.*-]+",?$/.test(text)
    if (section >= 0 && (item || dependency)) return true
    return directive.test(text) || /^[\w.-]+:$/.test(text)
  })
}

function codeSamples(index) {
  const samples = new Map()
  for (const fn of index.functions) {
    if (documentation.test(fn.file) || infrastructure.test(fn.file)) continue
    const call = fn.operations.find((op) => op.to !== fn.unit)
    const previous = samples.get(fn.unit)
    const fallback = !call && previous && (fn.module || !previous.fn.module)
    if (previous?.call || fallback) continue
    samples.set(fn.unit, { fn, call })
  }
  return [...samples.values()].slice(0, 32).map(({ fn, call }) => {
    const at = call?.line || fn.line
    const entry = index.entries.get(fn.file)
    const sample = excerpt(entry, 'code', (_, line) => line >= at - 2 && line <= at + 7)
    return { ...sample, unit: fn.unit }
  })
}

export function analysisDocument(index, file) {
  const entry = index.entries.get(file)
  if (!entry || !documentation.test(file) || infrastructure.test(file)) {
    throw Error('Документ не найден в индексе проекта.')
  }
  return excerpt(entry, 'document', () => true)
}

export function projectAnalysis(index) {
  const entries = [...index.entries.values()]
  const available = entries
    .filter(({ file }) => documentation.test(file) && !infrastructure.test(file))
    .map(({ file }) => file)
    .sort((a, b) => documentRank(a) - documentRank(b))
  const documents = available.slice(0, 12).map((file) => analysisDocument(index, file))
  const configs = entries
    .filter(({ file }) => infrastructure.test(file))
    .sort((a, b) => {
      const deployment = /docker|compose|nginx|\.conf$/i
      return Number(deployment.test(b.file)) - Number(deployment.test(a.file))
    })
    .map(configSample)
    .filter((entry) => entry.lines.length)
    .slice(0, 24)
  const { tables } = schemaCatalog(entries, index.files, index.resources)
  const byFile = Map.groupBy(tables, (table) => table.file)
  const database = [...byFile].slice(0, 12).map(([file, definitions]) => ({
    file,
    kind: 'database',
    lines: definitions
      .slice(0, 24)
      .filter((table) => !sensitive.test(table.fields.join(' ')))
      .map((table) => [table.line, (table.name + ' · ' + table.fields.join(', ')).slice(0, 240)]),
  }))
  const evidence = operationEvidence(index.functions)
  const { edges } = index.sourceModel
  return {
    version: index.version,
    available,
    files: entries.length,
    functions: index.functions.filter((fn) => !fn.module).length,
    calls: index.functions.reduce((total, fn) => total + fn.calls.length, 0),
    tables: tables.length,
    errors: index.errors.length,
    links: edges.map((edge) => ({ ...edge, location: evidence.get(edgeKey(edge)) })),
    samples: [...documents, ...configs, ...database, ...codeSamples(index)].filter(
      (s) => s.lines.length,
    ),
  }
}

export function analysisContext(index, selection) {
  if (selection.version !== index.version || !Array.isArray(selection.files)) {
    throw Error('Проект изменился. Откройте анализ заново и проверьте источники.')
  }
  const { available, ...report } = projectAnalysis(index)
  const allowed = new Set(selection.files)
  const samples = report.samples.filter((item) => allowed.has(item.file))
  const selected = new Set(samples.map((sample) => sample.file))
  const extra = available.filter((file) => allowed.has(file) && !selected.has(file))
  if (extra.length > 8) throw Error('Выберите не более восьми дополнительных документов.')
  for (const file of extra) {
    samples.push(analysisDocument(index, file))
  }
  const links = report.links.filter((edge) => allowed.has(edge.location?.file))
  return { ...report, links: links.slice(0, 250), samples }
}

export function attachSources(model, references, samples) {
  const nodes = new Map(model.nodes.map((node) => [node.id, node]))
  const docs = samples.filter((entry) => entry.kind === 'document')
  for (const { node, file, line } of references) {
    const target = nodes.get(node)
    const doc = docs.find((entry) => entry.file === file)
    if (!target || !doc?.lines.some(([number]) => number === line)) {
      throw Error('Codex указал неизвестный блок или строку документа. Повторите анализ.')
    }
    target.sources ??= []
    if (target.sources.some((item) => item.file === file && item.line === line)) continue
    target.sources.push({ file, line })
  }
}

export function mergeAnalysis(current, proposed, baseline) {
  const original = new Map(baseline.nodes.map((node) => [node.id, node]))
  const nodes = new Map(proposed.nodes.map((node) => [node.id, node]))
  const active = new Set(current.nodes.map((node) => node.id))
  const removed = [...original.keys()].filter((id) => !active.has(id))
  for (const id of removed) nodes.delete(id)
  for (const node of current.nodes) {
    const base = original.get(node.id)
    const next = nodes.get(node.id)
    if (!next) {
      nodes.set(node.id, node)
      continue
    }
    if (!base) {
      const sources = next.sources || node.sources
      nodes.set(node.id, sources ? { ...node, sources } : node)
      continue
    }
    Object.assign(next, { x: node.x, y: node.y })
    for (const key of ['name', 'kind', 'description', 'tech']) {
      if (node[key] !== base[key]) next[key] = node[key]
    }
    if (node.sources && !next.sources) next.sources = node.sources
  }
  const indexed = new Set(baseline.edges.map(edgeKey))
  const existing = new Set(current.edges.map(edgeKey))
  const suggested = proposed.edges.filter((edge) => {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) return false
    const key = edgeKey(edge)
    return !indexed.has(key) || existing.has(key)
  })
  const additions = suggested.filter((edge) => !existing.has(edgeKey(edge)))
  return { ...current, nodes: [...nodes.values()], edges: [...current.edges, ...additions] }
}
