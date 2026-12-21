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

export function externalLinks(model, unit, parts, calls) {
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
  // Раскрытие блоков без связей не должно уводить соседей вниз за пределы маршрута.
  const connectedIds = new Set([...graph.edges, ...links].flatMap((edge) => [edge.source, edge.target]))
  const connected = parts.filter((part) => connectedIds.has(part.id))
  const ys = (connected.length ? connected : parts).map((part) => part.y)
  const middle = (Math.min(...ys) + Math.max(...ys)) / 2
  const sides = Map.groupBy(peers, (node) => {
    if (!inputs.has(node.id)) return false
    return !outputs.has(node.id) || ['client', 'mobile'].includes(node.kind)
  })
  const neighbors = Array.from(sides).flatMap(([left, column]) => {
    const dense = parts.length >= 8 || peers.length > 5
    const rows = Math.max(6, Math.ceil(Math.sqrt(column.length * 2)))
    const pitch = dense ? 176 : 230
    const gap = dense ? 356 : 460
    const edge = left ? Math.min(...xs) : Math.max(...xs)
    const side = left ? -1 : 1
    return column.map((node, index) => {
      const lane = Math.floor(index / rows)
      const row = index % rows
      const count = Math.min(rows, column.length - lane * rows)
      return {
        ...node,
        context: true,
        x: edge + side * (gap + lane * 336),
        y: middle + (row - (count - 1) / 2) * pitch,
      }
    })
  })
  return {
    nodes: [...parts, ...neighbors],
    edges: [...graph.edges, ...links],
    boundary: unit.name,
  }
}
