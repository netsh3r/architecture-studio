import { dirname, join } from 'node:path'
import { connections } from './resources.mjs'
import { workerTarget } from './discovery.mjs'
import { axumHandler, axumRoutes, routeIndex, prefixedRequest } from './routes.mjs'
import { configuredClients } from './python.mjs'

const endpoint =
  /(?:\b(?:app|router|server|api|http|mux|r)\.(get|put|post|patch|delete|route|HandleFunc|MapGet|MapPost)|@(Get|Post|Put|Delete|Patch)(?:Mapping)?|\[Http(Get|Post|Put|Delete))\s*\(\s*['"]([^'"]+)/i
const outgoing =
  /\b(fetch|axios(?:\.\w+)?|requests?\.\w+|http\.(?:get|post)|client\.(?:get|post))\s*\(\s*['"\x60]([^'"\x60]+)/i
const rawRoute = /(?<!!\s*)\b(?:req|request)\.(?:url|path)\s*(?:===?|\.startsWith\()\s*['"]([^'"]+)/

export function pathKey(path) {
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
  return clean.replace(/\$?\{[^}]+\}|:[\w-]+|<[^>]+>/g, ':param')
}

function ownerAt(members, line) {
  let owner = members.find((fn) => fn.module)
  for (const fn of members) {
    if (fn.module || fn.line > line || fn.end < line) continue
    if (!owner || owner.module || fn.line >= owner.line) owner = fn
  }
  return owner
}

function handlerAt(members, text, line) {
  const name = text.match(/['"]\s*,\s*([\w$]+)\s*\)/)?.[1]
  const handler = members.find((fn) => fn.name === name)
  if (handler) return handler
  if (/^\s*[@[]/.test(text)) {
    return members.find((fn) => !fn.module && fn.line >= line && fn.line <= line + 8)
  }
  return ownerAt(members, line)
}

function record(fn, line, label, destination, reverse = false, entryLine, connection) {
  if (!fn || !destination) return
  const to = destination.unit ?? destination.id
  const next = destination.unit && destination.id
  const connectionLine = connection?.line
  const connectionFile = connection?.file
  fn.operations.push({ line, label, to, next, reverse, entryLine, connectionLine, connectionFile })
  if (destination.unit && !fn.calls.includes(destination.id)) {
    fn.calls.push(destination.id)
  }
}

const drivers = [
  [/['"]pg['"]|psycopg|postgres|asyncpg|Npgsql/i, 'PostgreSQL'],
  [/sqlite/i, 'SQLite'],
  [/mysql/i, 'MySQL'],
]
const sql =
  /\.(?:query|execute|exec|prepare|QueryRow|ExecuteReader)\s*\(\s*[fbr$@]*['"\x60]\s*(select|insert|update|delete|create)\b/i
const message = /\.(sendToQueue|basic_publish|basic_consume|consume|publish|subscribe|produce)\s*\(/
const transforms =
  /^(?:stringify|parse|json|loads|dumps|decode|encode|serialize|deserialize|validate|encrypt|decrypt|toDTO)$/i

function dataOperation(text, context) {
  const browserStore = text.match(/\bindexedDB\.open\(\s*['"]([^'"]+)/)
  if (browserStore) return ['IndexedDB', 'cache', 'IndexedDB', false, browserStore[1]]
  if (/\bopenDatabase\(/.test(text) && /package:sqflite\//.test(context)) {
    return ['SQLite', 'database', 'SQLite']
  }
  if (/\bFlutterSecureStorage\(/.test(text) && /flutter_secure_storage/.test(context)) {
    // Сохраняем ключ ресурса для старых схем. На C1 учитываем локальность по операции.
    return ['Защищённое хранилище', 'external', 'Secure Storage']
  }
  if (/\bUseNpgsql\(/.test(text)) return ['PostgreSQL', 'database', 'EF Core']
  if (/\bnew HttpRequestMessage\(.*\bOpenBaoUrl\b/i.test(text)) {
    return ['OpenBao', 'external', 'HTTP']
  }
  const sqlite = /sqlite3_(?:exec|prepare_v2)\(\w+,\s*"(SELECT|INSERT|UPDATE|DELETE|CREATE)\b/i
  const command = text.match(sql)?.[1] || text.match(sqlite)?.[1]
  if (command) {
    const database = drivers.find(([pattern]) => pattern.test(context))?.[1] ?? 'SQL'
    const action = command.toLowerCase() === 'select' ? 'Чтение' : 'Запись'
    return [database, 'database', action + ' · ' + command.toUpperCase()]
  }
  if (/\bchannel\.get\(/.test(text) && /amqplib|rabbitmq/i.test(context)) {
    return ['AMQP', 'queue', 'Получение', true]
  }
  const method = text.match(message)?.[1]
  if (method && /amqp|rabbit|kafka|pika|sendToQueue|basic_(publish|consume)/i.test(context)) {
    const receive = /consume|subscribe/i.test(method)
    const broker = /kafka/i.test(context) ? 'Kafka' : 'AMQP'
    return [broker, 'queue', receive ? 'Получение' : 'Публикация', receive]
  }
  if (/\b(redis|cache)\.(get|set|del|hget|hset)\s*\(/i.test(text) && /redis/i.test(context))
    return ['Redis', 'cache', 'Кэш']
  if (/\.(findOne|insertOne|updateOne|deleteOne)\(/.test(text) && /mongo/i.test(context))
    return ['MongoDB', 'database', 'Документы']
}

function resourceFor(resources, digest, file, name, kind, identity, scope) {
  const key = [kind, name, identity || scope].filter(Boolean).join(':')
  if (!resources.has(key)) {
    const id = 'resource_' + digest(key)
    resources.set(key, {
      id,
      name: name.slice(0, 64),
      kind,
      identified: !!identity || kind === 'external',
      langs: new Set(),
      files: new Set(),
    })
  }
  const resource = resources.get(key)
  resource.files.add(file)
  resource.count = resource.files.size
  return resource
}

const httpAction =
  /\[Http(Get|Post|Put|Delete|Patch)(?:\("([^"]*)"(?:,\s*\w+\s*=[^\]]+)?\))?(?=\s*[,\]])/

function indexRoutes(entries, files, tests, { mounts: mounted, local }) {
  const routes = new Map()
  const fallback = new Map()
  function add(fn, path, method, file, routeLine, port) {
    if (fn.testOnly) return
    const key = pathKey(path)
    if (!routes.has(key)) routes.set(key, [])
    const line = fn.module || port ? routeLine : fn.line
    routes.get(key).push({ fn, method, file, line, routeLine, port })
    if (!port) fn.endpoint = [method || 'HTTP', key].join(' ').slice(0, 160)
    fn.endpointLine ??= line
    if (fn.file === file) fn.routeLine ??= routeLine
  }
  for (const route of local) {
    if (!tests.has(route.fn.unit))
      add(route.fn, route.path, '', route.fn.file, route.line, route.port)
  }
  for (const [file, members] of files) {
    if (tests.has(members[0].unit)) continue
    const lines = entries.get(file).text.split('\n')
    let controller
    const dotnet = file.endsWith('.cs')
    for (const [index, text] of lines.entries()) {
      if (/^\s*(?:\/\/|#|\*)/.test(text)) continue
      if (dotnet) controller = text.match(/\bRoute\("([^"]+)"\)/)?.[1] ?? controller
      const action = dotnet && text.match(httpAction)
      const handler = file.endsWith('.rs') && text.match(/\.fallback\(\s*([\w:]+)\s*\)/)?.[1]
      if (handler) {
        const owner = ownerAt(members, index + 1)
        const fn = axumHandler(file, handler, files)
        if (!fn || owner?.testOnly || !/\bRouter::new\(/.test(owner?.source)) continue
        // Учитываем только префиксы маршрутов этого роутера. При двух обработчиках выбор неоднозначен.
        const prefixes = new Set(
          [...owner.source.matchAll(/\.route\(\s*"(\/[^/"{}]+)\//g)].map((m) => m[1]),
        )
        // Роутер может целиком делегировать разбор пути функции fallback.
        // Берём только префиксы, проверяемые в обработчике или его прямом вызове.
        const dispatchers = [fn]
        for (const [, name] of fn.source.matchAll(/\b(\w+)\s*\([^()]*\)\.await/g)) {
          const dispatch = axumHandler(fn.file, name, files)
          if (dispatch) dispatchers.push(dispatch)
        }
        for (const dispatch of dispatchers) {
          const checks =
            /\bpath(?:\(\))?\s*(?:==\s*|\.(?:starts_with|strip_prefix)\(\s*)"(\/[^/"{}]+)\//g
          for (const [, prefix] of dispatch.source.matchAll(checks)) prefixes.add(prefix)
        }
        for (const prefix of prefixes) {
          const targets = fallback.get(prefix) || []
          targets.push({ file, line: fn.line, fn, routeLine: index + 1, fallback: true })
          fallback.set(prefix, targets)
        }
        continue
      }
      if (file.endsWith('.rs') && text.includes('.route(')) {
        if (ownerAt(members, index + 1)?.testOnly) continue
        for (const route of axumRoutes(file, lines, index, files)) {
          if (!tests.has(route.fn.unit)) add(route.fn, route.path, route.method, file, index + 1)
        }
        continue
      }
      const python =
        file.endsWith('.py') &&
        text.match(/^\s*@(\w+)\.(get|put|post|patch|delete)\(\s*['"]([^'"]*)['"]/i)
      const match = text.match(endpoint)
      if (python) {
        const fn = handlerAt(members, text, index + 1)
        if (!fn) continue
        for (const url of mounted(file, text, python[3])) {
          if (url.startsWith('/') && (match || url !== python[3]))
            add(fn, url, python[2].toUpperCase(), file, index + 1)
        }
        continue
      }
      let path = match?.[4] ?? (file.endsWith('.swift') ? undefined : text.match(rawRoute)?.[1])
      if (controller && action && !action[2]?.startsWith('/')) {
        path = '/' + controller.replace(/^\/|\/$/g, '') + '/' + (action[2] || '')
      }
      if (!path?.startsWith('/')) continue
      const fn = handlerAt(members, text, index + 1)
      if (!fn) continue
      const verb = (action?.[1] || match?.[1] || match?.[2] || match?.[3] || '').toUpperCase()
      const method = verb.replace(/^MAP/, '').replace(/^(ROUTE|HANDLEFUNC)$/, '')
      for (const url of mounted(file, text, path)) add(fn, url, method, file, index + 1)
    }
  }
  return { routes, fallback }
}

export function proxyRoutes(entries, files) {
  const rules = []
  for (const [file, members] of files) {
    if (!/nginx.*\.conf(?:\.template)?$/i.test(file)) continue
    const locations = []
    const lines = entries.get(file).text.split('\n')
    for (const [index, text] of lines.entries()) {
      const location = text.match(/^\s*location\s+([^{]*)\{/)
      if (location) locations.push(location[1].trim().match(/^(?:\^~\s+)?(\/\S*)$/)?.[1])
      else if (/^\s*}/.test(text)) locations.pop()
      const prefix = locations.at(-1)
      if (!prefix || !/^\s*proxy_pass\s+https?:\/\//.test(text)) continue
      rules.push({
        folder: dirname(file) === '.' ? '' : dirname(file) + '/',
        upstream: text.match(/proxy_pass\s+(\S+);/)?.[1],
        prefix,
        fn: members[0],
        line: index + 1,
      })
    }
  }
  return rules
}

function connectHttp(state, fn, line, address, method, via) {
  const absolute = /^https?:\/\//.test(address)
  let port
  if (absolute) {
    const url = URL.parse(address)
    if (!url) return
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      const host = state.resource(fn.file, url.hostname, 'external')
      return record(fn, line, 'HTTP', host)
    }
    port = url.port
    address = url.pathname
  }
  const key = pathKey(address)
  const prefix = address.match(/^\/[^/]+(?=\/)/)?.[0]
  const routes =
    state.routes.get(key) ??
    (!absolute && state.web.has(fn.unit) ? (state.fallback.get(prefix) ?? []) : [])
  const candidates = routes.filter(
    (route) =>
      (!route.port || route.port === port) && (!method || !route.method || route.method === method),
  )
  if (candidates.length !== 1) {
    state.unresolved.push({
      type: 'HTTP_REQUEST',
      file: fn.file,
      line,
      candidates: candidates.length,
    })
    return
  }
  const target = candidates[0]
  let proxies = state.proxies.filter((proxy) => {
    return fn.file.startsWith(proxy.folder) && address.startsWith(proxy.prefix)
  })
  const useProxy = !absolute && state.web.has(fn.unit)
  if (useProxy && !proxies.length) {
    const configured = state.proxies.filter(
      (p) => p.folder.startsWith('deploy/') && address.startsWith(p.prefix),
    )
    const variants = new Set(configured.map((p) => [p.fn.unit, p.prefix, p.upstream].join('|')))
    if (variants.size === 1 && configured[0].upstream) proxies = [configured[0]]
  }
  if (useProxy && proxies.length > 1) {
    state.unresolved.push({ type: 'PROXY', file: fn.file, line, candidates: proxies.length })
    return
  }
  if (useProxy && proxies.length === 1) {
    const [proxy] = proxies
    record(fn, line, 'HTTP', proxy.fn, false, proxy.line, via)
    const client = { file: fn.file, line }
    record(proxy.fn, proxy.line, 'HTTP', target.fn, false, target.line, client)
  } else {
    record(fn, line, 'HTTP', target.fn, false, target.line, via)
  }
  const op = (useProxy && proxies.length ? proxies[0].fn : fn).operations.at(-1)
  op.route = {
    file: target.file,
    line: target.routeLine,
    ...(target.fallback ? { fallback: true } : {}),
    endpoint: [target.method || method || 'HTTP', pathKey(address)].join(' '),
  }
}

function forwardedRequest(state, fn, target, args, line) {
  if (
    !['Vue', 'JavaScript', 'TypeScript', 'TSX', 'HTML'].includes(fn.language) ||
    state.tests.has(fn.unit)
  )
    return
  const prefixed = prefixedRequest(state, target, args)
  if (prefixed) return connectHttp(state, fn, line, prefixed.path, prefixed.method, target)
  const match = args?.match(/^\(\s*['"\x60](\/[^'"\x60]*)['"\x60]([\s\S]*)/)
  if (!match) return
  const method =
    match[2].match(/\bmethod\s*:\s*['"](\w+)['"]/i)?.[1].toUpperCase() ||
    (/^\s*\)/.test(match[2]) ? 'GET' : undefined)
  let path = match[1]
  let via = target
  if (!/\bfetch\s*\(\s*\w+\s*[,)]/.test(target.source)) {
    // Разрешаем обёртку только по реальной цепочке вызовов до fetch и построителя пути.
    const calls = target.calls.map((id) => state.symbols.get(id))
    if (!calls.some((callee) => /\bfetch\s*\(\s*\w+\s*[,)]/.test(callee?.source))) return
    const pattern = /return\s+\x60(\/[\w/-]+)\/\$\{[\w.]+\}\$\{\w+\}\x60/
    const builders = calls.filter((callee) => pattern.test(callee?.source))
    if (builders.length !== 1) return
    const builder = builders[0]
    const template = builder.source.match(pattern)
    const prefix = template[1]
    // Снимаем префикс только если код действительно нормализует входной путь.
    const stripped = builder.source.match(/\.replace\(\s*\/\^(.+?)\/\s*,\s*['"]['"]\s*\)/)?.[1]
    const normalized = stripped?.replaceAll('\\/', '/').replace(/\(\?=\/\)$/, '')
    if (normalized === prefix && path.startsWith(prefix + '/')) path = path.slice(prefix.length)
    path = prefix + '/:param' + path
    via = {
      file: builder.file,
      line: builder.line + builder.source.slice(0, template.index).split('\n').length - 1,
    }
  }
  connectHttp(state, fn, line, path, method, via)
}

function traceCalls(state, fn) {
  for (const site of fn.sites ?? []) {
    const { line, name, args, memberCall, target: member } = site
    const id = memberCall ? member : fn.targets?.get(name)
    const target = state.symbols.get(id)
    if (target) {
      const { registrationSource, inherited } = site
      const operation = { line, label: name + '()', to: target.unit, next: target.id }
      fn.operations.push({ ...operation, registrationSource, inherited })
      forwardedRequest(state, fn, target, args, line)
    } else if (transforms.test(name)) {
      fn.operations.push({ line, label: name + '()', to: fn.unit })
    }
  }
}

function queueEndpoint(text, members) {
  const channel = text.match(
    /(?:sendToQueue\(|consume\(|queue\s*=|routing_key\s*=)\s*['"]([^'"]+)['"]/,
  )
  if (!channel) return
  const callback = text.match(/(?:on_message_callback\s*=|consume\(['"][^'"]+['"],)\s*(\w+)/)?.[1]
  const handler = members.find((fn) => fn.name === callback)
  return { name: channel[1], handler }
}

function connectQueues(messages) {
  const groups = Map.groupBy(messages, (message) => message.key)
  for (const events of groups.values()) {
    const consumers = events.filter((event) => event.op.reverse)
    if (consumers.length !== 1) continue
    const [consumer] = consumers
    for (const event of events) {
      if (!event.op.reverse && consumer.handler) {
        event.op.subscriber = consumer.handler.id
      }
    }
  }
}

function typedRequest(call, client) {
  const match = call.match(
    /\b(?:request|json|apiRequest)<[^>\n]+>\(\s*['"\x60](\/[^'"\x60]+)['"\x60]\s*(.*)/s,
  )
  if (!match) return
  const [, path, options] = match
  const explicit = options.match(/^,\s*\{\s*method\s*:\s*['"](\w+)['"]/)
  let method = explicit?.[1]
  if (!method && client.bodyMethod) {
    method = options.match(/^,\s*body\(\s*['"](GET|POST|PUT|DELETE|PATCH)['"]/)?.[1]
  }
  if (options.startsWith(')') && client.passThrough) method = 'GET'
  return [call, method && 'http.' + method, path]
}

function clientRequest(entry, lines, index, client) {
  const text = lines[index]
  if (entry.language === 'C#') {
    const request = text.match(
      /new HttpRequestMessage\(HttpMethod\.(\w+),\s*new Uri\(\w+,\s*"([^"]+)"/,
    )
    if (request) return [text, 'http.' + request[1], '/' + request[2].replace(/^\//, '')]
  }
  if (client.dart) {
    if (!/\w+\(\s*(?:'|$)/.test(text)) return
    const call = lines.slice(index, index + 3).join('\n')
    return call.match(/\w+\(\s*'(GET|POST|PUT|DELETE|PATCH)',\s*'(\/[^']+)'/)
  }
  if (client.typed && /\b(?:request|json|apiRequest)</.test(text)) {
    const call = lines.slice(index, index + 5).join('\n')
    return typedRequest(call, client)
  }
}

const forwardsOptions =
  /\binit[^=;\n]*=\s*\{\}\s*\)\s*=>\s*\{\s*const \w+ = await apiRequest\(\w+,\s*\{\s*\.\.\.init([^}]*)\}/

// Группируем места подключения по модулю конфигурации. Отдельный SQL-запрос
// не получает этот адрес автоматически, даже если в проекте найден один пул.
function postgresConnection(lines, index) {
  const text = lines[index]
  if (/\b(?:PgConnection|PgPool)::connect(?:_lazy)?(?:_with)?\s*\(/.test(text)) return true
  if (!/\.connect(?:_lazy)?(?:_with)?\s*\(/.test(text)) return false
  const expression = lines.slice(Math.max(0, index - 12), index + 1).join('\n')
  return /\bPgPoolOptions::new\(\)[^;{}]*?\.connect(?:_lazy)?(?:_with)?\s*\([^\n]*$/.test(
    expression,
  )
}
function traceIO(state, entry, members, files) {
  if (state.tests.has(members[0].unit)) return
  const context = entry.text
  const httpOptions = /\bhttps?\.request\(/.test(context)
  const overrides = context.match(forwardsOptions)?.[1]
  const client = {
    dart: entry.language === 'Dart' && /\b(?:http\.|\.send\()/.test(context),
    typed: /\b(?:fetch|apiRequest)\(/.test(context),
    bodyMethod: /\bconst body\s*=\s*\(\s*method\b[^;]{0,200}=>\s*\(\{\s*method,/.test(context),
    passThrough: overrides != null && !/\bmethod\b/.test(overrides),
  }
  const lines = context.split('\n')
  const shell = entry.language === 'Shell' || /\.(?:command|zsh|sh)$/.test(entry.file)
  for (const ref of entry.imports) {
    if (!ref.worker) continue
    const targets = files.get(workerTarget(entry.file, ref.path))
    const target = targets?.find((item) => item.module) ?? targets?.[0]
    const caller = ownerAt(members, ref.line)
    if (target) record(caller, ref.line, 'Worker', target)
    else state.unresolved.push({ type: 'STARTS', file: entry.file, line: ref.line })
  }
  for (const [index, text] of lines.entries()) {
    if (/^\s*(?:\/\/|#|\*)/.test(text)) continue
    if (entry.language === 'Rust' && postgresConnection(lines, index)) {
      const fn = ownerAt(members, index + 1)
      if (fn && !fn.testOnly && !state.tests.has(fn.unit)) {
        const db = state.resource(
          entry.file,
          'PostgreSQL',
          'database',
          'sqlx:' + entry.file,
          fn.unit,
        )
        record(fn, index + 1, 'Подключение', db, false, undefined, {
          file: entry.file,
          line: index + 1,
        })
      }
    }
    const command =
      shell && text.match(/(?:^|\s)(?:node|python3?)\s+["']?([\w./-]+\.(?:[cm]?js|py))\b/)
    if (command) {
      const targets = files.get(join(dirname(entry.file), command[1]))
      const target = targets?.find((item) => item.module) ?? targets?.[0]
      if (target) record(ownerAt(members, index + 1), index + 1, 'Запуск', target)
      else state.unresolved.push({ type: 'STARTS', file: entry.file, line: index + 1 })
    }
    const socket = text.match(/\bcreateConnection\(process\.env\.(\w+)\)/)
    if (socket) {
      const route = state.socket(socket[1])
      const caller = ownerAt(members, index + 1)
      const server = route && ownerAt(route.members, route.line)
      if (caller && server) {
        record(caller, index + 1, 'Socket', server, false, route.line, route.binding)
      } else {
        state.unresolved.push({ type: 'SOCKET', file: entry.file, line: index + 1 })
      }
    }
    const swiftRequest =
      entry.language === 'Swift' &&
      text.match(/URLSession\b.*\.(data|dataTask)\(.*URL\(string:\s*"(https?:\/\/[^"]+)"/)
    const platformRequest = clientRequest(entry, lines, index, client)
    if (entry.language === 'Python') {
      const arg = text.match(
        /\bawait\s+(?:client|session|http|self\._?client)\.(?:get|post|put|patch|delete)\(\s*(f["']\{self\.base_url\}\/|\w+)(?=[,\s)]|.*["'])/,
      )?.[1]
      const fn = arg && ownerAt(members, index + 1)
      const binding = fn && state.configured(fn, arg, index + 1)
      if (binding) {
        const service = state.resource(
          entry.file,
          binding.name,
          'external',
          'settings:' + binding.key,
        )
        record(fn, index + 1, 'HTTP', service, false, undefined, binding)
      }
    }
    const direct = text.match(outgoing)
    const valid =
      direct?.[1] !== 'fetch' ||
      ['Vue', 'JavaScript', 'TypeScript', 'TSX', 'HTML'].includes(entry.language)
    const request = (valid && direct) || swiftRequest || platformRequest
    const option = httpOptions && text.match(/\bpath:\s*['"](\/[^'"]*)/)
    const sqlx =
      entry.language === 'Rust' &&
      text.match(
        /\bsqlx::query(?:_as|_scalar)?!?\s*(?:<[^>]+>)?\(\s*(?:\w+,\s*)?r?#*"\s*(select|insert|update|delete)\b/i,
      )
    const data = sqlx
      ? dataOperation(
          '.execute("' + sqlx[1],
          /PgPool|Postgres/.test(context) ? 'postgres' : context,
        )
      : dataOperation(text, context)
    if (!request && !option && !data) continue
    const line = index + 1
    const fn = ownerAt(members, line) ?? (data && members[0])
    if (!fn || fn.testOnly) continue
    if (data) {
      const [technology, kind, label, reverse, store] = data
      const channel = kind === 'queue' && queueEndpoint(text, members)
      const address = state.connection(entry.file, text, technology)
      const name = address?.name || technology
      let identity = store && JSON.stringify([fn.unit, store])
      if (address || channel) identity = JSON.stringify([address?.key, channel?.name])
      const resource = state.resource(entry.file, name, kind, identity, fn.unit)
      const count = fn.operations.length
      record(fn, line, label, resource, reverse, undefined, address)
      if (channel && fn.operations.length > count) {
        if (reverse && channel.handler) channel.handler.subscriptionLine ??= line
        state.messages.push({
          key: resource.id,
          op: fn.operations[count],
          handler: channel.handler,
        })
      }
    }
    const address = request?.[2] ?? option?.[1]
    if (address) {
      const explicit = text.match(/\bmethod\s*:\s*['"](\w+)/i)?.[1]
      const inferred = client.dart && platformRequest ? request[1] : request?.[1]?.split('.')[1]
      const method =
        explicit ??
        inferred ??
        (request?.[1] === 'fetch' && /['"\x60]\s*\)/.test(text) ? 'GET' : undefined)
      connectHttp(state, fn, line, address, method?.toUpperCase())
    }
  }
}

export function analyze(entries, functions, unresolved, digest, dependencies, groups) {
  const files = Map.groupBy(functions, (fn) => fn.file)
  const resources = new Map()
  const tests = new Set(groups.filter((group) => group.role === 'tests').map((group) => group.id))
  const paths = routeIndex(entries, files, ownerAt)
  const state = {
    unresolved,
    tests,
    entries,
    ...indexRoutes(entries, files, tests, paths),
    configured: configuredClients(entries, dependencies, files, tests),
    proxies: proxyRoutes(entries, files),
    socket: paths.socket,
    web: new Set(groups.filter((group) => group.role === 'web').map((group) => group.id)),
    messages: [],
    symbols: new Map(functions.map((fn) => [fn.id, fn])),
    connection: connections(entries, dependencies),
    resource: (file, name, kind, identity, scope) =>
      resourceFor(resources, digest, file, name, kind, identity, scope),
  }
  for (const fn of functions) fn.operations = []
  for (const fn of functions) traceCalls(state, fn)
  for (const [file, members] of files) traceIO(state, entries.get(file), members, files)
  connectQueues(state.messages)
  const byName = Map.groupBy(resources.values(), (resource) => resource.name)
  for (const group of byName.values()) {
    if (group.length < 2) continue
    for (const resource of group) resource.name += ' · ' + resource.id.slice(-6)
  }
  for (const fn of functions) fn.operations.sort((a, b) => a.line - b.line)
  return [...resources.values()]
}
