import { Language, Parser } from 'kontur-parser'
import { existsSync } from 'node:fs'

const grammar = { dotnet: 'c_sharp', flutter: 'dart', cargo: 'rust' }
const identifier = /^[a-zA-Z]\w*$/
await Parser.init()

function probe(engine, file, line, name, names, entry = false) {
  const at = [file, line, name].map((value) => JSON.stringify(value)).join(', ')
  if (engine === 'dotnet') {
    const values = names.map((key) => ', ("' + key + '", ' + key + ')')
    return ' global::KonturTrace.Step(' + at + values.join('') + '); '
  }
  if (engine === 'flutter') {
    const values = names.map((key) => '"' + key + '": ' + key)
    return ' konturTrace.step(' + at + ', {' + values.join(', ') + '}); '
  }
  const values = names.map((key) => ', ' + key)
  return ' crate::kontur_step!(' + at + ', ' + entry + values.join('') + '); '
}

function observeBlock(block, edits, file, engine, sensitive) {
  const fn = scope(block, engine)
  if (!fn) return
  const signature = fn.childForFieldName?.('name') ?? fn.firstNamedChild?.childForFieldName('name')
  const name = fn.label ?? signature?.text ?? fn.text.split('(')[0].trim().slice(-60)
  const inputs = bindings(fn, engine, sensitive)
  const first = block.namedChildren.find((node) => !/comment|attribute/.test(node.type))
  if (!first) return
  const start = first.startPosition.row + 1
  const entry = probe(engine, file, start, name, inputs, true)
  edits.push([block.startIndex + 1, entry])
  const visible = new Set(inputs)
  for (const statement of block.namedChildren) {
    const line = statement.startPosition.row + 1
    if (!statement.text.endsWith(';')) continue
    if (/attribute|preproc/.test(statement.previousNamedSibling?.type)) continue
    const values = bindings(statement, engine, sensitive)
    const action = /^(await tester\.|expect\(|Assert\.|assert[_!])/.test(statement.text)
    const assigned = statement.text.match(/^(\w+)\s*(?:[+*/-]?=|\+\+|--)/)?.[1]
    if (assigned && visible.has(assigned)) values.push(assigned)
    if (!values.length && !action) continue
    for (const key of values) visible.add(key)
    const snapshot = engine === 'cargo' ? values : [...visible].slice(-12)
    edits.push([statement.endIndex, probe(engine, file, line, name, snapshot)])
  }
}

export async function createObserver(engine, sensitive) {
  const parser = new Parser()
  const wasm = 'tree-sitter-' + grammar[engine] + '.wasm'
  const installed = import.meta.dirname + '/' + wasm
  const local = import.meta.dirname + '/../node_modules/tree-sitter-wasms/out/' + wasm
  parser.setLanguage(await Language.load(existsSync(installed) ? installed : local))
  return (file, source, dartImport) => {
    if (engine === 'flutter' && /^\s*(?:part of|library)\b/m.test(source)) return source
    const tree = parser.parse(source)
    const edits = []
    for (const block of tree.rootNode.descendantsOfType('block')) {
      observeBlock(block, edits, file, engine, sensitive)
    }
    tree.delete()
    if (!edits.length) return source
    for (const [at, text] of edits.sort(([a], [b]) => b - a)) {
      source = source.slice(0, at) + text + source.slice(at)
    }
    if (engine === 'flutter') source = "import '" + dartImport + "' as konturTrace; " + source
    return source
  }
}

function scope(block, engine) {
  const owner = block.parent
  const member = /^\{\s*(?:public|protected|private|internal)\s/
  if (engine === 'dotnet' && (owner.hasError || member.test(block.text))) return
  if (['method_declaration', 'function_item'].includes(owner.type)) {
    if (owner.text.slice(0, 100).includes('const fn')) return
    return owner
  }
  if (owner.type === 'function_body') return owner.previousNamedSibling
  if (engine !== 'flutter' || owner.type !== 'function_expression_body') return
  const call = owner.parent.parent.parent.parent.parent.parent
  if (!/^(testWidgets|test)\s*\(/.test(call?.text ?? '')) return
  return { label: 'test @ ' + (block.startPosition.row + 1) }
}

function bindings(node, engine, sensitive) {
  let parameters = node.childForFieldName?.('parameters')
  if (engine === 'flutter' && node.type?.endsWith('signature')) {
    const lists = node.descendantsOfType('formal_parameter_list')
    if (lists.length === 1) parameters = lists[0]
  }
  const names = []
  for (const param of parameters?.namedChildren ?? []) {
    if (!/^(?:int|decimal|long|double|float|bool|u\d+|i\d+|usize)\s|\w+\s*:/.test(param.text)) continue
    names.push(param.childForFieldName('name')?.text ?? param.childForFieldName('pattern')?.text)
  }
  const local = node.text?.match(
    /^(?:final|var|let(?: mut)?|decimal|int|double|bool)\s+(\w+)\s*=\s*(.+)/,
  )
  if (local && !/Span|stackalloc|\.AsSpan|ref\s/.test(local[2])) {
    const numeric = /^(?:[\w.]+\s*[+*/-]|Math\.|Round\w*\(|\d|true|false)/.test(local[2])
    if (engine === 'dotnet' && !numeric) return []
    names.push(local[1])
  }
  return [...new Set(names)]
    .filter((name) => name && identifier.test(name) && !sensitive.test(name))
    .slice(0, 8)
}
