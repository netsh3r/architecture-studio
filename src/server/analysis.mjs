import { focusedCode } from './analysis-focus.mjs'
import { collectHttpFailures, failureLines, visibleHttpFailures } from './analysis-http.mjs'
import { edgeKey, operationEvidence } from '../shared/graph.mjs'
import { schemaCatalog } from '../shared/schema.mjs'
import { visibleGraph } from '../shared/exclusions.mjs'

const documentation = /\.(mdx?|rst|txt|adoc)$/i
const priority = /(^|\/)(architecture|архитектур|domain|decisions|adr|requirements)/i
const infrastructure =
  /(^|\/)(dockerfile[^/]*|(?:docker-)?compose[^/]*\.ya?ml|nginx[^/]*|.*\.conf|(?:appsettings|config|application)[.-].*|package\.json|cargo\.toml|go\.mod|.*\.csproj|requirements\.txt)$/i
const directive =
  /\b(from|expose|entrypoint|cmd|services|image|depends_on|build|ports|networks|listen|server_name|location|upstream|proxy_pass|database|datasource|redis|mongo|sql|postgres|kafka|rabbitmq|dependencies|packagereference|require)\b/i
const sensitive =
  /password|passwd|secret|credential|api[-_]?key|authorization|bearer\s|token|connectionstrings?|private.key|:\/\/[^/\s]+@|\b(?:sk-|ghp_)[\w-]{12,}/i
const testSource = /(?:^|\/)(__tests__|tests?|spec)\/|[._](?:test|spec)\.|(?:^|\/)test_[^/]+\.py$/i
const entryFile =
  /(?:^|\/)(?:main|cli|worker|handler|controller|consumer|routes?|commands?|jobs?)\b/i
