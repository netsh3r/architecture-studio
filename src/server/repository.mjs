import { open, opendir, readFile, lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join, extname } from 'node:path'
import { createHash } from 'node:crypto'
import ignore from 'ignore'
import { identify, readSymbols } from './languages.mjs'
import { arrange } from '../shared/graph.mjs'
import { validate } from '../shared/model.mjs'
import { discover, localImports } from './discovery.mjs'
import { analyze } from './evidence.mjs'
import { buildFacts, projectEdges } from './facts.mjs'
import { assignComponents } from './components.mjs'
import { traceLevels } from './levels.mjs'
import { sqlCalls } from './tables.mjs'
export const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 20)
const skip =
  /^(node_modules|__pycache__|vendor|dist|coverage|out|target|obj|venv|Pods|DerivedData|bower_components|packages-lock|generated)$/i
const omit =
  /(^|[.-])(credentials?|secrets?|passwords?|private[-_]key|id_rsa|id_ed25519|env|keystore|appsettings\.production)([.-]|$)|\.(pem|key|p12|pfx|lock|der|crt|cer|jks|zip|pdf|svg|png|jpe?g|gif|webp|heic|woff2?|ttf|db|sqlite|exe|so|dll|class|jar|map|wasm|mp[34]|mov|ico|dylib)$|(-lock\.json|\.min\.[^.]+)$|^(yarn|pnpm)-lock/i
const sensitiveName = (name) => {
  const candidate = name.replace(/-env\.d\.ts$/, '.d.ts')
  return omit.test(candidate)
}

function ignoredArea(path) {
  const build = /(^|\/)((android|ios)\/(app\/)?build|build\/(reports|outputs|intermediates))$/i
  if (build.test(path)) return 'build'
  if (/(^|\/)(design-lab|design-audit|art-requests|storybook-static)$/i.test(path)) return 'design'
  if (/^(artifacts|archives?|experiments?|prototypes?|mockups?)$/i.test(path)) return 'archive'
  if (/(^|\/)(docs|public)\/(examples?|prototypes?|mockups?|archive|experiments?)$/i.test(path)) {
    return 'example'
  }
}

