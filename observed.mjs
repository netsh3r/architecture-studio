function atLine(members = [], line) {
  let best = members.find((fn) => fn.module)
  for (const fn of members) {
    if (fn.module || fn.line > line || fn.end < line) continue
    if (!best || best.module || fn.line >= best.line) best = fn
  }
  return best
}

export function observedGraph(model, functions, observed) {
  if (!model || !observed?.length) return { model, functions }
  const ids = new Set(model.nodes.map((node) => node.id))
  const edges = [...model.edges]
  const code = functions.map((fn) => ({
    ...fn,
    calls: [...fn.calls],
    operations: [...(fn.operations ?? [])],
  }))
  const files = Map.groupBy(code, (fn) => fn.file)
  for (const proof of observed) {
    const { from, to } = proof
    const source = from.unit
    const target = to.unit
    if (!ids.has(source) || !ids.has(target)) continue
    const known = edges.some(
      (edge) =>
        edge.source === source && edge.target === target && (edge.label === 'Вызов' || edge.proof),
    )
    const label = proof.kind === 'test' ? 'Из теста' : 'Из отладки'
    if (source !== target && !known) {
      edges.push({ source, target, label, proof })
    }
    const caller = atLine(files.get(from.file), from.line)
    const callee = atLine(files.get(to.file), to.line)
    if (!caller || !callee || caller === callee || caller.calls.includes(callee.id)) continue
    caller.calls.push(callee.id)
    caller.operations.push({ line: from.line, to: target, next: callee.id, label })
  }
  return { model: { ...model, edges }, functions: code }
}
