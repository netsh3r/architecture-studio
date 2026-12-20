function endpoint(parts, peer, incoming) {
  const storage = ['database', 'cache'].includes(peer.kind)
  const adapter = parts.find((part) =>
    /\bdao\b|доступ.+баз|работа с базой|data(?:base)?.?access/i.test(part.name + ' ' + part.id),
  )
  if (storage && adapter) return adapter
  const entry = /вход|при[её]м|обработчик|контроллер|controller|handler/i
  const repository = /репозитор|хранилищ|доступ к данным|repository|storage|dao/i
  const client = /синхрон|клиент|отправк|шлюз|client|gateway|sync/i
  let role = entry
  if (storage) role = repository
  else if (!incoming) role = client
  const match = parts.find((part) => role.test(part.name))
  return match || parts.at(incoming ? 0 : -1)
}

function externalLinks(model, unit, parts, calls) {
  const ids = new Set(parts.map((part) => part.id))
  const outside = calls.filter((edge) => ids.has(edge.source) !== ids.has(edge.target))
  const links = outside.map((edge) => ({ ...edge, basis: 'Вызов из кода' }))
  for (const edge of model.edges) {
    const incoming = edge.target === unit.id
    if (!incoming && edge.source !== unit.id) continue
    const id = incoming ? edge.source : edge.target
    const peer = model.nodes.find((node) => node.id === id)
    if (!peer || outside.some((call) => (incoming ? call.source : call.target) === id)) continue
    const part = endpoint(parts, peer, incoming)
    const ends = incoming ? { source: id, target: part.id } : { source: part.id, target: id }
    const label = edge.label || 'Запрос'
    links.push({ ...ends, label, basis: 'Связь C2 · компонент выбран по роли', estimated: true })
  }
  // Ответ на чтение нужен только для симуляции, он не меняет модель.
  for (const { source, target, label } of [...links]) {
    if (!/чтени|читает|получени|и ответы|\bread\b|\bselect\b/i.test(label)) continue
    if (links.some((item) => item.source === target && item.target === source)) continue
    links.push({ source: target, target: source, label: 'Ответ', basis: 'Мок-ответ', estimated: true })
  }
  return links
}

export function withNeighbors(model, unit, graph) {
  const placeholder = { ...unit, id: '@empty', context: true, x: 0, y: 0 }
  const parts = graph.nodes.length ? graph.nodes : [placeholder]
  const links = externalLinks(model, unit, parts, graph.calls)
  const ids = new Set(links.flatMap((link) => [link.source, link.target]))
  const peers = model.nodes.filter((node) => ids.has(node.id))
  if (!peers.length) return graph
  const requests = links.filter((edge) => edge.basis !== 'Мок-ответ')
  const inputs = new Set(requests.map((edge) => edge.source))
  const outputs = new Set(requests.map((edge) => edge.target))
  const xs = parts.map((part) => part.x)
  const ys = parts.map((part) => part.y)
  const middle = (Math.min(...ys) + Math.max(...ys)) / 2
  const sides = Map.groupBy(peers, (node) => {
    if (!inputs.has(node.id)) return false
    return !outputs.has(node.id) || ['client', 'mobile'].includes(node.kind)
  })
  const neighbors = Array.from(sides).flatMap(([left, column]) => {
    const x = left ? Math.min(...xs) - 460 : Math.max(...xs) + 460
    return column.map((node, index) => ({
      ...node,
      context: true,
      x,
      y: middle + (index - (column.length - 1) / 2) * 230,
    }))
  })
  return {
    nodes: [...parts, ...neighbors],
    edges: [...graph.edges, ...links],
    boundary: unit.name,
  }
}