async function listFiles(root, progress) {
  const queue = [['', []]],
    files = []
  const skipped = []
  const excluded = []
  const filters = { hidden: 0, dependencies: 0, ignored: 0, protected: 0 }
  let sent = Date.now()
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const [dir, parents] = queue[cursor],
      folder = join(root, dir),
      git = join(folder, '.gitignore'),
      rules = [...parents]
    if (progress && Date.now() - sent >= 100) {
      progress('Проверяю папки · ' + (cursor + 1), dir)
      sent = Date.now()
    }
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
      if (name.startsWith('.') || entry.isSymbolicLink() || /[\x00-\x1f]/.test(name)) {
        filters.hidden++
        continue
      }
      const reason = directory && ignoredArea(file)
      if (reason) {
        excluded.push({ path: file, reason })
        continue
      }
      const dependency = directory && skip.test(name)
      const ignored = rules.some(([base, rule]) =>
        rule.ignores(file.slice(base ? base.length + 1 : 0) + (directory ? '/' : '')),
      )
      if (dependency || ignored) {
        if (dependency) filters.dependencies++
        else filters.ignored++
        continue
      }
      if (directory) {
        queue.push([file, rules])
        continue
      }
      if (!entry.isFile() || sensitiveName(name)) {
        filters.protected++
        continue
      }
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
  excluded.sort((a, b) => a.path.localeCompare(b.path))
  return { files, skipped, excluded, filters }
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

function scanReporter(progress, { files, filters, excluded, skipped }) {
  if (!progress) return
  if (progress.summaryOnly) {
    const total = files.length
    let done = 0
    let sent = Date.now()
    const report = () => progress('Индексирую файлы и методы', '', { stage: 'files', done, total })
    report()
    return () => {
      done++
      if (done < total && Date.now() - sent < 300) return
      sent = Date.now()
      report()
    }
  }
  const paths = files.map(({ file }) => file)
  const candidates = new Set(paths)
  progress('Очередь проверки', 'Файлов · ' + paths.length, {
    inventory: { paths, filters, excluded, inaccessible: [...skipped] },
  })
  let batch = []
  let sent = 0
  return (file, entry, status, reason) => {
    const definitions = entry?.symbols.filter((symbol) => !symbol.module) || []
    const imports = entry ? localImports(entry, candidates) : []
    batch.push({
      file,
      status: entry?.failed ? 'partial' : status,
      reason,
      language: entry?.language,
      count: definitions.length,
      name: definitions[0]?.name,
      line: definitions[0]?.line,
      imports: imports.map(({ target, line }) => ({ target, line })),
    })
    const last = file === paths.at(-1)
    if (!last && batch.length < 12 && Date.now() - sent < 90) return
    progress('Проверяю файлы', file, { batch })
    batch = []
    sent = Date.now()
  }
}

export async function scan(root, previous, progress) {
  progress?.('Проверяю папки', basename(root), { project: basename(root) })
  const inventory = await listFiles(root, progress)
  const { files, skipped, excluded } = inventory
  const version = digest(JSON.stringify([files, skipped, excluded]))
  if (previous?.version === version) {
    progress?.('Изменений нет', 'Использую проверенный индекс')
    return previous
  }
  const entries = new Map(),
    errors = []
  const missing = []
  const report = scanReporter(progress, inventory)
  for (const { file, stamp, size } of files) {
    const old = previous?.entries.get(file)
    if (old?.stamp === stamp) {
      if (old.failed) missing.push(file)
      entries.set(file, old)
      report?.(file, old, 'cached')
      continue
    }
    let status = 'filtered'
    let reason
    try {
      const text = await readText(join(root, file), size)
      if (text === null || text.includes('\0')) {
        reason = 'Двоичный файл'
        continue
      }
      if (text.includes('\uFFFD')) {
        reason = 'Не удалось прочитать в UTF-8'
        continue
      }
      if (/-----BEGIN [^-]*PRIVATE KEY-----/.test(text)) {
        reason = 'Защищённое содержимое'
        continue
      }
      const language = identify(file, text)
      const imports = []
      let symbols
      let failed = false
      try {
        symbols = await readSymbols(file, language, text, imports)
      } catch {
        symbols = await readSymbols(file, 'Text', text)
        for (const s of symbols) s.language = language
        failed = true
        missing.push(file)
      }
      entries.set(file, { file, language, stamp, text, symbols, imports, failed })
      status = 'read'
    } catch {
      status = 'error'
      skipped.push(file)
    } finally {
      report?.(file, entries.get(file), status, reason)
    }
  }
  if (skipped.length) errors.push('Не удалось прочитать · ' + skipped.join(', '))
  if (missing.length) errors.push('Не удалось разобрать · ' + missing.join(', '))
  progress?.('Сопоставляю импорты и вызовы', 'Файлов в индексе · ' + entries.size, {
    stage: 'links',
  })
  const index = buildIndex(root, entries, version, errors)
  progress?.('Проверяю границы процессов', 'Связей · ' + index.model.edges.length, {
    stage: 'links',
  })
  index.facts.excluded = excluded
  return index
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

function moduleImports(language, imports) {
  if (language === 'Python') {
    const names = new Map()
    for (const { target, binding, name } of imports) {
      if (target && binding) names.set(binding, { path: target, name })
    }
    return { paths: new Set(), names, python: true }
  }
  if (!['JavaScript', 'TypeScript', 'TSX', 'Vue', 'HTML'].includes(language)) return null
  const paths = new Set()
  const names = new Map()
  for (const { target, clause } of imports) {
    if (!target) continue
    paths.add(target)
    const bindings = clause?.match(/\{([^}]+)\}/)?.[1] || ''
    for (const binding of bindings.split(',')) {
      const [name, alias = name] = binding.trim().split(/\s+as\s+/)
      if (name) names.set(alias, { name, path: target })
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

function dispatchIndex(functions) {
  const registrations = new Map()
  const parents = new Map()
  const key = (fn, name) => [fn.unit, fn.language, name].join(':')
  for (const fn of functions) {
    for (const type of fn.types || []) {
      const id = key(fn, type.name)
      parents.set(id, parents.has(id) ? undefined : type.bases?.[0])
    }
    for (const { registration, line } of fn.sites || []) {
      if (!registration || fn.language !== 'C#') continue
      const [contract, name] = registration.map((item) => item.split('.').at(-1))
      const id = key(fn, contract)
      if (!registrations.has(id)) registrations.set(id, new Map())
      registrations.get(id).set(name, { name, file: fn.file, line })
    }
  }
  return { registrations, parents, key }
}

function dispatchedMethod(index, caller, site, name, candidates) {
  const providers = index.registrations.get(index.key(caller, name))
  // Несколько регистраций одного контракта требуют проверки конфигурации запуска.
  if (providers?.size > 1) {
    site.ambiguous = providers.size
    return
  }
  const provider = providers?.values().next().value
  if (provider) site.registrationSource = provider
  let type = provider?.name || name
  const seen = new Set()
  while (type && !seen.has(type)) {
    seen.add(type)
    const matches = candidates.filter((fn) => {
      if (fn.typeName !== type) return false
      if (!fn.arity || site.arity == null) return true
      return fn.arity[0] <= site.arity && site.arity <= fn.arity[1]
    })
    if (matches.length > 1) site.ambiguous = matches.length
    if (matches.length) return matches.length === 1 ? matches[0] : undefined
    type = index.parents.get(index.key(caller, type))
    if (type) site.inherited = type
  }
}

function rustModuleTarget(caller, receiver, candidates, entries) {
  if (!/^(?:\w+::)*\w+$/.test(receiver)) return
  const parts = receiver.split('::')
  const src = caller.file.match(/^(.*?\b)src\//)?.[0]
  const root = src ? dirname(src.slice(0, -1)) : '.'
  const cargo = entries.get(join(root, 'Cargo.toml'))?.text
  const crate = cargo
    ?.match(/\[package\]([^\[]*)/)?.[1]
    .match(/^\s*name\s*=\s*["']([^"']+)/m)?.[1]
    .replaceAll('-', '_')
  const base = src ? src.slice(0, -1) : root
  let dir = /^(?:main|lib|mod)\.rs$/.test(basename(caller.file))
    ? dirname(caller.file)
    : caller.file.slice(0, -3)
  if (parts[0] === 'crate' || parts[0] === crate) {
    parts.shift()
    dir = base
  } else if (parts[0] === 'self') parts.shift()
  else
    while (parts[0] === 'super') {
      if (dir === base || dir === '.') return
      parts.shift()
      dir = dirname(dir)
    }
  const path = join(dir, ...parts)
  const files =
    path === base
      ? [join(base, 'lib.rs'), join(base, 'main.rs')]
      : [path + '.rs', join(path, 'mod.rs')]
  const matches = candidates.filter((fn) => !fn.typeName && files.includes(fn.file))
  if (matches.length === 1) return matches[0]
}

function collectLinks(functions, lookup, entries, files, unresolved) {
  const dispatch = dispatchIndex(functions)
  const dependencies = new Map()
  for (const { file, imports } of files.values()) {
    dependencies.set(file, moduleImports(entries.get(file).language, imports))
  }

  for (const caller of functions) {
    const imports = dependencies.get(caller.file)
    for (const site of caller.sites || []) {
      if (!site.memberCall) continue
      const candidates = (lookup.get(site.name) || []).filter(
        (fn) => imports || (fn.language === caller.language && fn.unit === caller.unit),
      )
      const receiver = site.receiverType || site.receiver
      const base = ['base', 'super'].includes(receiver)
      const parent = dispatch.parents.get(dispatch.key(caller, caller.typeName))
      const local = receiver === 'this' ? caller.typeName : receiver
      const type = base ? parent : local
      const typed = !imports && (site.receiverType || base || receiver === 'this')
      const importedType = imports?.names.get(receiver)
      const scope = importedType ? { paths: new Set([importedType.path]) } : imports
      const rust = site.modulePath && rustModuleTarget(caller, receiver, candidates, entries)
      const method =
        rust ||
        (imports?.python && importedType
          ? resolveCall(
              candidates.filter((fn) => fn.file === importedType.path && !fn.typeName),
              importedType.path,
              null,
            )
          : typed
            ? dispatchedMethod(dispatch, caller, site, type, candidates)
            : memberTarget(caller, importedType?.name ?? receiver, candidates, scope))
      if (site.ambiguous || (site.registrationSource && !method)) {
        unresolved.push({
          type: 'CALLS',
          file: caller.file,
          line: site.line,
          candidates: site.ambiguous || 0,
        })
      }
      if (!method || method === caller) continue
      site.target = method.id
      if (!caller.calls.includes(method.id)) caller.calls.push(method.id)
    }
    for (const name of caller.refs) {
      const binding = imports?.names.get(name)
      const paths = binding ? new Set([binding.path]) : imports?.paths
      const candidates = lookup.get(binding?.name ?? name) ?? []
      const compatible = candidates.filter((fn) =>
        imports?.python
          ? fn.file === caller.file || binding?.path === fn.file
          : paths || (fn.language === caller.language && fn.unit === caller.unit),
      )
      const own = compatible.filter((fn) => caller.typeName && fn.typeName === caller.typeName)
      const callee = resolveCall(own.length ? own : compatible, caller.file, paths)
      if (!callee || callee === caller) continue

      if (!caller.calls.includes(callee.id)) caller.calls.push(callee.id)
      caller.targets ??= new Map()
      caller.targets.set(name, callee.id)
    }
  }
  return dependencies
}

function projectContext(title, nodes) {
  const clients = nodes.filter((node) => ['client', 'mobile', 'native'].includes(node.kind))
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
  const code = all.filter(({ file, language, text }) => {
    const proxy = /nginx.*\.conf\.template$/i.test(file) && /\bproxy_pass\s/.test(text)
    return proxy || !metadata.test(language)
  })
  const selected = code.length ? code : all
  const discovery = discover(entries, selected, moduleId)
  const { groups, owners } = discovery
  const scaffold =
    original &&
    code.some(({ file }) => file.startsWith('components/') && linkedUnit(file, original))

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
    owners.set(file, unit)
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
      if (!s.module && !s.testOnly) {
        if (!lookup.has(s.name)) lookup.set(s.name, [])
        lookup.get(s.name).push(f)
      }
    }
  }
  const unresolved = []
  const dependencies = collectLinks(functions, lookup, entries, discovery.files, unresolved)
  const used = [...groups.values()].filter((group) => group.count)
  const resources = analyze(entries, functions, unresolved, digest, dependencies, used)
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
  const files = all.map(({ file, language, symbols }) => ({
    file,
    language,
    unit: units.get(file),
    symbols: symbols.filter((s) => !s.module).length,
  }))
  assignComponents(files, functions, discovery)
  const facts = buildFacts({
    version,
    groups: used,
    files,
    discovery,
    functions,
    resources,
    unresolved,
  })
  const anchors = new Map()
  for (const fn of functions) {
    if (fn.module || !anchors.has(fn.file)) anchors.set(fn.file, fn)
  }
  for (const { type, file, line, projection, target } of facts.edges) {
    if (type !== 'IMPORTS' || !projection) continue
    const fn = anchors.get(file)
    fn.imports ??= []
    const destination = anchors.get(target.slice('file:'.length))
    fn.imports.push({ edge: projection, line, next: destination?.id })
  }
  const edges = projectEdges(facts)
  const lineCounts = new Map()
  for (const { file, text } of selected) {
    lineCounts.set(file, text.split('\n').length)
  }
  facts.levels = traceLevels(facts, { edges }, lineCounts)
  const title = basename(root).slice(0, 80) || 'Проект'
  const c4 = projectContext(title, nodes.slice(0, used.length))
  let sourceModel = { title, nodes, edges, c4 }
  validate(sourceModel)
  if (nodes.length <= 22 && edges.length >= nodes.length - 1 && edges.length <= 40) {
    sourceModel = arrange(sourceModel)
  }
  const model = original && (!code.length || scaffold) ? original : sourceModel
  return {
    root,
    facts,
    entries,
    resources,
    model,
    sourceModel,
    previousImport: original,
    files,
    version,
    errors,
    sqlCalls: sqlCalls(functions),
    functions: functions.map(({ refs, sites, targets, ...f }) => f),
  }
}
