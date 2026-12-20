import { parse } from 'acorn'
import { simple } from 'acorn-walk'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('./scenario/', import.meta.url))
let index = [],
  version = '',
  focus = null,
  errors = []
export function readUnit(unit, text) {
  const tree = parse(text, { ecmaVersion: 'latest', sourceType: 'module', locations: true })
  const imports = new Map(),
    functions = []
  for (const entry of tree.body) {
    if (entry.type === 'ImportDeclaration' && /^\.\/[\w-]+\.mjs$/.test(entry.source.value))
      for (const s of entry.specifiers)
        if (s.imported)
          imports.set(s.local.name, entry.source.value.slice(2, -4) + '.' + s.imported.name)
    const decl = entry.declaration || entry
    for (const d of decl.declarations || [decl]) {
      const f = d.init || d
      if (
        !d.id?.name ||
        !['FunctionDeclaration', 'ArrowFunctionExpression', 'FunctionExpression'].includes(f.type)
      )
        continue
      const refs = new Set()
      simple(f.body, {
        CallExpression(c) {
          if (c.callee.type === 'Identifier') refs.add(c.callee.name)
        },
      })
      functions.push({
        unit,
        id: unit + '.' + d.id.name,
        name: d.id.name,
        params: f.params.map((p) => text.slice(p.start, p.end)).join(', '),
        line: d.loc.start.line,
        end: d.loc.end.line,
        source: text.slice(d.start, d.end),
        refs: [...refs],
      })
    }
  }
  return functions.map(({ refs, ...fn }) => ({
    ...fn,
    calls: refs.map((k) => imports.get(k) || unit + '.' + k),
  }))
}
export function codeIndex(previous) {
  const files = readdirSync(root, { withFileTypes: true }).filter(
    (f) => f.isFile() && /^[a-z][a-z0-9_-]{0,47}\.mjs$/.test(f.name),
  )
  const next = files
    .map((f) => {
      const s = statSync(root + f.name)
      return f.name + '-' + s.mtimeMs + '-' + s.size
    })
    .join('_')
  if (version !== next) {
    const all = []
    errors = []
    for (const { name } of files) {
      try {
        all.push(...readUnit(name.slice(0, -4), readFileSync(root + name, 'utf8')))
      } catch (e) {
        errors.push(name + ' · ' + e.message)
        all.push(...index.filter((f) => f.unit === name.slice(0, -4)))
      }
    }
    const ids = new Set(all.map((f) => f.id))
    index = all.map((f) => ({ ...f, calls: f.calls.filter((id) => ids.has(id) && id !== f.id) }))
    version = next
  }
  return { version, focus, errors, functions: previous === version ? undefined : index }
}
export function markLine({ file, line, replay }) {
  if (
    typeof file !== 'string' ||
    !/^(scenario\/[a-z][a-z0-9_-]*\.mjs|architecture\.json)$/.test(file) ||
    !Number.isSafeInteger(line) ||
    line < 1
  )
    throw Error('Неизвестный модуль')
  focus = { file, line, replay: !!replay, at: Date.now() }
}
export async function openCode(id, line) {
  const fn = codeIndex().functions.find((f) => f.id === id)
  if (!fn && id !== '$tests') throw Error('Функция не найдена в сценарии')
  const exact = fn && Number.isInteger(line) && line >= fn.line && line <= fn.end
  const address =
    id === '$tests'
      ? fileURLToPath(new URL('./order-cases.json', import.meta.url))
      : root + fn.unit + '.mjs:' + (exact ? line : fn.line)
  const bin =
    process.platform === 'darwin'
      ? '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
      : 'code'
  return new Promise((ok, no) =>
    execFile(bin, ['--goto', address], (err) =>
      err ? no(Error('Не удалось открыть VS Code')) : ok({ ok: true }),
    ),
  )
}
