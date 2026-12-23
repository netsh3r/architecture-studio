import { basename, dirname, extname } from 'node:path'
import { componentOrigin } from '../shared/graph.mjs'

const suffix = /(Controller|Repository|Service|Mapper|Page|Screen|ViewModel|View|Store|Form)$/

function stem(name) {
  const subject = name.replace(/^I(?=[A-Z])/, '').replace(suffix, '')
  return subject
    .replace(/ies$/, 'y')
    .replace(/([^s])s$/, '$1')
    .toLowerCase()
    .replace(/[-_]/g, '')
}

function domainGroups(files) {
  const domains = new Map()
  for (const { file } of files) {
    const feature = file.match(/(?:^|\/)(?:features|modules|domains)\/([^/]+)\//i)
    const name = basename(file, extname(file))
    const controller = name.match(/^(.+)Controller$/)
    const endpoint = file.match(
      /(?:^|\/)(?:routers|views)\/([a-zA-Z][\w-]*?)(?:View)?\.(?:py|vue)$/,
    )
    const subject = feature?.[1] || controller?.[1] || endpoint?.[1]
    if (!subject || subject === 'Base') continue
    domains.set(stem(subject), subject)
  }
  return domains
}

function frameworkGroup(file, role, domains) {
  if (role === 'mobile' && !file.includes('/lib/')) {
    if (/(^|\/)(android|ios)\//.test(file)) return 'Платформы'
  }
  if (role === 'mobile') {
    const screen = file.match(/(?:^|\/)lib\/ui\/([^/]+)\//)
    if (screen) return screen[1]
    if (/(^|\/)assets\//.test(file)) return 'Ресурсы'
  }
  if (role === 'web' && domains.size) {
    const feature = file.match(/\/components\/([^/]+)\//)
    if (feature) return feature[1]
    const shared = file.match(/(?:^|\/)shared\/([^/]+)\//)
    if (shared) return 'Общие · ' + shared[1]
    if (/\/(pages|widgets)\//.test(file)) return 'Экраны и виджеты'
    if (/\/(assets|styles)\//.test(file)) return 'Оформление'
    return 'Оболочка приложения'
  }
  if (role === 'api' && domains.size && file.endsWith('.cs')) {
    const data = /\/(Context|Migrations|Models|Repositories|Filtering)\//.test(file)
    const shared = /\/(Interfaces|Configuration|Observability|Middleware)\//.test(file)
    if (data) return 'Доступ к данным'
    if (shared) return 'Инфраструктура'
    if (/\/Host\/[^/]+$/.test(file)) return 'Запуск сервера'
  }
}

function responsibility(file, domains, callers, prefixes, role) {
  const feature = file.match(/(?:^|\/)(?:features|modules|domains)\/([^/]+)\//i)
  if (feature) return feature[1]
  const name = basename(file, extname(file))
  if (domains.has(stem(name))) return domains.get(stem(name))
  if (file.endsWith('.py') && /(?:^|\/)services\//.test(file)) {
    const words = name.split('_')
    while (words.length > 1) {
      words.pop()
      const subject = domains.get(stem(words.join('_')))
      if (subject) return subject
    }
  }
  const consumers = callers.get(file)
  if (consumers?.size === 1 && suffix.test(name)) return [...consumers][0]
  if (file.endsWith('.cs') && suffix.test(name)) {
    const domain = [...domains.keys()].filter((key) => key.endsWith(stem(name)))
    if (domain.length === 1) return domains.get(domain[0])
  }
  const folders = dirname(file).split('/')
  const folder = folders.find((key) => domains.has(stem(key)))
  if (folder) return domains.get(stem(folder))
  const pages = file.match(/\/pages\/([^/]+)/)?.[1]?.toLowerCase()
  const matches = pages && [...domains.keys()].filter((key) => pages.startsWith(key))
  if (matches?.length === 1) return domains.get(matches[0])
  if (/\/(state|data)\/[^/]+\.dart$/.test(file)) {
    const prefix = name.split('_')[0]
    if (prefixes.get(dirname(file) + '/' + prefix)?.length >= 2 && prefix.length > 2) {
      return prefix
    }
  }
  return frameworkGroup(file, role, domains)
}

function controllerCalls(functions, symbols) {
  const callers = new Map()
  for (const fn of functions) {
    const controller = fn.typeName?.match(/^(.+)Controller$/)?.[1]
    if (!controller) continue
    for (const id of fn.calls) {
      const target = symbols.get(id)
      if (target?.unit !== fn.unit || target.file === fn.file) continue
      if (!callers.has(target.file)) callers.set(target.file, new Set())
      callers.get(target.file).add(controller)
    }
  }
  return callers
}

const capabilities = [
  [/^(neighborhood|navigation|entries|menu|sidebar)$/, 'Навигация'],
  [/^(plans|people|reconcile|assembly)$/, 'Построение модели'],
  [/^(scaffold|templates|writing|generator)$/, 'Генерация кода'],
  [/^(filters|exclusions|validation)$/, 'Проверка архитектуры'],
  [
    /^(ui|sheet dialog|project picker|level help|explanation|table fields)$/,
    'Рабочее пространство',
  ],
  [/^(state|scope|context)$/, 'Состояние приложения'],
  [/^(shared|common|utils)$/, 'Общие механизмы'],
  [/^core$/, 'Ядро приложения'],
  [/^lib$/, 'Библиотека приложения'],
  [/^(recorder|extension)$/, 'Запись событий'],
  [/^(index code|search|catalog)$/, 'Поиск по коду'],
  [/^(demo|examples?|sandbox)$/, 'Демонстрационная среда'],
  [/^(model|models|schema|types|contracts?|validation)$/, 'Модель данных'],
  [/^(layout|workspace|app shell|shell)$/, 'Рабочее пространство'],
  [/^(code|replay)$/, 'Просмотр кода'],
  [/^source$/, 'Работа с исходниками'],
  [/^playback$/, 'Воспроизведение'],
  [/^flow$/, 'Визуализация потока'],
  [/^(scenario|scenarios|runner)$/, 'Исполнение сценариев'],
  [/^(pause|control|lifecycle)$/, 'Управление выполнением'],
  [/^(tests?|specs?)$/, 'Проверка поведения'],
  [/^(bridge|adapters?|integration)$/, 'Интеграции'],
  [/^(mappers?|converters?)$/, 'Преобразование данных'],
  [/^(services?|domain)$/, 'Прикладная логика'],
  [/^(server|router|routes?|http|endpoints?|handlers?|controllers?)$/, 'Приём запросов'],
  [/^(storage|store|database|data|db|queries|persistence)$/, 'Хранение данных'],
  [/^(auth|permissions|login|sessions?|identity)$/, 'Управление доступом'],
  [/^(clients?|gateway|transport|sockets?|network)$/, 'Обмен данными'],
  [/^(workers?|queue|jobs?|scheduler)$/, 'Фоновые задачи'],
  [/^(analysis|parser|parse|discovery|syntax|languages|grammar)$/, 'Анализ исходников'],
  [/^(audit|facts|levels|review|evidence)$/, 'Проверка архитектуры'],
  [/^(projects?|workspace|paths|watch|files?)$/, 'Управление проектами'],
  [
    /^(debug|project debug|terminal|recordings?|suites|trace|follow|editor link)$/,
    'Выполнение и отладка',
  ],
  [/^(canvas|composer|inspector|inside|dialog|component view|details|c4)$/, 'Редактор архитектуры'],
  [/^(diagram|graph|layout|buses|routing|connection bus|bus trace)$/, 'Отображение связей'],
  [/^(assistant|model picker|prompts?|inspection|live review)$/, 'Помощник по архитектуре'],
  [/^(styles?|themes?|assets)$/, 'Оформление'],
  [/^(settings?|config|configuration)$/, 'Настройки'],
]

function capability(file, role, symbols = [], fallback = true) {
  if (symbols.some((fn) => fn.name === 'buildIndex')) return 'Индексация проекта'
  if (/nginx.*conf/i.test(file)) return 'Маршрутизация запросов'
  if (role === 'worker' && /recorder/i.test(file)) return 'Запись событий'
  if (role === 'extension') return 'Интеграция с редактором'
  const name = basename(file, extname(file))
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_.]+/g, ' ')
  const key = words.toLowerCase().replace(/ tests?$/, '')
  if (key === 'scenarios' && /\.[jt]sx$/.test(file)) return 'Просмотр сценариев'
  if (/\.(css|scss|less)$/.test(file)) return 'Оформление'
  const category = capabilities.find(([pattern]) => pattern.test(key))
  if (category) return category[1]
  if (key === 'repository') return 'Хранение данных'
  if (!fallback) return
  if (/^(app|index|main|program|bootstrap)$/.test(key)) {
    if (role === 'web' || role === 'mobile') return 'Оболочка приложения'
    if (role === 'api') return 'Запуск сервера'
    return 'Запуск процесса'
  }
  const domain = name.replace(/(Controller|Service|Repository|ViewModel|Store|Router|Page)$/, '')
  const title = domain.replace(/([a-z])([A-Z])/g, '$1 $2')
  const readable = title.replace(/[-_.]+/g, ' ').trim() || 'Логика приложения'
  return readable[0].toUpperCase() + readable.slice(1)
}

function inheritedRoles(members, index, declarations, role) {
  const owners = new Map()
  for (const { file } of members) {
    const name = capability(file, role, declarations.get(file), false)
    if (!name) continue
    for (const { target } of index.get(file).imports) {
      if (!target || dirname(target) !== dirname(file)) continue
      if (!owners.has(target)) owners.set(target, new Set())
      owners.get(target).add(name)
    }
  }
  return owners
}

function moduleRoots(files, index) {
  const paths = new Set(files.map((item) => item.file))
  const roots = new Map()
  const imports = new Map()
  for (const file of paths) {
    const peers = index.get(file).imports.filter(({ target }) => {
      return paths.has(target) && dirname(target) === dirname(file)
    })
    imports.set(file, new Set(peers.map(({ target }) => target)))
  }
  const entries = new Set()
  const families = new Map()
  const consumers = new Map()
  for (const peers of imports.values()) {
    for (const peer of peers) consumers.set(peer, (consumers.get(peer) || 0) + 1)
  }
  for (const [file, peers] of imports) {
    const prefix = file.slice(0, -extname(file).length) + '-'
    const family = [...peers].filter((peer) => peer.startsWith(prefix))
    for (const peer of family) families.set(peer, file)
    // Общий импорт сам по себе не делает вспомогательный файл отдельным компонентом.
    const exclusive = [...peers].filter((peer) => consumers.get(peer) === 1)
    if (exclusive.length >= 3 || family.length) entries.add(file)
  }
  for (const entry of entries) {
    const queue = [entry]
    const visited = new Set()
    for (let i = 0; i < queue.length; i++) {
      const file = queue[i]
      if (visited.has(file) || (file !== entry && entries.has(file))) continue
      if (families.has(file) && families.get(file) !== entry && file !== entry) continue
      visited.add(file)
      if (!roots.has(file)) roots.set(file, new Set())
      roots.get(file).add(entry)
      queue.push(...imports.get(file))
    }
  }
  const used = new Set()
  for (const [file, owners] of roots) {
    if (owners.size !== 1 || owners.has(file)) continue
    used.add([...owners][0])
  }
  for (const entry of entries) if (!used.has(entry)) roots.delete(entry)
  return roots
}

export function assignComponents(files, functions, discovery) {
  const declarations = Map.groupBy(functions, (fn) => fn.file)
  const previous = new Map()
  const symbols = new Map(functions.map((fn) => [fn.id, fn]))
  const callers = controllerCalls(functions, symbols)
  const units = Map.groupBy(files, (item) => item.unit)
  const origins = new Map()
  const roles = new Map()
  for (const group of discovery.groups.values()) {
    roles.set(group.id, group.role)
  }
  for (const [unit, members] of units) {
    if (!unit) continue
    const domains = domainGroups(members)
    const roots = moduleRoots(members, discovery.files)
    const importedBy = inheritedRoles(members, discovery.files, declarations, roles.get(unit))
    const dart = members.filter(({ file }) => file.endsWith('.dart'))
    const prefixes = Map.groupBy(dart, ({ file }) => {
      return dirname(file) + '/' + basename(file).split('_')[0]
    })
    for (const item of members) {
      const { file } = item
      const domain = responsibility(file, domains, callers, prefixes, roles.get(unit))
      const candidates = roots.get(file)
      const entry = candidates?.size === 1 && [...candidates][0]
      item.origin = componentOrigin(file)
      item.basis = 'path'
      if (entry) {
        item.origin = '@part:' + entry
        item.basis = 'imports'
      }
      if (domain) {
        item.origin = '@part:domain/' + domain
        item.basis = 'domain'
      } else {
        previous.set(file, item.origin)
        const role = roles.get(unit)
        const generic = /^(ui|shared|common|lib|utils|src)$/.test(basename(dirname(file)))
        const anchor = entry || (generic ? file : item.origin.slice(6))
        const local = generic && capability(file, role, declarations.get(file), false)
        const consumers = generic && importedBy.get(file)
        const inherited = consumers?.size === 1 && [...consumers][0]
        const fallback = generic && !entry ? dirname(file) : anchor
        const name = local || inherited || capability(fallback, role, declarations.get(fallback))
        const scope = generic ? dirname(dirname(file)) : dirname(anchor)
        item.origin = '@part:role/' + scope + '/' + name
        if (local || (!inherited && !entry)) item.basis = 'role'
        if (inherited && !local) item.basis = 'imports'
      }
      origins.set(file, item.origin)
    }
  }
  for (const fn of functions) {
    fn.previousOrigin = previous.get(fn.file)
    fn.origin = origins.get(fn.file)
  }
}
