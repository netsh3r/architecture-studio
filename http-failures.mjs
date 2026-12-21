import { parse } from 'acorn'
import { ancestor, simple } from 'acorn-walk'

const paths = new Set(['url', 'path'])

export function syntax(source) {
  try {
    return parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true })
  } catch {
    return undefined
  }
}

function comparison(node, fields) {
  if (node.type !== 'BinaryExpression' || !/^[!=]==?$/.test(node.operator)) return
  for (const [member, literal] of [
    [node.left, node.right],
    [node.right, node.left],
  ]) {
    const owner = member.object?.name
    const field = member.type === 'MemberExpression' && !member.computed && member.property.name
    if (!owner || !fields.has(field) || typeof literal.value !== 'string') continue
    const equals = node.operator.startsWith('=')
    return { owner, value: literal.value, equals, line: node.loc.start.line }
  }
}

function enclosingTests(nodes) {
  const start = nodes.findLastIndex((node) => /Function/.test(node.type))
  return nodes
    .slice(start + 1)
    .filter((node) => node.type === 'IfStatement' && nodes.includes(node.consequent))
    .map((node) => node.test)
}

function terms(node, operator) {
  if (node.type === 'LogicalExpression' && node.operator === operator) {
    return [...terms(node.left, operator), ...terms(node.right, operator)]
  }
  return [node]
}

function requestRoute(tests) {
  for (const test of tests.toReversed()) {
    const parts = terms(test, '&&')
    const path = parts.map((part) => comparison(part, paths)).find((item) => item?.equals)
    if (!path) continue
    const guard =
      tests.at(-1) === test ? parts.filter((part) => !comparison(part, paths)) : [tests.at(-1)]
    return { ...path, guard }
  }
  const parts = terms(tests.at(-1), '||')
  const compared = parts.filter((part) => comparison(part, paths))
  const path = compared.length === 1 && comparison(compared[0], paths)
  // Для запрошенного URL отрицательное сравнение ложно. Ветка достигается по оставшимся условиям.
  if (path && !path.equals && parts.length > 1) {
    return { ...path, guard: parts.filter((part) => part !== compared[0]) }
  }
}

function requestMethod(nodes, tests, owner) {
  const fields = new Set(['method'])
  const methods = (nodes) =>
    nodes.map((node) => comparison(node, fields)).filter((item) => item?.owner === owner)
  const explicit = methods(tests.flatMap((test) => terms(test, '&&'))).find((item) => item.equals)
  if (explicit) return explicit
  for (const [index, node] of nodes.entries()) {
    if (node.type !== 'BlockStatement') continue
    const indexInBlock = node.body.indexOf(nodes[index + 1])
    if (indexInBlock < 0) continue
    const preceding = node.body.slice(0, indexInBlock)
    for (const statement of preceding.toReversed()) {
      if (statement.type !== 'IfStatement' || statement.alternate) continue
      const body = statement.consequent
      const exits =
        body.type === 'ReturnStatement' ||
        (body.type === 'BlockStatement' && body.body.at(-1)?.type === 'ReturnStatement')
      if (!exits) continue
      const rejected = methods(terms(statement.test, '||')).find((item) => !item.equals)
      if (rejected) return rejected
    }
  }
}

function errorReply(call) {
  if (call?.type !== 'CallExpression') return
  const [payload, argument] = call.arguments
  const statusCall = call.callee.object
  const fromStatus =
    statusCall?.type === 'CallExpression' && statusCall.callee.property?.name === 'status'
  const code = call.callee.name === 'send' ? argument : fromStatus && statusCall.arguments[0]
  const status = code?.value
  if (!Number.isInteger(status) || status < 400 || status > 599) return
  const message = payload?.properties?.find((item) =>
    ['error', 'message'].includes(item.key?.name ?? item.key?.value),
  )?.value
  return {
    status,
    message: typeof message?.value === 'string' && message.value.length <= 160 ? message.value : '',
    nodes: [code, message].filter(Boolean),
  }
}

