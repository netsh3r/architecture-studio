import { basename } from 'node:path'
import { createHash } from 'node:crypto'

// Идентификаторы зависят от состава, а не от порядкового номера или текста ответа ИИ.
export function tableArea(database, name, description, tables) {
  const members = tables.map((t) => t.id).sort()
  const key = createHash('sha256').update(JSON.stringify(members)).digest('hex').slice(0, 16)
  return {
    id: 'area:' + database + ':' + key,
    database,
    name,
    description,
    members,
    kind: 'area',
    source: tables[0].source,
    tableCount: members.length,
  }
}

export function areasFor(map) {
  const overrides = new Map(
    map.analyses.filter((a) => a.tableAreas).map((a) => [a.scope, a.tableAreas]),
  )
  return [
    ...(map.tableAreas || []).filter((g) => !overrides.has(g.database)),
    ...[...overrides.values()].flat(),
  ]
}

export function tableUsage(map, database) {
  const usages = Map.groupBy(
    map.links.filter(
      (e) => e.to.startsWith('table:') && !e.support && ['READS', 'WRITES'].includes(e.type),
    ),
    (e) => e.to,
  )
  return map.tables
    .filter((t) => t.database === database)
    .map((t, i) => {
      const byFile = Map.groupBy(usages.get(t.id) || [], (e) => e.source.file)
      const users = Array.from(byFile, ([file, rows]) => {
        const writes = rows.filter((l) => l.type === 'WRITES').length
        return { file, reads: rows.length - writes, writes }
      }).sort((a, b) => b.writes + b.reads - a.writes - a.reads || a.file.localeCompare(b.file))
      return { i, name: t.name, migration: basename(t.source.file), users: users.slice(0, 5) }
    })
}

// Названия для распространённых терминов. Состав вычисляется по данным конкретного проекта.
const titles = {
  project: 'Проекты',
  portfolio: 'Портфель',
  sprint: 'Спринты',
  task: 'Задачи',
  goal: 'Цели',
  outcome: 'Результаты',
  source: 'Источники',
  workspace: 'Рабочая область',
  identity: 'Пользователи и доступ',
  access: 'Доступ',
  team: 'Команды',
  local: 'Локальные данные',
  user: 'Пользователи',
  order: 'Заказы',
  experiment: 'Эксперименты',
  jira: 'Jira',
  people: 'Сотрудники',
  corporate: 'Организация',
  role: 'Роли',
  intranet: 'Интранет',
  auth: 'Авторизация',
  snapshot: 'Снимки',
  audit: 'Аудит',
  account: 'Учётные записи',
  payment: 'Платежи',
  product: 'Продукты',
  session: 'Сессии',
  sync: 'Синхронизация',
  customer: 'Клиенты',
  interteam: 'Межкомандные заказы',
}
const label = (key) =>
  Object.hasOwn(titles, key) ? titles[key] : key.charAt(0).toUpperCase() + key.slice(1)
const stem = (word) => word.replace(/([^su])s$/, '$1')
const identity = new Set(['login', 'session', 'identity', 'permission', 'role', 'auth', 'access'])

function bySubject(usage) {
  const names = usage.map((t) => t.name.split('.').at(-1).toLowerCase().split('_'))
  // Общий префикс пакета (например, app_orders и app_users) не задаёт область.
  while (names.every((n) => n.length > 1 && n[0] === names[0][0])) for (const n of names) n.shift()
  const byName = Map.groupBy(usage, (t) => {
    const key = stem(names[t.i][0])
    return identity.has(key) ? 'identity' : key
  })
  if (byName.size === 1 || ![...byName.keys()].some((key) => /[a-z]/.test(key)))
    return Map.groupBy(usage, (t) => basename(t.users[0]?.file || t.migration).split('.')[0])
  // Общая сущность внутри составного имени (например, sales_order_items и orders).
  for (const [key, rows] of byName) {
    const term = stem(names[rows[0].i][1] || '')
    if (!term || term === key || !byName.has(term) || rows.length < 2) continue
    if (rows.every((r) => stem(names[r.i][1] || '') === term)) {
      byName.get(term).push(...rows)
      byName.delete(key)
    }
  }
  return byName
}

