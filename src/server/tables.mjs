import { dirname, join } from 'node:path'
import { contextTables, objectStores } from './store-schema.mjs'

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

function constraint(table, value, source) {
  const fieldsOf = (text) => text.split(',').map((field) => nameOf(field.trim()))
  const rule = value.replace(/^CONSTRAINT\s+\S+\s+/i, '')
  const named = value.match(/\bCONSTRAINT\s+("[\w$]+"|\w+)/i)
  const name = named && nameOf(named[1])
  const primary = rule.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i)
  const column = nameOf(rule.split(/\s/)[0])
  if (primary) table.primary = fieldsOf(primary[1])
  else if (/\bPRIMARY\s+KEY\b/i.test(rule)) table.primary = [column]
  if (name && /\bPRIMARY\s+KEY\b/i.test(rule)) table.primaryName = name
  const fk = rule.match(/^FOREIGN\s+KEY\s*\(([^)]+)\)/i)
  const ref = rule.match(/\bREFERENCES\s+([\w."$]+)\s*(?:\(([^)]+)\))?/i)
  if (!ref) return
  const fields = fk ? fieldsOf(fk[1]) : [column]
  const keys = ref[2] ? fieldsOf(ref[2]) : undefined
  table.foreignKeys.push({ name, fields, target: nameOf(ref[1]), keys, source })
}

function updateReferences(tables, table, column, next) {
  if (!table) return
  const rename = (field) => (field === column ? next : field)
  if (table.primary.includes(column)) {
    table.primary = next ? table.primary.map(rename) : []
  }
  for (const owner of tables.values()) {
    owner.foreignKeys = owner.foreignKeys.filter((fk) => {
      if (owner === table && fk.fields.includes(column)) {
        if (!next) return false
        fk.fields = fk.fields.map(rename)
      }
      if (fk.target !== table.name) return true
      if (!column) {
        fk.target = next
        return !!next
      }
      if (fk.keys?.includes(column)) {
        if (!next) return false
        fk.keys = fk.keys.map(rename)
      }
      return true
    })
  }
}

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
      updateReferences(tables, tables.get(name))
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
        primary: [],
        foreignKeys: [],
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
      const remove = item.match(/^DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?("[\w$]+"|\w+)/i)
      const change = item.match(
        /^ALTER\s+(?:COLUMN\s+)?("[\w$]+"|\w+)\s+(?:SET DATA )?TYPE\s+(.+)/i,
      )
      if (rename) {
        const next = nameOf(rename[2])
        if (!rename[1]) {
          updateReferences(tables, table, undefined, next)
          tables.delete(name)
          table.name = next
          tables.set(next, table)
        } else {
          const old = nameOf(rename[1])
          updateReferences(tables, table, old, next)
          if (columns.has(old)) columns.set(next, { ...columns.get(old), name: next, source: ref })
          columns.delete(old)
        }
      } else if (remove) {
        const key = nameOf(remove[1])
        if (table.primaryName === key) table.primary = []
        table.foreignKeys = table.foreignKeys.filter((fk) => fk.name !== key)
      } else if (drop) {
        const key = nameOf(drop[1])
        updateReferences(tables, table, key)
        columns.delete(key)
      } else if (change && columns.has(nameOf(change[1]))) {
        const type = ('col ' + change[2]).match(definition)?.[2]
        if (type) Object.assign(columns.get(nameOf(change[1])), { type, source: ref })
      } else if (create || /^ADD\s/i.test(item)) {
        const value = item.replace(/^ADD\s+(?:COLUMN\s+)?(?:IF NOT EXISTS\s+)?/i, '')
        const col = value.match(definition)
        constraint(table, value, ref)
        if (col && !/^(?:primary|unique|foreign|constraint|check|exclude|like)$/i.test(col[1])) {
          const key = nameOf(col[1])
          if (!columns.has(key)) {
            const required = /\bNOT\s+NULL\b/i.test(value)
            columns.set(key, { name: key, type: col[2], required, source: ref })
          }
        }
      }
      if (depth < 0) break
    }
  }
}