export function serverFailures(entry, statuses) {
  const tree = syntax(entry.text)
  if (!tree) return []
  const failures = []
  ancestor(tree, {
    ReturnStatement(node, _, nodes) {
      const reply = errorReply(node.argument)
      if (!reply || (statuses && !statuses.has(reply.status))) return
      const tests = enclosingTests(nodes)
      if (!tests.length) return
      const route = requestRoute(tests)
      if (!route?.value.startsWith('/') || route.value.length > 80) return
      const method = requestMethod(nodes, tests, route.owner)
      const line = node.loc.start.line
      const guard = route.guard.map((part) => entry.text.slice(part.start, part.end)).join(' или ')
      const { nodes: replyNodes, ...response } = reply
      const spans = [...replyNodes, ...route.guard]
      const lines = new Set([line, route.line, method?.line].filter(Boolean))
      for (const { loc } of spans) {
        for (let row = loc.start.line; row <= loc.end.line; row++) lines.add(row)
      }
      if (lines.size > 24) return
      failures.push({
        path: route.value,
        method: method?.value,
        ...response,
        guard,
        location: { file: entry.file, line },
        lines: [...lines],
      })
    },
  })
  return failures
}

function errorStatusGuard(check, param, status) {
  if (check?.type !== 'IfStatement' || check.consequent.type !== 'ThrowStatement') return
  const parts = terms(check.test, '||')
  const match = parts.find(
    (part) =>
      part.type === 'BinaryExpression' &&
      part.operator === '!==' &&
      part.left.object?.name === param &&
      !part.left.computed &&
      part.left.property?.name === 'status' &&
      part.right.value === status,
  )
  return match && parts.length === 2
    ? parts.find((part) => part.type === 'Identifier')?.name
    : undefined
}

function retryAfterConflict(handler, nodes, status, transport) {
  const [check, mark] = handler.body.body
  const flag = errorStatusGuard(check, handler.param?.name, status)
  const assignment = mark?.expression
  if (
    !flag ||
    assignment?.operator !== '=' ||
    assignment.left?.name !== flag ||
    assignment.right?.value !== true
  )
    return
  const loop = nodes.findLast((node) => node.type === 'WhileStatement')
  const block = nodes[nodes.indexOf(loop) - 1]
  const initial =
    block?.type === 'BlockStatement' &&
    block.body
      .slice(0, block.body.indexOf(loop))
      .flatMap((node) => node.declarations || [])
      .find((part) => part.id.name === flag && part.init?.value === false)
  if (!initial) return
  let reload
  let reconcile
  simple(handler.body, {
    CallExpression(call) {
      if (call.callee.name === transport && call.arguments.length === 1) {
        if (typeof call.arguments[0].value === 'string') reload = call
      }
      if (call.callee.name === 'reconcile') reconcile = call
    },
  })
  if (!reload?.arguments[0].value.startsWith('/')) return
  return {
    kind: 'retry',
    reload: reload.arguments[0].value,
    reloadLine: reload.loc.start.line,
    reconcile: !!reconcile,
    lines: [
      initial.loc.start.line,
      loop.loc.start.line,
      check.loc.start.line,
      mark.loc.start.line,
      reload.loc.start.line,
      reconcile?.loc.start.line,
    ],
  }
}

export function clientHandling(fn, failure) {
  if (!fn.source?.includes(failure.path)) return
  const tree = syntax(fn.source)
  if (!tree) return
  let handling
  ancestor(tree, {
    CallExpression(call, _, nodes) {
      const name = call.callee.name
      if (!['request', 'fetch'].includes(name) || call.arguments[0]?.value !== failure.path) return
      const attempt = nodes.findLast(
        (node) => node.type === 'TryStatement' && nodes.includes(node.block),
      )
      if (!attempt?.handler) return
      handling = retryAfterConflict(attempt.handler, nodes, failure.status, name)
      if (!handling) {
        simple(attempt.handler.body, {
          CallExpression(notify) {
            if (handling || !['warn', 'alert', 'report'].includes(notify.callee.name)) return
            const argument = notify.arguments[0]
            const parameter = attempt.handler.param?.name
            if (
              !parameter ||
              argument?.object?.name !== parameter ||
              argument.property?.name !== 'message'
            )
              return
            handling = {
              kind: 'message',
              handler: notify.callee.name,
              lines: [notify.loc.start.line],
            }
          },
        })
      }
      if (handling) handling.callLine = call.loc.start.line
    },
  })
  if (!handling) return
  const absolute = (line) => fn.line + line - 1
  const lines = [...handling.lines, handling.callLine].filter(Boolean).map(absolute)
  return {
    ...handling,
    file: fn.file,
    lines,
    callLine: absolute(handling.callLine),
    reloadLine: handling.reloadLine && absolute(handling.reloadLine),
  }
}
