export function readRows(emit) {
  let depth = 0
  let quoted = false
  let escaped = false
  let pending = ''
  return (delta) => {
    for (const char of delta) {
      const starts = !quoted && depth === 1 && char === '{'
      if (starts || pending) pending += char
      if (escaped) {
        escaped = false
      } else if (quoted && char === '\\') {
        escaped = true
      } else if (char === '"') {
        quoted = !quoted
      } else if (!quoted && char === '{') {
        depth++
      } else if (!quoted && char === '}') {
        depth--
        if (depth === 1 && pending) {
          emit(JSON.parse(pending))
          pending = ''
        }
      }
    }
  }
}
