export function changedRange(before, after) {
  const previous = before.split(/\r?\n/)
  const lines = after.split(/\r?\n/)
  const index = lines.findIndex((line, i) => line !== previous[i])
  const line = index < 0 ? lines.length : index + 1
  let oldEnd = previous.length
  let end = lines.length
  while (end > line && oldEnd >= line && lines[end - 1] === previous[oldEnd - 1]) {
    oldEnd--
    end--
  }
  return { line, end }
}

export function methodAt(functions, position) {
  if (!position) return
  const matches = functions.filter(
    (fn) =>
      fn.file === position.file &&
      fn.unit === position.unit &&
      fn.line <= position.line &&
      fn.end >= position.line,
  )
  return matches.sort((a, b) => {
    if (!!a.module !== !!b.module) return a.module ? 1 : -1
    return a.end - a.line - (b.end - b.line)
  })[0]
}

export function writingBlock(nodes, fn) {
  if (!fn?.id) return
  const method = nodes.find((node) => node.fn?.id === fn.id)
  if (method) return method.id
  const component = nodes.find((node) => node.members?.some((member) => member.id === fn.id))
  if (component) return component.id
  if (fn.file && fn.id.startsWith('@edit:')) {
    const fileOwners = nodes.filter((node) => node.members?.some((member) => member.file === fn.file))
    if (fileOwners.length === 1) return fileOwners[0].id
  }
  const entity = nodes.find(
    (node) => node.file === fn.file && node.line <= fn.atLine && fn.atLine <= (node.end || node.line),
  )
  if (entity) return entity.id
  return nodes.find((node) => node.id === fn.unit)?.id
}