const outcomeLine =
  /\b(?:return\b|raise\b|throw\b|respond\s*\(|(?:res|response)\.(?:end|json|send|status|writeHead)\s*\()|\.(?:ack|nack|reject)\s*\(/

function documentRank(file) {
  const depth = file.split('/').length
  if (priority.test(file)) return depth - 30
  if (/readme\./i.test(file)) return depth * 3
  return file.startsWith('docs/') ? depth + 6 : depth + 15
}

function excerpt(entry, kind, include, limit = kind === 'document' ? 3200 : 1100, maxLines = 60) {
  const lines = []
  let room = limit
  for (const [i, raw] of entry.text.split('\n').entries()) {
    const text = raw.trim()
    // В C# cancellationToken в конце вызова управляет отменой операции.
    const isCall = entry.file.endsWith('.cs') && /^[\w\s.=]*\([\w\s.,]*\);$/.test(text)
    const checked = isCall ? text.replace(/\bcancellationToken\);$/, '') : text
    if (!text || sensitive.test(checked) || !include(text, i + 1)) continue
    const part = text.slice(0, Math.min(360, room))
    lines.push([i + 1, part])
    room -= part.length
    if (!room || lines.length === maxLines) break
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

function codeCandidate(file, members) {
  const route = members.find((fn) => fn.endpoint)
  const consumer =
    members.find((fn) => fn.subscriptionLine) ||
    members.find((fn) => fn.operations.some((op) => op.reverse))
  const caller = members.find((fn) => fn.operations.some((op) => op.to !== fn.unit))
  const main = members.find((item) => /^(main|run|execute|handle)$/i.test(item.name))
  const fn =
    route || consumer || caller || main || members.find((item) => !item.module) || members[0]
  const { unit } = fn
  const entryRank = Number(!!route) * 4 + Number(!!consumer) * 4
  const rank = entryRank + Number(!!caller) * 2 + Number(entryFile.test(file))
  const op =
    fn.operations.find((item) => item.to !== unit) ??
    caller?.operations.find((item) => item.to !== unit)
  const launcher = members.find((item) => item.module)
  const launch = launcher?.operations.find((item) => item.next === fn.id)
  return { file, unit, fn, rank, op, launch }
}

function codeSample(index, { file, unit, fn, op, launch }) {
  const entry = index.entries.get(file)
  const rows = entry.text.split('\n')
  const anchors = [fn.routeLine, fn.subscriptionLine, fn.line, op?.line, launch?.line].filter(
    Number.isInteger,
  )
  const selected = new Set(anchors.flatMap((line) => [line - 1, line, line + 1]))
  const outcomes = []
  for (let line = fn.line; line <= fn.end; line++) {
    if (outcomeLine.test(rows[line - 1])) outcomes.push(line)
  }
  for (const line of [...outcomes.slice(0, 2), ...outcomes.slice(-1)]) {
    for (const offset of [-2, -1, 0, 1]) selected.add(line + offset)
  }
  const sample = excerpt(entry, 'code', (_, line) => selected.has(line))
  return { ...sample, unit }
}

function workingFunctions(index) {
  return index.functions.filter(
    ({ file }) => !documentation.test(file) && !infrastructure.test(file) && !testSource.test(file),
  )
}

function codeSamples(index, focus, functions) {
  const files = Map.groupBy(functions, (fn) => fn.file)
  const focused = focusedCode(index.entries, files, focus)
    .map(({ file, unit, selected }) => {
      const sample = excerpt(
        index.entries.get(file),
        'code',
        (_, line) => selected.has(line),
        4400,
        76,
      )
      return { ...sample, unit }
    })
    .filter(({ lines }) => lines.length)
  const covered = new Set(focused.map(({ file }) => file))
  const candidates = Array.from(files, ([file, members]) => codeCandidate(file, members)).sort(
    (a, b) => b.rank - a.rank || a.file.localeCompare(b.file),
  )
  const groups = Map.groupBy(candidates, ({ unit }) => unit)
  const leaders = new Set(Array.from(groups.values(), ([first]) => first))
  const overview = [...leaders, ...candidates.filter((item) => !leaders.has(item))]
    .filter(({ file }) => !covered.has(file))
    .slice(0, 32 - focused.length)
    .map((item) => codeSample(index, item))
  return [...focused, ...overview]
}

function includeFailureSources(index, code, http) {
  const required = failureLines(http)
  if (!required.size) return code
  const existing = new Map(code.map((sample) => [sample.file, sample]))
  const units = new Map(index.files.map(({ file, unit }) => [file, unit]))
  const sources = Array.from(required, ([file, selected]) => {
    const sample = excerpt(
      index.entries.get(file),
      'code',
      (_, line) => selected.has(line),
      4400,
      76,
    )
    const lines = new Map([...(existing.get(file)?.lines ?? []), ...sample.lines])
    return { ...sample, unit: units.get(file), lines: [...lines].sort(([a], [b]) => a - b) }
  })
  return [...sources, ...code.filter(({ file }) => !required.has(file))].slice(0, 32)
}

export function isProjectDocument(file) {
  return documentation.test(file) && !infrastructure.test(file)
}

export function analysisDocument(index, file) {
  const entry = index.entries.get(file)
  if (!entry || !isProjectDocument(file)) {
    throw Error('Документ не найден в индексе проекта.')
  }
  return excerpt(entry, 'document', () => true)
}

function boundarySamples(index, samples, evidence) {
  const files = new Map()
  for (const sample of samples) {
    const previous = files.get(sample.file)
    if (!previous) {
      files.set(sample.file, sample)
      continue
    }
    // SQL попадает и в каталог таблиц, и в код. У файла должен быть один переключатель.
    const kind = sample.kind === 'database' ? sample.kind : previous.kind
    const ordered = previous.kind === 'database' ? [sample, previous] : [previous, sample]
    const lines = new Map(ordered.flatMap((part) => part.lines))
    files.set(sample.file, {
      ...previous,
      kind,
      unit: previous.unit || sample.unit,
      lines: [...lines].sort(([a], [b]) => a - b),
    })
  }
  for (const { file, line } of evidence.values()) {
    const entry = index.entries.get(file)
    if (!entry || testSource.test(file) || documentation.test(file)) continue
    const existing = files.get(file)
    if (existing?.lines.some(([number]) => number === line)) continue
    const kind = infrastructure.test(file) ? 'config' : 'code'
    const extra = excerpt(entry, kind, (_, number) => Math.abs(number - line) <= 2)
    if (!extra.lines.some(([number]) => number === line)) continue
    const lines = new Map([...(existing?.lines || []), ...extra.lines])
    files.set(file, { ...(existing || extra), lines: [...lines].sort(([a], [b]) => a - b) })
  }
  return [...files.values()]
}

export function projectAnalysis(index, focus = '') {
  if (typeof focus !== 'string' || focus.length > 4000) {
    throw Error('Опишите процесс не более чем в 4000 символах.')
  }
  const topic = focus.trim()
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
  const functions = workingFunctions(index)
  const http = collectHttpFailures(index, functions, topic)
  const code = includeFailureSources(index, codeSamples(index, topic, functions), http)
  const samples = (topic
    ? [...code, ...documents, ...configs, ...database]
    : [...documents, ...configs, ...database, ...code]
  ).filter((sample) => sample.lines.length)
  return {
    version: index.version,
    focus: topic,
    available,
    files: entries.length,
    functions: index.functions.filter((fn) => !fn.module).length,
    calls: index.functions.reduce((total, fn) => total + fn.calls.length, 0),
    tables: tables.length,
    errors: index.errors.length,
    links: edges.map((edge) => ({ ...edge, location: evidence.get(edgeKey(edge)) })),
    httpFailures: visibleHttpFailures(http, code, index),
    samples: boundarySamples(index, samples, evidence),
  }
}

export function analysisContext(index, selection) {
  if (selection.version !== index.version || !Array.isArray(selection.files)) {
    throw Error('Проект изменился. Откройте анализ заново и проверьте источники.')
  }
  const { available, ...report } = projectAnalysis(index, selection.focus)
  const allowed = new Set(selection.files)
  const samples = report.samples.filter((item) => allowed.has(item.file))
  const selected = new Set(samples.map((sample) => sample.file))
  const extra = available.filter((file) => allowed.has(file) && !selected.has(file))
  if (extra.length > 8) throw Error('Выберите не более восьми дополнительных документов.')
  for (const file of extra) {
    samples.push(analysisDocument(index, file))
  }
  const links = report.links.filter((edge) => allowed.has(edge.location?.file))
  const httpFailures = visibleHttpFailures(report.httpFailures, samples, index)
  return { ...report, links: links.slice(0, 250), httpFailures, samples }
}

export function analysisModel(model, { samples, links }) {
  const priority = new Set(samples.map(({ unit }) => unit))
  // В обзор попадают прежде всего участники выбранных материалов и их соседи.
  for (const { source, target } of links) {
    priority.add(source)
    priority.add(target)
  }
  const catalog = new Map(model.nodes.map((node) => [node.id, node]))
  for (const id of catalog.keys()) priority.add(id)
  const nodes = Array.from(priority, (id) => catalog.get(id))
    .filter(Boolean)
    .slice(0, 64)
  const ids = new Set(nodes.map(({ id }) => id))
  const edges = model.edges.filter(({ source, target }) => ids.has(source) && ids.has(target))
  const known = new Set(links.map(edgeKey))
  edges.sort((a, b) => Number(known.has(edgeKey(b))) - Number(known.has(edgeKey(a))))
  return { title: model.title, nodes, edges: edges.slice(0, 120), scenarios: model.scenarios }
}

export function verifyScenarioSources(scenarios, samples) {
  const linesByFile = new Map()
  for (const { file, lines } of samples) {
    const visible = linesByFile.get(file) ?? new Set()
    for (const [line] of lines) visible.add(line)
    linesByFile.set(file, visible)
  }
  for (const { steps, outcome, exceptions } of scenarios) {
    for (const entry of [...steps, outcome, ...exceptions]) {
      const { evidence } = entry
      if (evidence && !linesByFile.get(evidence.file)?.has(evidence.line)) entry.evidence = null
    }
  }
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
  const removed = current.exclusions ? [] : [...original.keys()].filter((id) => !active.has(id))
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
  const merged = {
    ...current,
    nodes: [...nodes.values()],
    edges: [...current.edges, ...additions],
  }
  return visibleGraph(merged, current.exclusions)
}