function embeddedTables({ file, text }) {
  const opens = text.match(/\b(?:openDatabase|DatabaseSync|Database)\s*\(/g)
  if (opens?.length !== 1) return []
  const schema = new Map()
  const sql = /\.(?:execute|exec|executescript)\(\s*('''|"""|["'\x60])([^]*?)\1/g
  for (const match of text.matchAll(sql)) {
    if (/\$\{/.test(match[2])) continue
    const start = match.index + match[0].indexOf(match[1])
    const lines = text.slice(0, start).split('\n').length - 1
    applyMigration(schema, file, '\n'.repeat(lines) + match[2])
  }
  return [...schema.values()]
}

function storageTables(index, db, files, links) {
  const calls = links.filter((l) => l.to === db.id && !l.support)
  const paths = (kind) => calls.filter((l) => l.action === kind).map((l) => l.source.file)
  const ef = paths('EF Core')
  if (ef.length) {
    const owners = new Set(ef.map((path) => files.get(path)?.unit))
    const snapshots = [...index.entries.values()].filter(
      (entry) => /ModelSnapshot\.cs$/i.test(entry.file) && owners.has(files.get(entry.file)?.unit),
    )
    return contextTables(index, ef, snapshots).map((t) => ({ ...t, origin: 'EF Core' }))
  }
  for (const origin of ['SQLite', 'IndexedDB']) {
    const sources = [...new Set(paths(origin))]
    if (sources.length !== 1) continue
    const entry = index.entries.get(sources[0])
    if (!entry) continue
    if (origin === 'SQLite') {
      return embeddedTables(entry).map((table) => ({ ...table, origin }))
    }
    return objectStores(entry, { index, files, links })
  }
  const pathsToDb = calls.flatMap((l) => [l.source.file, l.via?.file])
  const sources = new Set(pathsToDb.filter(Boolean))
  if (db.source) sources.add(db.source.file)
  if (sources.size !== 1) return []
  const entry = index.entries.get(db.source?.file)
  if (entry && /['"](?:node:sqlite|better-sqlite3|sqlite3)['"]/.test(entry.text)) {
    return embeddedTables(entry).map((table) => ({ ...table, origin: 'SQLite' }))
  }
  return []
}

function sqlFiles(index, db, files, stores) {
  const owner = files.get(db.source?.file)?.unit
  if (!owner || db.kind !== 'database') return []
  const databases = stores.filter(
    (n) => n.kind === 'database' && files.get(n.source?.file)?.unit === owner,
  )
  if (databases.length !== 1) return []
  const paths = [...index.entries.keys()].filter((file) => {
    if (files.get(file)?.unit !== owner || /(^|\/)(tests?|fixtures|docs|examples)\//i.test(file))
      return false
    const ddl = /(?:^|\/)(?:(?:schema|init)|migrations\/\d+[_-][^/]+)\.sql$/i
    return ddl.test(file) && !/\.down\.sql$/i.test(file)
  })
  if (new Set(paths.map(dirname)).size !== 1) return []
  if (paths.length > 1 && paths.some((p) => /(?:^|\/)(schema|init)\.sql$/i.test(p))) return []
  const schema = new Map()
  for (const file of paths.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })))
    applyMigration(schema, file, index.entries.get(file).text)
  return [...schema.values()].map((table) => ({ ...table, inferredDatabase: true }))
}

function appendCatalog(db, rows, tables, links) {
  if (!rows.length) return
  const targets = new Map(rows.map((t) => [t.entity || t.name, t]))
  db.tableCount = rows.length
  if (db.uncertain) db.logical = true
  for (const table of rows) {
    const name = table.schema ? table.schema + '.' + table.name : table.name
    table.kind = 'table'
    table.database = db.id
    table.id = 'table:' + db.id + ':' + name
    if (table.columns instanceof Map) table.columns = [...table.columns.values()]
    tables.push(table)
  }
  for (const table of rows) {
    const relations = table.foreignKeys || []
    delete table.foreignKeys
    for (const { fields, target, keys, source } of relations) {
      const peer = targets.get(target) || targets.get('public.' + target)
      if (!peer) continue
      const referenced = keys || peer.primary
      if (!fields.length || fields.length !== referenced.length) continue
      if (!fields.every((name) => table.columns.some((c) => c.name === name))) continue
      if (!referenced.every((name) => peer.columns.some((c) => c.name === name))) continue
      links.push({
        from: table.id,
        to: peer.id,
        type: 'FOREIGN_KEY',
        action: 'Внешний ключ',
        fields,
        keys: referenced,
        source,
        target: peer.columns.find((c) => c.name === referenced[0]).source,
        support: false,
      })
    }
  }
}

const operation = new RegExp(
  '\\b(INSERT\\s+INTO|DELETE\\s+FROM|UPDATE|FROM|JOIN)\\s+(?:ONLY\\s+)?(' + qualified + ')',
  'gi',
)

export function databaseCatalog(index, units, files, links) {
  const tables = []
  const stores = units.filter((n) => !n.support && ['database', 'cache'].includes(n.kind))
  for (const db of stores) {
    if (db.source?.file.endsWith('.rs')) continue
    const declared = storageTables(index, db, files, links)
    const rows = declared.length ? declared : sqlFiles(index, db, files, stores)
    appendCatalog(db, rows, tables, links)
  }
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
      if (!schema.size) continue
      appendCatalog(db, [...schema.values()], tables, links)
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
