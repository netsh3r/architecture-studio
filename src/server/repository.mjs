import { open, opendir, readFile, lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join, extname } from 'node:path'
import { createHash } from 'node:crypto'
import ignore from 'ignore'
import { identify, readSymbols } from './languages.mjs'
import { arrange } from '../shared/graph.mjs'
import { validate } from '../shared/model.mjs'
import { discover } from './discovery.mjs'
import { analyze } from './evidence.mjs'
export const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 20)
const skip =
  /^(node_modules|__pycache__|vendor|dist|coverage|out|target|obj|venv|Pods|DerivedData|bower_components|packages-lock|generated)$/i
const omit =
  /(^|[.-])(credentials?|secrets?|passwords?|private[-_]key|id_rsa|id_ed25519|env|keystore|appsettings\.production)([.-]|$)|\.(pem|key|p12|pfx|lock|der|crt|cer|jks|zip|pdf|svg|png|jpe?g|gif|webp|heic|woff2?|ttf|db|sqlite|exe|so|dll|class|jar|map|wasm|mp[34]|mov|ico|dylib)$|(-lock\.json|\.min\.[^.]+)$|^(yarn|pnpm)-lock/i
const sensitiveName = (name) => {
  const candidate = name.replace(/-env\.d\.ts$/, '.d.ts')
  return omit.test(candidate)
}

