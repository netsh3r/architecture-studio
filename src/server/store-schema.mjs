import { parse } from 'acorn'
import { simple } from 'acorn-walk'

const names = (args = '') => [...args.matchAll(/"([^"]+)"/g)].map((match) => match[1])
const lineAt = (text, offset) => text.slice(0, offset).split('\n').length

function entityTable(block, address) {
  const mapped = block[0].match(/\.ToTable\(\s*("[^"]+"[^)]*)\)/)
  if (!mapped) return
  const [name, schema] = names(mapped[1])
  const source = address(block.index + mapped.index)
  const columns = []
  const property = /\.Property<([^;]+?)>\("([^"]+)"\)([^;]*);/g
  for (const match of block[0].matchAll(property)) {
    const [, clr, member, options] = match
    const field = options.match(/\.HasColumnName\("([^"]+)"\)/)?.[1] || member
    const type = options.match(/\.HasColumnType\("([^"]+)"\)/)?.[1] || clr
    const required = /\.IsRequired\((?:true)?\)/.test(options)
    const ref = address(block.index + match.index)
    columns.push({ name: field, member, type, required, source: ref })
  }
  const primary = names(block[0].match(/\.HasKey\(([^)]*)\)/)?.[1])
  return { name, schema, source, columns, primary, entity: block[1], foreignKeys: [] }
}

export function efTables({ file, text }) {
  const tables = new Map()
  const address = (offset) => ({ file, line: lineAt(text, offset) })
  const pattern = /\b\w+\.Entity\("([^"]+)",\s*\w+\s*=>\s*\{[^]*?\}\s*\);/g
  const blocks = [...text.matchAll(pattern)]
  for (const block of blocks) {
    const table = entityTable(block, address)
    if (table) tables.set(table.entity, table)
  }
  function physical(table, members) {
    return members.map((member) => table.columns.find((c) => c.member === member)?.name)
  }
  for (const table of tables.values()) {
    table.primary = physical(table, table.primary)
  }
  // EF обычно описывает отношения после всех объявлений таблиц.
  for (const block of blocks) {
    const table = tables.get(block[1])
    if (!table) continue
    for (const relation of block[0].matchAll(/\.HasOne\("([^"]+)"[^;]*;/g)) {
      const target = tables.get(relation[1])
      const fk = relation[0].match(/\.HasForeignKey\(([^)]*)\)/)
      if (!target || !fk) continue
      const members = names(fk[1])
      if (members[0] === table.entity) members.shift()
      const principal = names(relation[0].match(/\.HasPrincipalKey\(([^)]*)\)/)?.[1])
      const keys = principal.length ? physical(target, principal) : target.primary
      const source = address(block.index + relation.index + fk.index)
      table.foreignKeys.push({
        fields: physical(table, members),
        target: target.entity,
        keys,
        source,
      })
    }
  }
  return [...tables.values()]
}

export function contextTables(index, paths, snapshots) {
  const contexts = new Set()
  const options = /\b(?:DbContextOptionsBuilder|AddDbContext|IDesignTimeDbContextFactory)<(\w+)>/g
  for (const file of paths) {
    const text = index.entries.get(file)?.text || ''
    for (const match of text.matchAll(options)) contexts.add(match[1])
    for (const match of text.matchAll(/\bclass\s+(\w+)\s*:\s*DbContext\b/g)) contexts.add(match[1])
  }
  if (contexts.size !== 1) return []
  const matches = snapshots.filter(({ text }) => {
    const context = text.match(/\bDbContext\(typeof\(([\w.]+)\)\)/)?.[1]
    return context && contexts.has(context.split('.').at(-1))
  })
  return matches.length === 1 ? efTables(matches[0]) : []
}

