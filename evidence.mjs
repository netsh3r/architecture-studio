import { dirname, join } from 'node:path'

const endpoint =
  /(?:\b(?:app|router|server|api|http|mux|r)\.(get|put|post|patch|delete|route|HandleFunc|MapGet|MapPost)|@(Get|Post|Put|Delete|Patch)(?:Mapping)?|\[Http(Get|Post|Put|Delete))\s*\(\s*['"]([^'"]+)/i
const outgoing =
  /\b(fetch|axios(?:\.\w+)?|requests?\.\w+|http\.(?:get|post)|client\.(?:get|post))\s*\(\s*['"\x60]([^'"\x60]+)/i
const rawRoute = /\b(?:req|request)\.(?:url|path)\s*(?:===?|\.startsWith\()\s*['"]([^'"]+)/

function pathKey(path) {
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

function record(links, fn, line, label, destination, reverse = false, entryLine) {
  if (!fn || !destination) return
  const to = destination.unit ?? destination.id
  fn.operations.push({ line, label, to, next: destination.unit && destination.id, reverse, entryLine })
  if (destination.unit && !fn.calls.includes(destination.id)) {
    fn.calls.push(destination.id)
  }
  if (to === fn.unit) return
  const source = reverse ? to : fn.unit
  const target = reverse ? fn.unit : to
  const key = [source, target, label].join(':')
  links.set(key, { source, target, label })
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
  const command = text.match(sql)?.[1]
  if (command) {
    const database = drivers.find(([pattern]) => pattern.test(context))?.[1] ?? 'SQL'
    const action = command.toLowerCase() === 'select' ? 'Чтение' : 'Запись'
    return [database, 'database', action + ' · ' + command.toUpperCase()]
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

function resourceFor(resources, digest, file, name, kind) {
  const key = kind + ':' + name
  if (!resources.has(key)) {
    const id = 'resource_' + digest(key)
    resources.set(key, { id, name: name.slice(0, 64), kind, langs: new Set(), files: new Set() })
  }
  const resource = resources.get(key)
  resource.files.add(file)
  resource.count = resource.files.size
  return resource
}

function indexRoutes(entries, files) {
  const routes = new Map()
  for (const [file, members] of files) {
    if (members[0].unit.endsWith('_tests')) continue
    const lines = entries.get(file).text.split('\n')
    for (const [index, text] of lines.entries()) {
      const match = text.match(endpoint)
      const path = match?.[4] ?? text.match(rawRoute)?.[1]
      if (!path?.startsWith('/') || /^\s*(?:\/\/|#|\*)/.test(text)) continue
      const fn = handlerAt(members, text, index + 1)
      if (!fn) continue
      const verb = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').toUpperCase()
      const method = verb.replace(/^MAP/, '').replace(/^(ROUTE|HANDLEFUNC)$/, '')
      const key = pathKey(path)
      if (!routes.has(key)) routes.set(key, [])
      routes.get(key).push({ fn, method, line: fn.module ? index + 1 : fn.line })
      fn.endpoint ??= [method || 'HTTP', key].join(' ').slice(0, 90)
      fn.endpointLine ??= fn.module ? index + 1 : fn.line
      fn.routeLine ??= index + 1
    }
  }
  return routes
}

function connectHttp(state, fn, line, address, method) {
  if (/^https?:\/\//.test(address)) {
    const url = URL.parse(address)
    if (!url) return
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      const host = state.resource(fn.file, url.hostname, 'external')
      return record(state.links, fn, line, 'HTTP', host)
    }
    address = url.pathname
  }
  const routes = state.routes.get(pathKey(address)) ?? []
  const targets = routes.filter((route) => !method || !route.method || route.method === method)
  if (targets.length !== 1) return
  const target = targets[0]
  record(state.links, fn, line, 'HTTP', target.fn, false, target.line)
}

function traceCalls(state, fn) {
  for (const { line, name, args, memberCall, target: member } of fn.sites ?? []) {
    const id = memberCall ? member : fn.targets?.get(name)
    const target = state.symbols.get(id)
    if (target) {
      fn.operations.push({ line, label: name + '()', to: target.unit, next: target.id })
      const path = args?.match(/^\(\s*['"]([^'"]+)/)?.[1]
      if (path && /\bfetch\s*\(\s*\w+\s*[,)]/.test(target.source)) {
        connectHttp(state, fn, line, path)
      }
    } else if (transforms.test(name)) {
      fn.operations.push({ line, label: name + '()', to: fn.unit })
    }
  }
}

function queueEndpoint(text, members) {
  const channel = text.match(/(?:sendToQueue\(|consume\(|queue\s*=|routing_key\s*=)\s*['"]([^'"]+)['"]/)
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

function traceIO(state, entry, members, files) {
  if (members[0].unit.endsWith('_tests')) return
  const context = entry.text
  const httpOptions = /\bhttps?\.request\(/.test(context)
  for (const [index, text] of context.split('\n').entries()) {
    if (/^\s*(?:\/\/|#|\*)/.test(text)) continue
    const request = text.match(outgoing)
    const option = httpOptions && text.match(/\bpath:\s*['"](\/[^'"]*)/)
    const data = dataOperation(text, context)
    const worker = text.match(/new Worker\((?:new URL\()?\s*['"](\.[^'"]+)/)?.[1]
    if (!request && !option && !data && !worker) continue
    const line = index + 1
    const fn = ownerAt(members, line)
    if (!fn) continue
    if (data) {
      const [name, kind, label, reverse] = data
      const resource = state.resource(entry.file, name, kind)
      const count = fn.operations.length
      record(state.links, fn, line, label, resource, reverse)
      if (kind === 'queue' && fn.operations.length > count) {
        const channel = queueEndpoint(text, members)
        if (channel) {
          if (reverse && channel.handler) channel.handler.subscriptionLine ??= line
          state.messages.push({
            key: name + ':' + channel.name,
            op: fn.operations[count],
            handler: channel.handler,
          })
        }
      }
    }
    if (worker) {
      const targets = files.get(join(dirname(entry.file), worker))
      record(state.links, fn, line, 'Worker', targets?.find((item) => item.module) ?? targets?.[0])
    }
    const address = request?.[2] ?? option?.[1]
    if (address) {
      const explicit = text.match(/\bmethod\s*:\s*['"](\w+)/i)?.[1]
      const method = explicit ?? request?.[1].split('.')[1]
      connectHttp(state, fn, line, address, method?.toUpperCase())
    }
  }
}

export function analyze(entries, functions, links, digest) {
  const files = Map.groupBy(functions, (fn) => fn.file)
  const resources = new Map()
  const state = {
    links,
    routes: indexRoutes(entries, files),
    messages: [],
    symbols: new Map(functions.map((fn) => [fn.id, fn])),
    resource: (file, name, kind) => resourceFor(resources, digest, file, name, kind),
  }
  for (const fn of functions) fn.operations = []
  for (const fn of functions) traceCalls(state, fn)
  for (const [file, members] of files) traceIO(state, entries.get(file), members, files)
  connectQueues(state.messages)
  for (const fn of functions) fn.operations.sort((a, b) => a.line - b.line)
  return [...resources.values()]
}
