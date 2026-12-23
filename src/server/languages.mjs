import * as catalog from 'linguist-languages'
import { basename, extname } from 'node:path'
import { parseTree } from './grammar.mjs'
function indexBy(property) {
  const index = new Map()
  for (const language of Object.values(catalog)) {
    for (const key of language[property] ?? []) {
      if (!index.has(key)) index.set(key, language.name)
    }
  }
  return index
}

const names = indexBy('filenames')
const extensions = indexBy('extensions')
const interpreters = indexBy('interpreters')
const preferred = {
  '.cs': 'C#',
  '.ts': 'TypeScript',
  '.mts': 'TypeScript',
  '.tsx': 'TSX',
  '.jsx': 'JavaScript',
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.php': 'PHP',
  '.py': 'Python',
  '.m': 'Objective-C',
  '.h': 'C',
  '.rs': 'Rust',
  '.go': 'Go',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.java': 'Java',
  '.swift': 'Swift',
  '.vue': 'Vue',
  '.sql': 'SQL',
  '.rb': 'Ruby',
  '.sh': 'Shell',
  '.html': 'HTML',
  '.css': 'CSS',
  '.xml': 'XML',
  '.pl': 'Perl',
  '.r': 'R',
  '.fs': 'F#',
  '.lua': 'Lua',
  '.yml': 'YAML',
  '.yaml': 'YAML',
  '.md': 'Markdown',
  '.json': 'JSON',
}
export function identify(file, text = '') {
  if (/(^|\/)requirements(?:[-.][\w-]+)?\.txt$/i.test(file)) return 'Pip Requirements'
  const name = basename(file),
    ext = extname(name).toLowerCase()
  const tool = text
    .match(/^#![^\n]*?\/(?:env\s+(?:-S\s+)?)?([\w+.-]+)(?:\s|$)/)?.[1]
    ?.replace(/[0-9.]+$/, '')
  return (
    names.get(name) ||
    preferred[ext] ||
    extensions.get(ext) ||
    (tool && interpreters.get(tool)) ||
    (ext ? 'Другие · ' + ext : 'Без расширения')
  )
}
const grammars = { 'C#': 'c_sharp', 'C++': 'cpp', 'Objective-C': 'objc', Shell: 'bash' }
const supported = new Set([
  'javascript',
  'typescript',
  'tsx',
  'python',
  'go',
  'java',
  'kotlin',
  'c_sharp',
  'rust',
  'dart',
  'swift',
  'ruby',
  'php',
  'c',
  'cpp',
  'objc',
  'bash',
  'lua',
  'scala',
  'zig',
])
const declaration =
  /^(function_(declaration|definition|item|signature_item)|method(_declaration|_definition)?|singleton_method|local_function_statement|constructor_declaration|generator_function_declaration|lambda_function_declaration)$/
const call =
  /^(call|command|call_expression|function_call|method_invocation|invocation_expression|member_call_expression|function_call_expression|method_call_expression)$/

function dartMethod(body) {
  const header = body.type === 'declaration' ? body : body.previousNamedSibling
  const wrapped = header?.type === 'declaration' || header?.type === 'method_signature'
  const signature = wrapped ? header.firstNamedChild : header
  if (!signature?.type.endsWith('_signature')) return null
  const names = signature.namedChildren.filter((child) => child.type === 'identifier')
  let name = signature.childForFieldName('name')
  if (signature.type.includes('constructor')) name = names.at(-1)
  if (!name) return null
  const params = signature.descendantsOfType('formal_parameter_list')[0]
  return {
    name: name.text,
    line: header.startPosition.row + 1,
    end: body.endPosition.row + 1,
    params: params?.text.slice(1, -1) || '',
    refs: new Set(),
  }
}

function declarationAt(node, type) {
  if (node.type === 'function_body' || node.type === 'declaration') return dartMethod(node)
  const field = (name) => node.childForFieldName(name)
  const value = field('value')
  const objectField = node.type === 'pair' && type?.kind === 'Объект'
  const property = objectField && node.parent.parent?.type === 'variable_declarator'
  const variable = ['variable_declarator', 'field_definition', 'public_field_definition'].includes(
    node.type,
  )
  const isBinding =
    (property || variable) &&
    ['arrow_function', 'function', 'function_expression'].includes(value?.type)
  const signature = node.type === 'method_signature' && field('parameters')
  if (!isBinding && !signature && !declaration.test(node.type)) return null

  const declarator = field('declarator')
  const name =
    field('name') ??
    field('property') ??
    (property ? field('key') : null) ??
    declarator?.childForFieldName('declarator') ??
    node.namedChildren.find((child) => /^(simple_identifier|identifier|name)$/.test(child.type))
  if (!name?.text) return null

  const params =
    field('parameters') ??
    value?.childForFieldName('parameters') ??
    declarator?.childForFieldName('parameters') ??
    node.namedChildren.find((child) => child.type.endsWith('parameters'))
  const parameters = params?.namedChildren.filter((child) => child.type === 'parameter') || []
  let arity
  if (node.type === 'method_declaration' && !/\bparams\b/.test(params?.text)) {
    const required = parameters.filter((param) => !param.text.includes('='))
    arity = [required.length, parameters.length]
  }
  return {
    name: name.text,
    arity,
    line: node.startPosition.row + 1,
    end: node.endPosition.row + 1,
    range: [node.startIndex, node.endIndex],
    params: params?.text.slice(1, -1) ?? '',
    refs: new Set(),
  }
}

function exportedObject(node) {
  if (node.type !== 'variable_declarator' || node.parent.parent?.type !== 'export_statement') return
  const value = node.childForFieldName('value')
  if (value?.type !== 'object') return
  return value.namedChildren.some((property) => {
    if (property.type === 'method_definition') return true
    const expression = property.childForFieldName('value')
    return ['arrow_function', 'function_expression'].includes(expression?.type)
  })
}

function declaredType(node, outer) {
  const type =
    /^(class|class_definition|class_declaration|class_specifier|struct_item|struct_declaration|struct_specifier|impl_item|interface_declaration|record_declaration|trait_item|enum_item|enum_declaration|extension_declaration|mixin_declaration)$/
  if (!type.test(node.type) && !exportedObject(node)) return
  const key = node.type === 'impl_item' ? 'type' : 'name'
  const extension = node.childForFieldName('class')
  let name = node.childForFieldName(key)?.text || node.childForFieldName('id')?.text
  name ||= node.namedChildren.find((child) =>
    /^(type_identifier|identifier)$/.test(child.type),
  )?.text
  if (extension && !node.childForFieldName('name')) name = 'on ' + extension.text
  if (!name) return
  const qualified = outer ? outer.name + '.' + name : name
  let kind = 'Класс'
  if (node.type === 'variable_declarator') kind = 'Объект'
  if (/struct|impl_item/.test(node.type)) kind = 'Структура'
  if (/interface|trait/.test(node.type)) kind = 'Интерфейс'
  if (node.type === 'record_declaration') kind = 'Запись'
  if (node.type.startsWith('enum_')) kind = 'Перечисление'
  if (node.type === 'mixin_declaration') kind = 'Примесь'
  if (node.type === 'extension_declaration') kind = 'Расширение'
  const line = node.startPosition.row + 1
  const end = node.endPosition.row + 1
  const parents = node.namedChildren.filter((child) =>
    ['base_list', 'class_heritage'].includes(child.type),
  )
  const bases = parents.flatMap((child) => child.namedChildren.map((base) => base.text))
  return { name: qualified, kind, line, end, bases, uses: new Set() }
}

function dartCall(node, owner) {
  if (node.firstNamedChild?.type !== 'argument_part') return
  const previous = node.previousNamedSibling
  if (!previous) return
  const memberCall = previous.type === 'selector'
  const name = previous.text.match(/[\p{L}_$][\p{L}\p{N}_$]*$/u)?.[0]
  if (!name || (!memberCall && previous.type !== 'identifier')) return
  const receiver = memberCall ? previous.previousNamedSibling?.text || '' : ''
  const line = node.startPosition.row + 1
  owner.sites ??= []
  owner.sites.push({ name, receiver, memberCall, line })
  if (!memberCall) owner.refs.add(name)
}

function rememberBinding(node, scope, bindings) {
  if (
    !/^(parameter|required_parameter|lexical_declaration|variable_declaration|declaration|initialized_variable_definition|formal_parameter)$/.test(
      node.type,
    )
  ) {
    return
  }
  const text = node.text.trim()
  const typed = text.match(/^(?:final\s+|late\s+|const\s+)*(_?[A-Z]\w*)(?:<[^>]+>)?\??\s+(\w+)\b/)
  const created = text.match(/^(?:final|var|const|let)\s+(\w+)\s*=\s*(?:new\s+)?(_?[A-Z]\w*)\s*\(/)
  const annotated = text.match(/^(?:(?:const|let|var)\s+)?(\w+)\s*:\s*([A-Z]\w*)\b/)
  const key = typed?.[2] ?? created?.[1] ?? annotated?.[1]
  const type = typed?.[1] ?? created?.[2] ?? annotated?.[2]
  if (!key || !type) return
  if (!bindings.has(scope)) bindings.set(scope, new Map())
  bindings.get(scope).set(key, type)
}

function rustFormatCalls(tree, owner) {
  const tokens = tree.children
  for (const [i, token] of tokens.entries()) {
    if (
      token.type !== 'identifier' ||
      tokens[i - 1]?.type !== '::' ||
      tokens[i + 1]?.type !== 'token_tree' ||
      !tokens[i + 1].text.startsWith('(')
    )
      continue
    let start = i
    while (
      tokens[start - 1]?.type === '::' &&
      /^(identifier|self|super|crate)$/.test(tokens[start - 2]?.type)
    )
      start -= 2
    if (start === i) continue
    const receiver = tokens
      .slice(start, i - 1)
      .map((t) => t.text)
      .join('')
    owner.sites ??= []
    owner.sites.push({
      name: token.text,
      receiver,
      line: token.startPosition.row + 1,
      memberCall: true,
      modulePath: true,
    })
  }
}

function rustBindings(root) {
  const modules = new Map()
  const literals = new Map()
  function remember(node, prefix = '') {
    if (!node) return
    if (node.type === 'scoped_use_list') {
      const dir = prefix + node.childForFieldName('path')?.text + '::'
      for (const item of node.childForFieldName('list')?.namedChildren || []) remember(item, dir)
      return
    }
    if (!['identifier', 'scoped_identifier', 'use_as_clause'].includes(node.type)) return
    const path =
      prefix + (node.type === 'use_as_clause' ? node.childForFieldName('path')?.text : node.text)
    if (!/^(crate|self|super)::/.test(path)) return
    const key = node.childForFieldName('alias')?.text || path.split('::').at(-1)
    modules.set(key, modules.has(key) ? null : path)
  }
  for (const node of root.namedChildren) {
    if (node.type === 'use_declaration') remember(node.childForFieldName('argument'))
    if (node.type !== 'const_item') continue
    const value = node.childForFieldName('value')
    const key = node.childForFieldName('name')?.text
    if (key && /^(raw_)?string_literal$/.test(value?.type))
      literals.set(key, literals.has(key) ? null : value)
  }
  return { modules, literals }
}

function collectSymbols(root, top, symbols, imports, grammar) {
  const testRanges = []
  const rust = grammar === 'rust' && rustBindings(root)
  const routeComponents = new Set()
  const bindings = new WeakMap()
  const classes = new WeakMap()
  const types = []
  const stack = [[root, top, null]]
  while (stack.length) {
    const [node, parent, outer] = stack.pop()
    if (grammar === 'rust' && ['mod_item', 'function_item'].includes(node.type)) {
      let attribute = node.previousNamedSibling
      while (attribute?.type === 'attribute_item') {
        if (/^#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)?test)\s*\]$/.test(attribute.text)) {
          testRanges.push([node.startPosition.row + 1, node.endPosition.row + 1])
          break
        }
        attribute = attribute.previousNamedSibling
      }
    }
    if (grammar === 'python' && ['import_from_statement', 'import_statement'].includes(node.type)) {
      imports.push({ python: node.text, line: node.startPosition.row + 1 })
    }
    const constructor = node.type === 'new_expression' && node.childForFieldName('constructor')
    if (constructor?.text === 'Worker') {
      const first = node.childForFieldName('arguments')?.firstNamedChild
      const path = first?.text.match(/^(?:(?:new URL|\w+Path)\(\s*)?['"]([^'"]+)['"]/)?.[1]
      if (path) {
        imports.push({ path, line: node.startPosition.row + 1, worker: true })
      }
    }
    if (node.type === 'pair' && node.childForFieldName('key')?.text === 'component') {
      const value = node.childForFieldName('value')?.text
      const lazy = value?.match(/^\(\s*\)\s*=>\s*import\(\s*['"]([^'"]+)['"]/)
      if (value) routeComponents.add(lazy?.[1] || value)
    }
    const loader = node.type === 'call_expression' && node.childForFieldName('function')?.text
    const dynamic = loader === 'import' || loader === 'require'
    const argument = dynamic && node.childForFieldName('arguments')?.firstNamedChild
    const source = argument || node.childForFieldName('source')
    if (source?.type === 'string') {
      const path = source.text.slice(1, -1)
      imports.push({ path, line: source.startPosition.row + 1, clause: node.firstNamedChild?.text })
    }
    const declared = declaredType(node, outer)
    if (declared) types.push(declared)
    const type = declared || outer
    const identifier = /^(type_identifier|identifier|constant|simple_identifier)$/.test(node.type)
    if (type && identifier) {
      const name = node.text
      if (/^_*\p{Lu}/u.test(name)) type.uses.add(name)
    }
    const definition = declarationAt(node, type)
    if (definition) {
      if (testRanges.some(([start, end]) => start <= definition.line && end >= definition.line))
        definition.testOnly = true
      if (type) definition.typeName = type.name
      if (type) classes.set(definition, type)
      symbols.push(definition)
    }
    const owner = definition ?? parent
    const scope = owner === top && type ? type : owner
    rememberBinding(node, scope, bindings)

    const element = node.type === 'jsx_opening_element' || node.type === 'jsx_self_closing_element'
    if (element) {
      const name = node.childForFieldName('name')?.text
      if (name && /^[A-Z]/.test(name)) {
        owner.refs.add(name)
        owner.sites ??= []
        owner.sites.push({ name, line: node.startPosition.row + 1 })
      }
    }

    if (node.type === 'selector') dartCall(node, owner)
    if (
      grammar === 'rust' &&
      node.type === 'token_tree' &&
      /^(format|format_args|println|eprintln)$/.test(node.parent?.childForFieldName('macro')?.text)
    )
      rustFormatCalls(node, owner)
    if (call.test(node.type)) {
      let target =
        node.childForFieldName('name') ?? node.childForFieldName('function') ?? node.firstNamedChild
      const generic = grammar === 'rust' && target?.type === 'generic_function'
      if (generic) target = target.childForFieldName('function') || target.firstNamedChild
      const called = target?.childForFieldName('name') ?? target
      const reference = called?.text
        .replace(/<[^<>]+>$/, '')
        .match(/[\p{L}_$][\p{L}\p{N}_$]*$/u)?.[0]
      const object =
        target?.childForFieldName('object') ??
        target?.childForFieldName('expression') ??
        target?.childForFieldName('value') ??
        target?.childForFieldName('path') ??
        node.childForFieldName('object')
      const memberCall = !!object
      if (reference) {
        owner.sites ??= []
        const line = node.startPosition.row + 1
        const args = node.childForFieldName('arguments')?.text.slice(0, 200)
        const receiver = object?.text
        const site = { name: reference, line, args, memberCall, receiver }
        if (rust && target?.type === 'scoped_identifier') {
          site.modulePath = true
          const module = rust.modules.get(receiver)
          if (module) site.receiver = module
          const arg = node.childForFieldName('arguments')?.firstNamedChild
          if (/^query(?:_as|_scalar)?$/.test(reference)) {
            const literal = arg?.type === 'identifier' ? rust.literals.get(arg.text) : arg
            if (/^(raw_)?string_literal$/.test(literal?.type)) {
              site.sqlRange = [literal.startIndex, literal.endIndex]
              if (literal !== arg) site.sqlLine = literal.startPosition.row + 1
            }
          }
        }
        if (node.type === 'invocation_expression') {
          site.arity = node.childForFieldName('arguments')?.namedChildCount
          if (/^Add(Scoped|Singleton|Transient|HttpClient)$/.test(reference)) {
            const pair = called.text.match(/<([\w.]+)(?:,\s*([\w.]+))?>/)
            const factory = args?.match(/=>\s*\w+\.GetRequiredService<([\w.]+)>\(\)/)
            const concrete = pair?.[2] || factory?.[1]
            if (pair && concrete) site.registration = [pair[1], concrete]
          }
        }
        owner.sites.push(site)
        if (!memberCall) owner.refs.add(reference)
      }
    }
    for (let index = node.namedChildCount - 1; index >= 0; index--) {
      stack.push([node.namedChild(index), owner, type])
    }
  }
  for (const owner of [top, ...symbols]) {
    const type = classes.get(owner)
    for (const site of owner.sites || []) {
      if (!site.memberCall) continue
      const field = site.receiver.replace(/^(this|self)\./, '')
      const moduleType = bindings.get(top)?.get(field)
      site.receiverType =
        bindings.get(owner)?.get(field) ?? bindings.get(type)?.get(field) ?? moduleType
    }
  }
  if (routeComponents.size && imports.some((item) => item.path === 'vue-router')) {
    for (const item of imports)
      if (routeComponents.has(item.path) || routeComponents.has(item.clause)) item.page = true
  }
  return types
}

function rubyMethods(lines, symbols) {
  const definition = /^(\s*)def\s+(?:self\.)?([\w!?=]+)\s*(?:\(([^)]*)\))?/
  for (const [index, line] of lines.entries()) {
    const match = definition.exec(line)
    if (!match) continue
    const [, indent, name, params = ''] = match
    let end = index + 1
    if (!/^\s*=|;\s*end\b/.test(line.slice(match[0].length))) {
      while (end < lines.length) {
        const next = lines[end++]
        if (next.startsWith(indent) && /^end\b/.test(next.slice(indent.length))) break
      }
    }
    symbols.push({ name, params, line: index + 1, end, refs: new Set() })
  }
}

function symbolSource(symbol, text, lines) {
  if (symbol.module) return text
  if (symbol.range && symbol.line === symbol.end) return text.slice(...symbol.range)
  return lines.slice(symbol.line - 1, symbol.end).join('\n')
}

function embeddedScript(text) {
  const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
  const parts = []
  let end = 0
  for (const match of text.matchAll(scripts)) {
    if (/\bsrc\s*=|\btype\s*=\s*["'][^"']*json/i.test(match[1])) continue
    const start = match.index + match[0].indexOf('>') + 1
    parts.push(text.slice(end, start).replace(/[^\n]/g, ' '))
    parts.push(match[2])
    end = start + match[2].length
  }
  return parts.join('')
}

export async function readSymbols(file, language, text, imports = []) {
  const markup = language === 'Vue' || language === 'HTML'
  const code = markup ? embeddedScript(text) : text
  let grammar = grammars[language] ?? language.toLowerCase()
  if (markup && code)
    grammar = /<script\b[^>]*lang=["']ts["']/i.test(text) ? 'typescript' : 'javascript'
  const lines = text.split('\n')
  const symbols = []
  let types = []
  const top = { refs: new Set() }
  const zshScript = language === 'Shell' && /^#!.*\bzsh\b/.test(text)
  if (supported.has(grammar) && !zshScript) {
    let tree
    try {
      tree = await parseTree(grammar, code)
      types = collectSymbols(tree.rootNode, top, symbols, imports, grammar)
    } catch (error) {
      if (language !== 'Ruby') throw error
      symbols.length = 0
      rubyMethods(lines, symbols)
    } finally {
      tree?.delete()
    }
  }
  if (!symbols.length || top.sites?.length)
    symbols.push({
      ...top,
      name: basename(file),
      line: 1,
      end: lines.length,
      params: '',
      module: true,
    })
  // Типы без методов тоже видны на схеме, их описание достаточно передать один раз на файл.
  if (types.length) symbols[0].types = types.map((type) => ({ ...type, uses: [...type.uses] }))
  return symbols.map((s) => ({
    ...s,
    language,
    file,
    source: symbolSource(s, text, lines),
  }))
}
