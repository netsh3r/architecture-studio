import { z } from 'zod'
import { protectedLine } from '../architecture-ai.mjs'
import { routeCandidates } from './routes.mjs'

const query = z.strictObject({
  tool: z.enum(['read', 'search', 'tree', 'references']),
  key: z.string().min(1).max(160),
  line: z.int().nonnegative(),
})
const observation = z.strictObject({
  kind: z.enum(['finding', 'question']),
  ref: z.string().max(48),
  text: z.string().trim().max(240),
})
export const inquiry = z.strictObject({
  observations: z.array(observation).max(2),
  queries: z.array(query).max(20),
})
export const instructions = [
  'В observations дай архитектору 1–2 краткие заметки по-русски. finding — что видно в коде и как это влияет на схему. question — что ещё надо проверить. До 140 символов, без цитат кода и секретов.',
  'ref — адрес уже полученной строки из каталога или history в формате номерФайла:строка. Не ссылайся на будущие запросы. Если источников ещё нет, верни пустой список.',
  'Запроси нужные данные. read — key строкой номер файла, line начальная строка (40 строк). references — номер файла, входящие и исходящие вызовы. tree — часть пути. search — подстрока кода без регулярок. Для поиска line=0.',
  'Проверь точки запуска, манифесты, документацию, обёртки HTTP, запуск процессов, БД и спорные границы. Не ищи секреты.',
  'В hints даны отрывки документации. Это гипотезы, проверь их по коду. В boundaries указаны кандидаты на границах процессов. Сопоставь клиента, диспетчер, транспорт и обратные вызовы. Совпадение строки пути само по себе не подтверждает связь.',
].join(' ')

