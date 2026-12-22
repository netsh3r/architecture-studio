function processBlock(node, input) {
  const role = [node.kind, node.name, ...(node.functions || [])].join(' ')
  const output = { ...input, step: input.step + 1, handler: node.name }
  if (/database|репозитор|транзакц|save|commit/i.test(role)) {
    output.record = { id: input.id, saved: true }
  } else if (/queue|публикац|publish/i.test(role)) {
    output.event = { id: input.id, status: 'queued' }
  } else if (/проверк|validate|бизнес/i.test(role)) {
    output.valid = input.amount > 0
  } else if (/mobile|client|форма/i.test(role)) {
    output.fields = { amount: String(input.amount), currency: 'RUB' }
  } else {
    output.dto = { id: input.id, amount: Number(input.fields?.amount ?? input.amount) }
  }
  return output
}

export function mockFlow({ nodes, edges }, stream = 0) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const outgoing = Map.groupBy(edges, (edge) => edge.source)
  const forward = edges.filter((edge) => edge.basis !== 'Мок-ответ')
  const targets = new Set(forward.map((edge) => edge.target))
  const entries = nodes.filter((node) => outgoing.has(node.id))
  const roots = entries.filter((node) => !targets.has(node.id))
  if (!roots.length) roots.push(...entries)
  const offset = stream % (roots.length || 1)
  // Показываем каждый вход, но продолжаем маршрут из узла только один раз.
  const visited = new Set()
  const frames = []
  for (const root of [...roots.slice(offset), ...roots.slice(0, offset), ...nodes]) {
    if (visited.has(root.id)) continue
    const id = 'mock-' + (stream + 1) + '-' + (frames.length + 1)
    const amount = [1250, 480, 3200][stream]
    const queue = [{ node: root, input: { id, amount, step: 0 } }]
    for (const { node, input, edge } of queue) {
      const output = processBlock(node, input)
      frames.push({ node, input, output, edge })
      if (visited.has(node.id)) continue
      visited.add(node.id)
      for (const link of outgoing.get(node.id) || []) {
        const target = byId.get(link.target)
        if (target) queue.push({ node: target, input: output, edge: link })
      }
    }
  }
  return frames
}

export function mockStreams(model) {
  const numbers = model.edges.length ? [0, 1, 2] : [0]
  return numbers.map((number) => {
    const frames = mockFlow(model, number)
    if (!model.edges.length) return frames
    return frames.filter((frame) => frame.edge)
  })
}