async function listFiles(root) {
  const queue = [['', []]],
    files = []
  const skipped = []
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const [dir, parents] = queue[cursor],
      folder = join(root, dir),
      git = join(folder, '.gitignore'),
      rules = [...parents]
    try {
      const st = await lstat(git)
      if (st.isFile()) rules.push([dir, ignore().add(await readFile(git, 'utf8'))])
    } catch {}
    let entries
    try {
      entries = await opendir(folder)
    } catch (e) {
      if (!dir) throw Error('Нет доступа к папке')
      skipped.push(dir)
      continue
    }
    for await (const entry of entries) {
      const name = entry.name,
        file = join(dir, name),
        directory = entry.isDirectory()
      if (name.startsWith('.') || entry.isSymbolicLink() || /[\x00-\x1f]/.test(name)) continue
      if (
        (directory && skip.test(name)) ||
        rules.some(([base, rule]) =>
          rule.ignores(file.slice(base ? base.length + 1 : 0) + (directory ? '/' : '')),
        )
      )
        continue
      if (directory) {
        queue.push([file, rules])
        continue
      }
      if (!entry.isFile() || sensitiveName(name)) continue
      const path = join(root, file),
        s = await lstat(path).catch(() => null)
      if (!s?.isFile() || (await realpath(path).catch(() => null)) !== path) {
        skipped.push(file)
        continue
      }
      files.push({ file, stamp: [s.mtimeMs, s.size, s.ino].join(':'), size: s.size })
    }
  }
  files.sort((a, b) => a.file.localeCompare(b.file))
  return { files, skipped }
}
async function readText(path, size) {
  if (size < 1024 * 1024) return readFile(path, 'utf8')
  const handle = await open(path, 'r')
  try {
    const header = Buffer.alloc(8192)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (header.subarray(0, bytesRead).includes(0)) return null
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
}

export async function scan(root, previous) {
  const { files, skipped } = await listFiles(root)
  const version = digest(JSON.stringify([files, skipped]))
  if (previous?.version === version) return previous
  const entries = new Map(),
    errors = []
  const missing = []
  for (const { file, stamp, size } of files) {
    const old = previous?.entries.get(file)
    if (old?.stamp === stamp) {
      if (old.failed) missing.push(file)
      entries.set(file, old)
      continue
    }
    try {
      const text = await readText(join(root, file), size)
      if (text === null) continue
      if (
        text.includes('\0') ||
        text.includes('\uFFFD') ||
        /-----BEGIN [^-]*PRIVATE KEY-----/.test(text)
      )
        continue
      const language = identify(file, text)
      let symbols
      let failed = false
      try {
        symbols = await readSymbols(file, language, text)
      } catch {
        symbols = await readSymbols(file, 'Text', text)
        for (const s of symbols) s.language = language
        failed = true
        missing.push(file)
      }
      entries.set(file, { file, language, stamp, text, symbols, failed })
    } catch {
      skipped.push(file)
    }
  }
  if (skipped.length) errors.push('Не удалось прочитать · ' + skipped.join(', '))
  if (missing.length) errors.push('Не удалось разобрать · ' + missing.join(', '))
  return buildIndex(root, entries, version, errors)
}
function moduleId(path, groups) {
  const stem = path.slice(0, path.length - extname(path).length)
  const words = stem.toLowerCase().match(/[a-z0-9]+/g) || []
  const slug = words.join('_').slice(0, 34)
  const base = 'src_' + (slug || digest(path).slice(0, 6))
  const duplicate = [...groups.values()].some((group) => group.id === base)
  return duplicate ? base + '_' + digest(path).slice(0, 6) : base
}

function readArchitecture(entries, errors) {
  const entry = entries.get('architecture.json')
  if (!entry) return
  try {
    return validate(JSON.parse(entry.text))
  } catch {
    errors.push('Не удалось прочитать architecture.json. Схема построена по исходникам.')
  }
}

function linkedUnit(file, model) {
  const directory = dirname(file)
  const id = basename(file, extname(file))
    .replace(/^Unit_/, '')
    .replaceAll('_Dash_', '-')
  if (!/^[a-z][a-z0-9_-]{0,47}$/.test(id)) return
  if (directory === 'kontur-generated') return id
  if (directory === 'components' || directory === 'scenario') {
    return model?.nodes.find((node) => node.id === id)?.id
  }
}

function moduleImports({ file, language, text }) {
  if (!['JavaScript', 'TypeScript', 'TSX', 'Vue', 'HTML'].includes(language)) return null
  const pattern = /\b(?:from\s+|(?:require|import)\s*\(\s*)['"](\.[^'"\n]+)['"]/g
  const paths = new Set()
  for (const [, relative] of text.matchAll(pattern)) {
    const path = join(dirname(file), relative)
    paths.add(path)
  }
  const names = new Map()
  const namedImport = /\bimport\s*\{([^}]+)\}\s*from\s*['"](\.[^'"\n]+)['"]/g
  for (const [, bindings, relative] of text.matchAll(namedImport)) {
    const path = join(dirname(file), relative)
    for (const binding of bindings.split(',')) {
      const [name, alias = name] = binding.trim().split(/\s+as\s+/)
      if (name) names.set(alias, { name, path })
    }
  }
  return { paths, names }
}

function resolveCall(candidates, file, imports) {
  const local = candidates.filter((candidate) => candidate.file === file)
  if (local.length === 1) return local[0]
  if (!imports) return candidates.length === 1 ? candidates[0] : null

  const imported = candidates.filter((candidate) => {
    if (imports.has(candidate.file)) return true
    const stem = candidate.file.slice(0, -extname(candidate.file).length)
    return imports.has(stem) || (basename(stem) === 'index' && imports.has(dirname(stem)))
  })
  return imported.length === 1 ? imported[0] : null
}

function memberTarget(caller, receiver, candidates, imports) {
  const instance = receiver.replace(/^new\s+/, '').replace(/\(.*\)$/, '')
  const local = ['self', 'this'].includes(instance)
  const name = local ? caller.typeName : instance.split('.').at(-1)
  if (!name) return
  const matches = candidates.filter((fn) => {
    if (fn.typeName === name) return true
    return !local && fn.typeName?.toLowerCase() === name.toLowerCase()
  })
  return resolveCall(matches, caller.file, imports?.paths)
}

function collectLinks(functions, lookup, entries) {
  const dependencies = new Map()
  for (const entry of entries.values()) {
    dependencies.set(entry.file, moduleImports(entry))
  }

  const links = new Map()
  for (const caller of functions) {
    const imports = dependencies.get(caller.file)
    for (const site of caller.sites || []) {
      if (!site.memberCall) continue
      const candidates = (lookup.get(site.name) || []).filter(
        (fn) => imports || fn.language === caller.language,
      )
      const receiver = site.receiverType || site.receiver
      const method = memberTarget(caller, receiver, candidates, imports)
      if (!method || method === caller) continue
      site.target = method.id
      if (!caller.calls.includes(method.id)) caller.calls.push(method.id)
      if (method.unit === caller.unit) continue
      const source = caller.unit
      const target = method.unit
      links.set(source + ':' + target, { source, target, label: 'Вызов' })
    }
    for (const name of caller.refs) {
      const binding = imports?.names.get(name)
      const paths = binding ? new Set([binding.path]) : imports?.paths
      const candidates = lookup.get(binding?.name ?? name) ?? []
      const compatible = candidates.filter((fn) => paths || fn.language === caller.language)
      const own = compatible.filter((fn) => caller.typeName && fn.typeName === caller.typeName)
      const callee = resolveCall(own.length ? own : compatible, caller.file, paths)
      if (!callee || callee === caller) continue

      caller.calls.push(callee.id)
      caller.targets ??= new Map()
      caller.targets.set(name, callee.id)
      if (callee.unit === caller.unit) continue

      const source = caller.unit
      const target = callee.unit
      links.set(source + ':' + target, { source, target, label: 'Вызов' })
    }
  }
  return links
}

function projectContext(title, nodes) {
  const clients = nodes.filter((node) => ['client', 'mobile'].includes(node.kind))
  const user = {
    name: 'Пользователь',
    description: 'Работает с приложением через интерфейс.',
    action: 'Использует систему',
    uses: clients.map((node) => node.id),
  }
  const people = clients.length ? [user] : []
  const apps = nodes.filter((node) => node.id.startsWith('src_')).map((node) => node.name)
  const description = [title, ...apps].join(' · ').slice(0, 600)
  return { description, people, components: [] }
}

function buildIndex(root, entries, version, errors) {
  const original = readArchitecture(entries, errors)
  const lookup = new Map()
  const functions = []
  const units = new Map()

  const all = [...entries.values()]
  const metadata = /^(JSON|YAML|TOML|Markdown|Text|XML|Другие|Без расширения)/
  const code = all.filter((entry) => !metadata.test(entry.language))
  const selected = code.length ? code : all
  const { groups, owners } = discover(entries, selected, moduleId)
  const scaffold =
    original && code.some(({ file }) => file.startsWith('components/') && linkedUnit(file, original))

  for (const { file, language, symbols } of selected) {
    const linked = linkedUnit(file, scaffold ? original : null)
    const owner = linked ?? owners.get(file)
    const group = [...groups.values()].find((item) => item.id === owner) ?? {
      id: owner,
      key: file,
      langs: new Set(),
      count: 0,
    }
    group.count++
    group.langs.add(language)
    groups.set(group.key, group)
    const unit = group.id
    units.set(file, unit)
    for (const [ordinal, s] of symbols.entries()) {
      const id =
        unit +
        '.' +
        s.name.replaceAll('.', '_') +
        '_' +
        digest(file + ':' + s.line + ':' + ordinal).slice(0, 7)
      const f = {
        ...s,
        id,
        unit,
        calls: [],
        sites: s.sites?.map((site) => ({ ...site })),
      }
      functions.push(f)
      if (!s.module) {
        if (!lookup.has(s.name)) lookup.set(s.name, [])
        lookup.get(s.name).push(f)
      }
    }
  }
  const links = collectLinks(functions, lookup, entries)
  const resources = analyze(entries, functions, links, digest)
  const used = [...groups.values()].filter((group) => group.count)
  const columns = Math.max(6, Math.ceil((used.length + resources.length) / 295))
  const nodes = [...used, ...resources].map(({ id, key, langs, count, name, kind }, i) => ({
    id,
    name: name ?? (key === './' ? basename(root) : key).slice(-64),
    tech: [...langs].join(' · ').slice(0, 64),
    kind: kind ?? 'service',
    description: ((name ?? key) + ' · файлов ' + count).slice(0, 1500),
    x: (i % columns) * 310,
    y: Math.floor(i / columns) * 170,
  }))
  const edges = [...links.values()]
  const title = basename(root).slice(0, 80) || 'Проект'
  const c4 = projectContext(title, nodes.slice(0, used.length))
  let sourceModel = { title, nodes, edges, c4 }
  validate(sourceModel)
  if (nodes.length <= 22 && edges.length >= nodes.length - 1 && edges.length <= 40) {
    sourceModel = arrange(sourceModel)
  }
  const model = original && (!code.length || scaffold) ? original : sourceModel
  const files = all.map(({ file, language, symbols }) => ({
    file,
    language,
    unit: units.get(file),
    symbols: symbols.filter((s) => !s.module).length,
  }))
  return {
    root,
    entries,
    resources,
    model,
    sourceModel,
    previousImport: original,
    files,
    version,
    errors,
    functions: functions.map(({ refs, sites, targets, ...f }) => f),
  }
}
