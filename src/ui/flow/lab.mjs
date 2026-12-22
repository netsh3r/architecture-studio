export function outcome(steps, expect) {
  const last = steps.at(-1).after,
    event = steps.find((s) => s.fn === 'saveEvent')?.after,
    ack = steps.find((s) => s.fn === 'respond')?.after.AMQP,
    message = steps.find((s) => s.fn === 'receive')?.after
  const actual = {
    ...last,
    saved: !!event && event.id === last.orderId && event.type === 'OrderCreated',
    published: !!ack?.confirmed && ack.id === last.orderId,
    received: !!message && message.orderId === last.orderId && message.sourceEvent === 'OrderCreated',
  }
  const pass = Object.entries(expect).every(([k, v]) => v === actual[k])
  return { actual, pass, steps, issue: steps.find((s) => s.fn === 'respond')?.issue }
}
export function locations(fn) {
  return (
    fn?.source.split('\n').flatMap((text, i, lines) => {
      const mark = text.match(/stopBefore\((\d+)/),
        next = lines.findIndex((s, j) => j > i && s.trim() && !s.trim().startsWith('//'))
      return mark && next > 0
        ? [{ point: +mark[1], code: lines[next].trim(), line: fn.line + next }]
        : []
    }) || []
  )
}
const stages = [
  ['Шифрование заказа'],
  ['Расшифровка', 'web'],
  ['Сборка OrderDTO'],
  ['Цена и остаток', 'orders'],
  ['Расчёт суммы', 'db'],
  ['Проверка заказа'],
  ['Отказ · HTTP 422', null, 'web'],
  ['Запись события', 'orders'],
  ['Ответ · HTTP 201', 'db', 'web'],
  ['Публикация в RabbitMQ', 'orders'],
  ['Подготовка уведомления', 'events'],
]
export function debugRows(functions) {
  const rows = functions.flatMap((fn) => locations(fn).map((row) => ({ ...row, fn })))
  const fn = functions.find((f) => f.id === 'web.encryptOrder'),
    lines = fn?.source.split('\n') || [],
    at = lines.findIndex((s) => s.includes('subtle.encrypt('))
  if (at >= 0) rows.push({ point: 0, fn, line: fn.line + at, code: lines[at].trim() })
  return stages.flatMap(([title, from, to], point) => {
    const row = rows.find((r) => r.point === point)
    if (!row) return []
    const node = row.fn.unit
    return [
      { ...row, title, node, paths: [...(from ? [[from, node]] : []), ...(to ? [[node, to]] : [])] },
    ]
  })
}
export function debugFrame(rows, prev, next, action, input, box) {
  const paused = action === 'continue' && !next.ended
  const final = next.answer?.status === 422 ? 6 : next.delivery?.notification ? 10 : 9
  const point = paused ? next.point : action === 'continue' ? final : (prev?.point ?? 0),
    row = rows.find((r) => r.point === point)
  if (!row) throw Error('Не найдена строка шага. Перезапустите отладку.')
  const a = prev?.locals || {},
    b = next.locals || {},
    answer = next.answer,
    delivery = next.delivery
  const values = [
    [input, { base64: box }],
    [{ base64: box }, b.fields],
    [a.fields, b.dto],
    [{ sku: a.dto?.sku }, b.product || { product: null }],
    [a.dto, b.order],
    [a.order, { valid: !b.issue, ...(b.issue ? { issue: b.issue } : {}) }],
    [a.issue ? { issue: a.issue } : input, answer],
    [a.order, b.event],
    [a.event, answer],
    [
      a.event || answer,
      b.received ? { receivedId: b.received.id, type: b.received.type } : delivery?.broker,
    ],
    [delivery?.received || a.received, delivery?.notification],
  ]
  const incoming =
    Object.keys(b).length === 1 && typeof Object.values(b)[0] === 'object' ? Object.values(b)[0] : b
  const [before, after] = paused ? [incoming, {}] : values[point]
  return {
    ...row,
    paused,
    before: before || {},
    after: after || {},
    issue:
      next.problem ||
      delivery?.error ||
      (!paused && (point === 6 ? answer?.reason : point === 5 ? b.issue : '')),
  }
}
