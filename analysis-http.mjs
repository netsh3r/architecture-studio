import { clientHandling, serverFailures } from './http-failures.mjs'

const errorFocus = /ошибк|отказ|сбо[йя]|конфликт|\b(?:error|failure|conflict|retry|errors)\b/i

function reloadMethod(fn, client, symbols) {
  const call = fn.operations.find((op) => op.line === client.reloadLine && op.next)
  const helper = symbols.get(call?.next)
  const body = helper?.params?.split(',')[1]?.trim()
  const row = helper?.source?.split('\n').findIndex((line) => {
    const match = line.match(/\bmethod:\s*(\w+)\s*\?\s*['"]POST['"]\s*:\s*['"]GET['"]/)
    return match && match[1] === body
  })
  if (row >= 0) return { method: 'GET', file: helper.file, line: helper.line + row }
}

export function collectHttpFailures(index, functions, focus) {
  const statuses = new Set((focus.match(/\b[45]\d\d\b/g) || []).map(Number))
  if (!statuses.size && !errorFocus.test(focus)) return []
  const symbols = new Map(functions.map((fn) => [fn.id, fn]))
  const files = [...new Set(functions.map((fn) => fn.file))]
  const found = files.flatMap((file) => {
    const entry = index.entries.get(file)
    if (entry?.language !== 'JavaScript' || !/\b[45]\d\d\b/.test(entry.text)) return []
    return serverFailures(entry, statuses.size ? statuses : undefined)
  })
  const relevant = statuses.size
    ? found
    : found.filter((failure) =>
        found.some(
          (other) =>
            other.status === failure.status &&
            (other.path !== failure.path || other.method !== failure.method),
        ),
      )
  return relevant.slice(0, 12).map((failure) => {
    const sharedPath = found.some(
      (other) => other.path === failure.path && other.method !== failure.method,
    )
    if (sharedPath) return { ...failure, clients: [] }
    const clients = new Map()
    for (const fn of functions) {
      if (fn.module) continue
      const client = clientHandling(fn, failure)
      if (!client) continue
      const key = fn.file + ':' + client.callLine
      const method = client.kind === 'retry' ? reloadMethod(fn, client, symbols) : undefined
      clients.set(key, { ...client, unit: fn.unit, method })
    }
    return { ...failure, clients: [...clients.values()].slice(0, 4) }
  })
}

export function failureLines(failures) {
  const files = new Map()
  function add(file, lines) {
    const selected = files.get(file) ?? new Set()
    for (const line of lines) selected.add(line)
    files.set(file, selected)
  }
  for (const failure of failures) {
    add(failure.location.file, failure.lines)
    for (const client of failure.clients) {
      add(client.file, client.lines)
      if (client.method) add(client.method.file, [client.method.line])
    }
  }
  return files
}

export function visibleHttpFailures(failures, samples, index) {
  const visible = new Map(
    samples.filter((item) => item.kind === 'code').map(({ file, lines }) => [file, new Map(lines)]),
  )
  function complete(file, lines) {
    const shown = visible.get(file)
    if (!shown) return false
    const rows = index.entries.get(file).text.split('\n')
    return lines.every((line) => shown.has(line) && shown.get(line) === rows[line - 1]?.trim())
  }
  return failures
    .filter((item) => complete(item.location.file, item.lines))
    .map((item) => ({
      ...item,
      clients: item.clients
        .filter((client) => complete(client.file, client.lines))
        .map((client) => ({
          ...client,
          method:
            client.method && complete(client.method.file, [client.method.line])
              ? client.method
              : undefined,
        })),
    }))
}

function sameRequest(step, failure, needsMethod) {
  const requests = step.action.matchAll(
    /(?:(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+`?)?(\/[\w./-]+)/g,
  )
  for (const [, method, path] of requests) {
    const matchesMethod = method ? method === failure.method : !needsMethod
    if (path.replace(/\.+$/, '') === failure.path && matchesMethod) return true
  }
  if (needsMethod) return false
  return failure.clients.some(
    (client) => client.file === step.evidence?.file && client.callLine === step.evidence.line,
  )
}

function failureOutcome(failure, step) {
  const operation = [failure.method, failure.path].filter(Boolean).join(' ')
  const heading = operation + ' · HTTP ' + failure.status
  const condition =
    failure.guard && heading.length + failure.guard.length + 3 <= 140
      ? heading + ' · ' + failure.guard
      : heading
  const client =
    failure.clients.find(
      (item) => item.file === step.evidence?.file && item.callLine === step.evidence.line,
    ) ??
    (failure.clients.length === 1 && failure.clients[0].unit === step.source
      ? failure.clients[0]
      : undefined)
  const quoted = failure.message
    ? 'Сервер сообщает «' + failure.message.replace(/\.$/, '') + '».'
    : ''
  let reaction = ''
  if (client?.kind === 'retry') {
    const reload = [client.method?.method, client.reload].filter(Boolean).join(' ')
    const reconcile = client.reconcile ? ', согласует версии через reconcile' : ''
    reaction = ' Клиент запрашивает ' + reload + reconcile + ' и повторяет запрос один раз.'
  } else if (client?.kind === 'message') {
    reaction = ' Клиент передаёт сообщение об ошибке в ' + client.handler + '.'
  }
  const message =
    quoted && quoted.length + reaction.length <= 280
      ? quoted
      : 'Сервер отвечает HTTP ' + failure.status + '.'
  const result = message.length + reaction.length <= 280 ? message + reaction : message
  return { condition, result, evidence: failure.location }
}

export function attachHttpFailures(scenarios, failures) {
  if (!scenarios || !failures?.length) return scenarios
  const paths = Map.groupBy(failures, (failure) => failure.path)
  const ambiguous = new Set(
    [...paths]
      .filter(([, items]) => new Set(items.map((item) => item.method)).size > 1)
      .map(([path]) => path),
  )
  return scenarios.map((scenario) => {
    const grounded = new Map()
    for (const step of scenario.steps) {
      for (const failure of failures) {
        if (grounded.has(failure) || !sameRequest(step, failure, ambiguous.has(failure.path)))
          continue
        grounded.set(failure, failureOutcome(failure, step))
      }
    }
    if (!grounded.size) return scenario
    const matched = [...grounded.keys()]
    const remaining = scenario.exceptions.filter(
      ({ evidence }) =>
        !matched.some(
          ({ location }) => location.file === evidence?.file && location.line === evidence.line,
        ),
    )
    return { ...scenario, exceptions: [...grounded.values(), ...remaining].slice(0, 2) }
  })
}