function recordShape({ index, files, links }, writer, argument) {
  const methods = new Map()
  for (const { file, methods: rows } of files.values())
    for (const method of rows) methods.set(method.id, { ...method, file })
  const calls = links.filter((l) => !l.support && l.type === 'CALLS')
  let remaining = 8
  const parsed = new Map()

  function declaration(id) {
    if (parsed.has(id)) return parsed.get(id)
    const method = methods.get(id)
    if (!method) return
    const text = index.entries.get(method.file)?.text || ''
    const body = text
      .split('\n')
      .slice(method.line - 1, method.end)
      .join('\n')
    try {
      const tree = parse(body, {
        ecmaVersion: 'latest',
        sourceType: 'module',
        locations: true,
      })
      const fn = tree.body[0]?.declaration || tree.body[0]
      if (fn?.type !== 'FunctionDeclaration' || fn.id?.name !== method.name) return
      parsed.set(id, { ...method, fn })
      return parsed.get(id)
    } catch {
      return
    }
  }

  function trace(method, value) {
    if (!method || !value || !remaining) return []
    remaining--
    const { file, fn, line, id } = method
    if (value.type === 'ObjectExpression') {
      return value.properties.flatMap((p) => {
        if (p.computed || !p.key?.name) return []
        const source = { file, line: line + p.loc.start.line - 1 }
        return [{ name: p.key.name, source, type: '' }]
      })
    }
    if (value.type === 'CallExpression') {
      const at = line + value.loc.start.line - 1
      const matches = calls.filter(
        (l) =>
          l.from === id && l.source.line === at && methods.get(l.to)?.name === value.callee.name,
      )
      if (matches.length !== 1) return []
      const target = declaration(matches[0].to)
      const returns = target?.fn.body.body.filter(
        (s) => s.type === 'ReturnStatement' && s.argument?.type !== 'Literal',
      )
      return returns?.length === 1 ? trace(target, returns[0].argument) : []
    }
    if (value.type !== 'Identifier') return []
    const slot = fn.params.findIndex((p) => p.name === value.name)
    if (slot < 0) return []
    const inputs = []
    for (const call of calls) {
      if (call.to !== id) continue
      const caller = declaration(call.from)
      if (!caller) continue
      simple(caller.fn.body, {
        CallExpression(node) {
          if (node.callee.name !== method.name) return
          if (caller.line + node.loc.start.line - 1 !== call.source.line) return
          if (node.arguments[slot]) inputs.push([caller, node.arguments[slot]])
        },
      })
    }
    return inputs.length === 1 ? trace(...inputs[0]) : []
  }

  return trace(declaration(writer.id), { type: 'Identifier', name: argument })
}

function recordFields({ file, text }, methods, store, graph) {
  const lines = text.split('\n')
  for (const method of methods) {
    const body = lines.slice(method.line - 1, method.end).join('\n')
    const stores = [...body.matchAll(/\.objectStore\(['"]([^'"]+)['"]\)/g)]
    if (stores.length !== 1 || stores[0][1] !== store) continue
    const argument = body.match(/\.(?:put|add)\((\w+)\b/)?.[1]
    if (!argument) continue
    // В обычном JavaScript проверяем, откуда передали объект записи.
    if (/\.[cm]?js$/i.test(file)) {
      return recordShape(graph, method, argument)
    }
    const parameters = [...body.matchAll(/\b(\w+)\s*:\s*(\w+)/g)]
    const type = parameters.find((m) => m[1] === argument)?.[2]
    const definitions = text.matchAll(/\b(?:type|interface)\s+(\w+)\s*=?\s*\{([^{}]*)\}/g)
    const definition = [...definitions].find((match) => match[1] === type)
    if (!definition) continue
    return [...definition[2].matchAll(/\b(\w+)\??\s*:\s*([^;\n,]+)/g)].map((field) => {
      const line = lineAt(text, definition.index + definition[0].indexOf('{') + 1 + field.index)
      return { name: field[1], type: field[2].trim(), source: { file, line } }
    })
  }
  return []
}

export function objectStores({ file, text }, graph) {
  const methods = graph.files.get(file)?.methods || []
  if (text.match(/\bindexedDB\.open\(/g)?.length !== 1) return []
  const declarations = text.matchAll(/\.createObjectStore\(['"]([^'"]+)['"]([^)]*)\)/g)
  return Array.from(declarations, (match) => {
    const [, name, options] = match
    const source = { file, line: lineAt(text, match.index) }
    const path = options.match(/\bkeyPath\s*:\s*(\[[^\]]+\]|['"][^'"]+['"])/)?.[1] || ''
    const primary = names(path.replaceAll("'", '"'))
    const columns = recordFields({ file, text }, methods, name, graph)
    for (const key of primary) {
      if (!columns.some((c) => c.name === key)) columns.unshift({ name: key, type: '', source })
    }
    return { name, source, columns, primary, origin: 'IndexedDB' }
  })
}
