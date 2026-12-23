import { dirname, join } from 'node:path'

// До удаления синтаксических узлов оставляем только координаты литералов и вызовов.
export function sqlCalls(functions) {
  const query = (s) => s.receiver === 'sqlx' && /^query(?:_as|_scalar)?$/.test(s.name)
  const wrappers = new Map()
  for (const fn of functions) {
    if (fn.language !== 'Rust' || fn.testOnly) continue
    const call = fn.sites?.find((site) => query(site) && /^\(\s*\w+\s*\)$/.test(site.args))
    if (call) wrappers.set(fn.id, { file: fn.file, line: call.line })
  }
  const result = []
  for (const fn of functions) {
    if (fn.testOnly) continue
    for (const site of fn.sites || []) {
      if (!site.sqlRange || (!query(site) && !wrappers.has(site.target))) continue
      result.push({
        from: fn.id,
        file: fn.file,
        line: site.line,
        range: site.sqlRange,
        sqlLine: site.sqlLine,
        via: wrappers.get(site.target),
      })
    }
  }
  return result
}

// Сохраняем смещения и номера строк, пропускаем комментарии, литералы и тела процедур.
function sqlCode(text) {
  return text.replace(/--[^\n]*|\/\*[^]*?\*\/|'(?:''|[^'])*'|(\$\w*\$)[^]*?\1/g, (s) =>
    s.replace(/[^\n]/g, ' '),
  )
}

const identifier = /"[\w$]+"|[a-z_][\w$]*/i.source
const qualified = '(?:' + identifier + ')(?:\\.(?:' + identifier + '))?'
const nameOf = (value) =>
  value
    .split('.')
    .map((s) => (s.startsWith('"') ? s.slice(1, -1) : s.toLowerCase()))
    .join('.')
const ddl = new RegExp(
  '^\\s*(CREATE\\s+TABLE|ALTER\\s+TABLE|DROP\\s+TABLE)\\s+(?:IF\\s+(?:NOT\\s+)?EXISTS\\s+)?(?:ONLY\\s+)?(' +
    qualified +
    ')\\s*',
  'i',
)
const definition = new RegExp(
  '^(' +
    identifier +
    ')\\s+([\\w."]+(?:\\s+(?:varying|precision|with(?:out)? time zone))?(?:\\s*\\([\\d ,]+\\))?(?:\\[\\])*)',
  'i',
)

function applyMigration(tables, file, text) {
  const code = sqlCode(text)
  const source = (offset) => ({ file, line: code.slice(0, offset).split('\n').length })
  for (const statement of code.matchAll(/[^;]+/g)) {
    const match = statement[0].match(ddl)
    if (!match) continue
    const op = match[1].split(/\s/)[0].toUpperCase()
    const name = nameOf(match[2])
    const start = statement.index + match[0].length
    const body = statement[0].slice(match[0].length)
    if (op === 'DROP') {
      tables.delete(name)
      continue
    }
    const create = op === 'CREATE'
    if (create) {
      if (tables.has(name) || body[0] !== '(') continue
      tables.set(name, {
        name,
        source: source(statement.index + statement[0].search(/\S/)),
        columns: new Map(),
      })
    }
    const table = tables.get(name)
    if (!table) continue
    const columns = table.columns
    let begin = create ? 1 : 0,
      depth = 0
    for (let i = begin; i <= body.length; i++) {
      const char = body[i]
      if (char === '(') depth++
      if (char === ')') depth--
      if (i < body.length && !(char === ',' && depth === 0) && depth >= 0) continue
      const part = body.slice(begin, i)
      const ref = source(start + begin + Math.max(0, part.search(/\S/)))
      begin = i + 1
      const item = part.trim()
      const rename = item.match(
        /^RENAME\s+(?:(?:COLUMN\s+)?("[\w$]+"|\w+)\s+)?TO\s+("[\w$]+"|\w+)/i,
      )
      const drop = item.match(/^DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?("[\w$]+"|\w+)/i)
      const change = item.match(
        /^ALTER\s+(?:COLUMN\s+)?("[\w$]+"|\w+)\s+(?:SET DATA )?TYPE\s+(.+)/i,
      )
      if (rename) {
        const next = nameOf(rename[2])
        if (!rename[1]) {
          tables.delete(name)
          table.name = next
          tables.set(next, table)
        } else {
          const old = nameOf(rename[1])
          if (columns.has(old)) columns.set(next, { ...columns.get(old), name: next, source: ref })
          columns.delete(old)
        }
      } else if (drop) columns.delete(nameOf(drop[1]))
      else if (change && columns.has(nameOf(change[1]))) {
        const type = ('col ' + change[2]).match(definition)?.[2]
        if (type) Object.assign(columns.get(nameOf(change[1])), { type, source: ref })
      } else if (create || /^ADD\s/i.test(item)) {
        const value = item.replace(/^ADD\s+(?:COLUMN\s+)?(?:IF NOT EXISTS\s+)?/i, '')
        const col = value.match(definition)
        if (col && !/^(?:primary|unique|foreign|constraint|check|exclude|like)$/i.test(col[1])) {
          const key = nameOf(col[1])
          if (!columns.has(key)) columns.set(key, { name: key, type: col[2], source: ref })
        }
      }
      if (depth < 0) break
    }
  }
}

