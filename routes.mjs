function priority(fn) {
  if (fn.operations.some((op) => op.label === 'HTTP')) return 4
  if (fn.endpoint) return 3
  if (fn.operations.some((op) => !op.next && op.to !== fn.unit)) return 2
  if (fn.operations.some((op) => op.to !== fn.unit)) return 1
  return 0
}

export function codeRoutes(functions) {
  return functions
    .filter((fn) => fn.operations?.length || fn.endpoint)
    .sort((a, b) => priority(b) - priority(a))
}

export function codeSteps(root, functions) {
  const definitions = new Map(functions.map((fn) => [fn.id, fn]))
  const steps = []
  const seen = new Set()

  function visit(fn, entryLine) {
    const inlineHandler = fn?.module && entryLine
    const key = inlineHandler ? fn.id + ':' + entryLine : fn?.id
    if (!fn || seen.has(key) || steps.length >= 48) return
    seen.add(key)
    const line = entryLine ?? fn.line
    steps.push({ fn, line, label: fn.name, to: fn.unit })
    for (const operation of fn.operations) {
      if (inlineHandler && operation.line !== entryLine) continue
      if (steps.length >= 48) break
      steps.push({ fn, ...operation })
      if (operation.next) visit(definitions.get(operation.next), operation.entryLine)
      if (operation.subscriber) {
        const handler = definitions.get(operation.subscriber)
        if (handler && !seen.has(handler.id) && steps.length < 47) {
          steps.push({
            ...operation,
            reverse: true,
            label: 'Получение',
            fn: handler,
            line: handler.line,
          })
          visit(handler)
        }
      }
    }
  }

  visit(root, root?.endpointLine)
  return steps
}