function relatedAreas(map, db, tables) {
  const byId = new Map(tables.map((t) => [t.id, t]))
  const links = map.links.filter(
    (l) => l.type === 'FOREIGN_KEY' && byId.has(l.from) && byId.has(l.to),
  )
  const incoming = Map.groupBy(links, (l) => l.to)
  const centers = [...incoming]
    .filter(([, rows]) => new Set(rows.map((l) => l.from)).size >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8)
    .map(([id]) => id)
  if (centers.length < 2) return
  const roots = new Set(centers)
  const outgoing = Map.groupBy(links, (l) => l.from)
  const groups = Map.groupBy(tables, (t) => {
    if (roots.has(t.id)) return t.id
    const parents = (outgoing.get(t.id) || []).filter((l) => roots.has(l.to))
    // При двух ссылках предпочитаем более узкую группу, например счёт внутри пользователя.
    return parents.sort((a, b) => incoming.get(a.to).length - incoming.get(b.to).length)[0]?.to
  })
  return Array.from(groups, ([id, rows]) => {
    const name = byId.get(id)?.name
    const description = name
      ? 'Таблица ' + name + ' и сущности, которые ссылаются на неё по внешнему ключу.'
      : 'Прямых ссылок на основные таблицы не найдено.'
    return tableArea(db.id, name || 'Другие таблицы', description, rows)
  })
}

export function localAreas(map, db) {
  const tables = map.tables.filter((t) => t.database === db.id)
  if (tables.length <= 6) return []
  const usage = tableUsage(map, db.id)
  const sharedFile = tables.every((t) => t.source.file === tables[0].source.file)
  if (sharedFile && !usage.some((row) => row.users.length)) {
    const areas = relatedAreas(map, db, tables)
    if (areas) return areas
  }
  const limit = Math.min(9, Math.ceil(Math.sqrt(tables.length / 2)))
  // Однотипные имена держим рядом. Общие места записи сильнее связывают таблицы, чем чтения.
  const keys = bySubject(usage)
  if (keys.size < 2) return []
  const buckets = Array.from(keys, ([key, rows]) => ({ key, rows, features: new Map() }))
  for (const b of buckets)
    for (const t of b.rows) {
      const add = (key, n) => b.features.set(key, (b.features.get(key) || 0) + n)
      add(t.migration, 2)
      for (const word of t.name.toLowerCase().split('_').map(stem))
        if (identity.has(word)) add('subject:identity', 6)
      // Учитываем предметные слова и в названии модуля, и в составном имени таблицы.
      const words = new Set(
        [t.name, ...t.users.map((u) => u.file)].flatMap((s) =>
          s
            .toLowerCase()
            .split(/[\/._-]/)
            .map(stem),
        ),
      )
      for (const key of words) {
        if (identity.has(key)) add('subject:identity', 1)
        else if (keys.has(key) && key.length > 2) add('subject:' + key, 1)
      }
      for (const { file, writes } of t.users) {
        add(file, writes ? 4 : 2)
        const parent = file.split('/').at(-2)
        if (parent && parent !== 'src') add(parent, 1)
      }
    }
  const affinity = (a, b) => {
    let score = 0
    for (const [key, n] of a.features) score += Math.min(n, b.features.get(key) || 0)
    return score / Math.sqrt(a.rows.length * b.rows.length)
  }
  buckets.sort((a, b) => b.rows.length - a.rows.length)
  const groups = buckets.splice(0, limit)
  const separate = []
  for (const b of buckets) {
    const score = (g) => affinity(g, b) - g.rows.length / tables.length
    const group = groups.reduce((a, g) => (score(a) >= score(g) ? a : g))
    if (!affinity(group, b)) {
      separate.push(b)
      continue
    }
    group.rows.push(...b.rows)
    for (const [key, n] of b.features) group.features.set(key, (group.features.get(key) || 0) + n)
  }
  if (separate.length) {
    if (groups.length === 9) separate.unshift(groups.pop())
    groups.push({
      key: separate.length === 1 ? separate[0].key : 'Другие таблицы',
      rows: separate.flatMap((b) => b.rows),
    })
  }
  return groups.map((g) => {
    const users = g.rows.flatMap((row) => row.users.map((u) => u.file))
    const common = Array.from(Map.groupBy(users, (f) => f)).sort(
      (a, b) => b[1].length - a[1].length,
    )[0]
    const description = common
      ? 'В ' +
        common[0] +
        ' есть запросы к ' +
        common[1].length +
        ' из ' +
        g.rows.length +
        ' таблиц области.'
      : 'Таблицы объединены по именам и миграциям. Запросы в коде пока не найдены.'
    return tableArea(
      db.id,
      label(g.key),
      description,
      g.rows.map((row) => tables[row.i]),
    )
  })
}