const operation = new RegExp(
  '\\b(INSERT\\s+INTO|DELETE\\s+FROM|UPDATE|FROM|JOIN)\\s+(?:ONLY\\s+)?(' + qualified + ')',
  'gi',
)

export function databaseCatalog(index, units, files, links) {
  const tables = []
  const databases = units.filter(
    (n) => n.kind === 'database' && !n.uncertain && !n.support && n.source?.file.endsWith('.rs'),
  )
  const packages = Map.groupBy(databases, (n) => n.source.file.split(/(?:^|\/)src\//)[0])
  for (const [folder, dbs] of packages) {
    for (const db of dbs) {
      const code = index.entries.get(db.source.file).text
      const paths = [...code.matchAll(/^[^/\n]*\bsqlx::migrate!\s*\(\s*(?:"([^"]+)")?\s*\)/gm)]
      if (paths.length !== 1) continue
      const dir = join(folder, paths[0][1] || 'migrations')
      if (dir.startsWith('..') || (folder && !dir.startsWith(folder + '/'))) continue
      if (
        dbs.some(
          (other) =>
            other !== db && /\bsqlx::migrate!/.test(index.entries.get(other.source.file).text),
        )
      )
        continue
      const migrations = [...index.entries.keys()].filter(
        (path) =>
          dirname(path) === dir &&
          /^\d+_[^/]+\.sql$/i.test(path.slice(dir.length + 1)) &&
          !/\.down\.sql$/i.test(path),
      )
      const schema = new Map()
      for (const file of migrations.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })))
        applyMigration(schema, file, index.entries.get(file).text)
      for (const table of schema.values()) {
        table.kind = 'table'
        table.database = db.id
        table.id = 'table:' + db.id + ':' + table.name
        table.columns = [...table.columns.values()]
        tables.push(table)
      }
      if (!schema.size) continue
      db.tableCount = schema.size
      // Не относим запрос к произвольному подключению при нескольких пулах.
      if (dbs.length !== 1) continue
      for (const site of index.sqlCalls || []) {
        if (!site.file.startsWith(join(folder, 'src') + '/') || files.get(site.file)?.support)
          continue
        const literal = index.entries.get(site.file).text.slice(...site.range)
        const sql = sqlCode(
          literal
            .replace(/^r?#{0,255}"/, '')
            .replace(/"#{0,255}$/, '')
            .replaceAll('\\"', '"'),
        )
        const seen = new Set()
        for (const m of sql.matchAll(operation)) {
          const name = nameOf(m[2])
          const table = schema.get(name) || schema.get('public.' + name)
          if (!table) continue
          const read = /^(from|join)$/i.test(m[1])
          const type = read ? 'READS' : 'WRITES'
          const key = type + table.id
          if (seen.has(key)) continue
          seen.add(key)
          links.push({
            from: site.from,
            to: table.id,
            type,
            action: read ? 'Чтение' : 'Запись',
            source: { file: site.file, line: site.line },
            ...(site.sqlLine && { statement: { file: site.file, line: site.sqlLine } }),
            target: table.source,
            via: site.via || db.source,
            support: false,
          })
        }
      }
    }
  }
  return tables.sort((a, b) => a.name.localeCompare(b.name))
}