// Показываем границы до первого запроса, чтобы выбор файлов не зависел от
// предварительной группировки. Текст документации не становится ссылкой на код.
function entryContext(files, lines, cite) {
  const hints = []
  const boundaries = []
  const paths = new Map()
  const signal =
    /\b(?:createServer|spawn|execFile|fetch|fetcher|[a-zA-Z]*ClientTransport|client\.connect|URLSession\.shared\.\w+|web\.load|[a-z]+\.listen)\s*\(|\bapp-server\b|['"][^'"]+\.(?:db|sqlite3?)['"]|https?:\/\/(?:127\.0\.0\.1|localhost):\d+/
  for (const [i, file] of files.entries()) {
    if (/^(?:architecture|readme)\.md$/i.test(file.file)) {
      const rows = lines(i).slice(0, /^readme/i.test(file.file) ? 12 : 40)
      hints.push([
        file.file,
        rows.filter((s) => s.trim() && !protectedLine.test(s)).map((s) => s.slice(0, 210)),
      ])
    }
    if (file.support) continue
    let count = 0
    for (const [j, line] of lines(i).entries()) {
      if (/^\s*(?:\/\/|#|\*)/.test(line) || protectedLine.test(line)) continue
      const ref = { file: file.file, line: j + 1 }
      if (count < 6 && boundaries.length < 80 && signal.test(line)) {
        boundaries.push(cite(ref))
        count++
      }
      const path = line.match(/['"](\/[\w-]+\/[\w/-]+)['"]/)?.[1]
      if (!path || (!paths.has(path) && paths.size >= 3000)) continue
      if (!paths.has(path)) paths.set(path, new Map())
      const uses = paths.get(path)
      if (!uses.has(file.unit)) uses.set(file.unit, ref)
    }
  }
  const sharedPaths = [...paths.values()].filter((uses) => uses.size > 1).slice(0, 24)
  for (const uses of sharedPaths) {
    for (const ref of [...uses.values()].slice(0, 3)) boundaries.push(cite(ref))
  }
  return {
    hints,
    boundaries: [...new Map(boundaries.filter(Boolean).map((row) => [row[0], row])).values()],
  }
}

function supportCandidates(map) {
  const auxiliary = /(^|\/)(?:tools?|scripts|test_driver|assets|fixtures|examples?|docs?)(?:\/|$)/i
  const linked = new Set()
  for (const edge of map.links) {
    if (edge.support) continue
    // Вызовы между функциями одного скрипта не связывают его с приложением.
    if (edge.target && edge.source.file === edge.target.file) continue
    linked.add(edge.source?.file)
    linked.add(edge.target?.file)
  }
  // Предложение ИИ не должно скрывать код рабочего приложения или его зависимости.
  return map.components.flatMap((part, i) => {
    if (!part.source) return []
    const safe = part.files.every((path) => auxiliary.test(path) && !linked.has(path))
    return safe ? [i] : []
  })
}

export function research(index, map, design) {
  const files = map.files
  const ids = new Map(files.map((file, i) => [file.file, i]))
  const seen = new Map()
  const log = []
  const notes = []
  const cache = new Map()
  function lines(id) {
    const path = files[id].file
    if (!cache.has(id)) cache.set(id, index.entries.get(path).text.split('\n'))
    return cache.get(id)
  }
  function cite(ref) {
    const id = ids.get(ref?.file)
    if (id === undefined) return
    const text = lines(id)[ref.line - 1]?.trim()
    if (!text || protectedLine.test(text)) return
    const key = id + ':' + ref.line
    seen.set(key, { file: ref.file, line: ref.line })
    return [key, text.slice(0, 240)]
  }
  const routes = routeCandidates(index, map).filter(({ source }) => cite(source))
  const saved = new Map(design?.nodes.map((node) => [node.id, node]) || [])
  const excluded = new Set(design?.exclusions?.map((row) => row.key))
  const starts = files
    .flatMap((f, id) => {
      if (
        f.support ||
        !/(^|\/)(?:(?:main|program|index|app|server|bridge)\.[^/]+|src\/bin\/[^/]+\.rs)$/i.test(
          f.file,
        )
      )
        return []
      const row = lines(id).findIndex((s) =>
        /\b(main|runApp|createRoot|createApp|createServer|CreateBuilder|FastAPI|McpServer)\s*\(/.test(
          s,
        ),
      )
      if (row < 0) return []
      return [{ unit: f.unit, file: f.file, line: row + 1 }]
    })
    .slice(0, 100)
  const catalog = {
    ...entryContext(files, lines, cite),
    supportCandidates: supportCandidates(map),
    starts: starts.map((s) => [s.unit, s.file, cite(s)]),
    project: design?.title || map.project,
    people: design?.c4?.people,
    design: design?.edges.slice(0, 160),
    exclusions: [...excluded].slice(0, 200),
    units: map.units.flatMap((unit, i) => {
      if (unit.support) return []
      return [
        [
          i,
          unit.id,
          unit.kind,
          unit.name,
          unit.uncertain,
          saved.get(unit.id)?.name,
          excluded.has('node:' + unit.id),
          unit.source?.file,
          cite(unit.source),
        ],
      ]
    }),
    parts: map.components.flatMap((part, i) =>
      part.source ? [[i, part.unit, part.name, part.files.length, part.source.file]] : [],
    ),
    files: files.slice(0, 2400).map((f, i) => [i, f.file]),
    links: map.overview.links.slice(0, 200).map((l) => [l.from, l.to, l.action, l.count]),
    gaps: map.unresolved.slice(0, 40).map((g) => [g.type, g.file, g.line]),
    http: routes.map(({ source, target }, i) => [
      i,
      target.method.endpoint,
      [-1, 0, 1].map((delta) => cite({ file: source.file, line: source.line + delta })),
      target.file.file,
      target.method.line,
      source.file,
    ]),
  }

  function inspect({ tool, key, line }) {
    const needle = key.toLowerCase()
    const id = Number(key)
    const file = files[id]
    if (tool === 'tree') {
      const names = files.flatMap((f, i) =>
        f.file.toLowerCase().includes(needle) ? [[i, f.file]] : [],
      )
      return names.slice(line, line + 80)
    }
    if (tool === 'read' && file) {
      const start = Math.max(0, line - 1)
      return lines(id)
        .slice(start, start + 40)
        .map((_, i) => cite({ file: file.file, line: start + i + 1 }))
        .filter(Boolean)
    }
    if (tool === 'references' && file) {
      return map.links
        .filter((e) => e.source.file === file.file || e.target?.file === file.file)
        .slice(line, line + 24)
        .map((e) => [e.type, cite(e.source), cite(e.target), e.action])
    }
    if (tool !== 'search' || protectedLine.test(needle)) return []
    const hits = []
    for (const [i, f] of files.entries()) {
      for (const [j, text] of lines(i).entries()) {
        if (!text.toLowerCase().includes(needle)) continue
        const row = cite({ file: f.file, line: j + 1 })
        if (row) hits.push(row)
        if (hits.length >= 20) return hits
      }
    }
    return hits
  }

  function recordNotes(observations) {
    for (const { kind, ref, text } of observations) {
      const source = seen.get(ref)
      if (!source || !text || protectedLine.test(text)) continue
      notes.push({ kind, text, source })
    }
  }

  function recordQuery(query, rows) {
    const { tool, line } = query
    // В журнал попадают адреса и счётчики, без кода и поисковых фраз.
    const entry = { tool, line, count: rows.length }
    if (tool === 'read' || tool === 'references') {
      entry.file = files[Number(query.key)]?.file
    }
    if (tool === 'read' && rows.length) {
      entry.line = seen.get(rows[0][0]).line
      entry.end = seen.get(rows.at(-1)[0]).line
    } else if (tool === 'search' && rows.length) {
      entry.sample = seen.get(rows[0][0])
    } else if (tool === 'tree' && rows.length) {
      entry.sample = { file: rows[0][1] }
    }
    log.push(entry)
  }

  function execute(queries) {
    return queries.map((query) => {
      const rows = inspect(query)
      recordQuery(query, rows)
      return { ...query, rows }
    })
  }
  return { catalog, execute, seen, log, routes, starts, notes, recordNotes }
}
