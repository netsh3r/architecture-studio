const sensitive =
  /pass(?:word|wd|phrase)|private|secret|token|key|auth|cookie|credential|connection[_-]?string|session|bearer|^pwd$|^env$/i

function canDisplay({ name, type }) {
  if (/^__|^(special variables|function variables|len\(\))$/i.test(name)) return false
  if (['this', 'self', '__proto__', '[[Prototype]]', 'prototype'].includes(name)) return false
  return type !== 'function' && !sensitive.test(name)
}

async function readVariables(session, reference, limit) {
  const { variables } = await session.customRequest('variables', {
    variablesReference: reference,
    start: 0,
    count: limit,
  })
  return variables.slice(0, limit).filter(canDisplay)
}

async function readLocals(session, frameId) {
  const { scopes } = await session.customRequest('scopes', { frameId })
  const local = scopes.find(
    (scope) =>
      !scope.expensive && (scope.presentationHint === 'locals' || /local|локальн/i.test(scope.name)),
  )
  const values = Object.create(null)
  if (!local) return values
  const variables = await readVariables(session, local.variablesReference, 32)
  let expanded = 0
  for (const variable of variables) {
    if (!variable.variablesReference) {
      values[variable.name.slice(0, 80)] = String(variable.value).slice(0, 160)
      continue
    }
    if (++expanded > 4) continue
    const fields = await readVariables(session, variable.variablesReference, 16).catch(() => [])
    for (const field of fields) {
      if (field.variablesReference || Object.keys(values).length >= 32) continue
      const fieldName = field.name.replace(/^(['"])(.*)\1$/, '$2')
      values[(variable.name + '.' + fieldName).slice(0, 80)] = String(field.value).slice(0, 160)
    }
  }
  return values
}

module.exports = { readLocals, canDisplay, sensitive }
