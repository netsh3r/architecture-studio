import { basename, dirname, join } from 'node:path'
import { pythonImports } from './python.mjs'

const runtimes = {
  web: ['client', 'Веб-интерфейс'],
  mobile: ['mobile', 'Мобильный клиент'],
  api: ['service', 'Сервер API'],
  worker: ['worker', 'Обработчик задач'],
  extension: ['worker', 'Расширение VS Code'],
  tests: ['worker', 'Тесты'],
  app: ['service', 'Приложение'],
  shared: ['library', 'Общая библиотека'],
  terminal: ['worker', 'Терминал'],
  scripts: ['worker', 'Скрипты'],
  swift: ['native', 'Приложение Swift'],
  bridge: ['service', 'Мост Node.js'],
  proxy: ['service', 'Обратный прокси nginx'],
  mcp: ['service', 'Адаптер MCP'],
}

const manifests = new Set([
  'package.json',
  'go.mod',
  'cargo.toml',
  'pyproject.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'package.swift',
  'pubspec.yaml',
  'composer.json',
  'gemfile',
])
const serverSignals = [
  /\b(createServer|express|FastAPI|Flask)\s*\(/,
  /^\s*@(RestController|Controller)\b/m,
  /\b(MapGet|MapPost|ListenAndServe|HandleFunc)\s*\(/,
  /\b(app|router|api)\.(get|post|delete|put|listen)\s*\(/,
]
const browser = /\bdocument\.(getElementById|querySelector)|\bwindow\.location/
const serviceFolder = /(?:^|\/)(?:apps|services|packages|microservices|cmd)\/[^/]+$/i

function scopeFor(file, roots, packagesOnly = false) {
  let directory = dirname(file)
  while (directory !== '.') {
    if (roots.has(directory) || (!packagesOnly && serviceFolder.test(directory))) return directory
    directory = dirname(directory)
  }
  return ''
}

function roleFor({ file, text, language }, extension) {
  const sample = text.slice(0, 32000)
  const testFile =
    /(^|\/)(__tests__|tests?|spec)\/|[._](tests?|spec)\.|(^|\/)tests?\.rs$|test_.*\.py$|Test\.(java|kt)$/i
  const frontend = /createRoot\(|ReactDOM\.|createApp\(|from ['"]react['"]/
  if (testFile.test(file)) return 'tests'
  if (extension || /require\(['"]vscode['"]\)/.test(sample)) return 'extension'
  if (/(^|\/)terminal\//i.test(file)) return 'terminal'
  if (/(^|\/)src\/bin\/(?:[^/]+\/main|[^/]+)\.rs$/.test(file) && /\bfn\s+main\s*\(/.test(sample))
    return 'worker'
  if (/\.swift$/i.test(file)) return 'swift'
  const script = ['JavaScript', 'TypeScript', 'TSX'].includes(language)
  // SDK общий для клиентов и серверов. Граница процесса определяется в точке запуска.
  if (
    script &&
    /['"]@modelcontextprotocol\/sdk\/server[/'"]/.test(sample) &&
    /\bnew\s+(?:McpServer|StdioServerTransport|StreamableHTTPServerTransport)\s*\(/.test(sample)
  )
    return 'mcp'
  const node =
    /['"](?:node:|(?:https?|child_process|net|fs)['"])/.test(sample) ||
    /\bprocess\.(?:argv|env|stdin|stdout)\b/.test(sample)
  const bridge = /(?:^|[\/._-]|node)bridge(?:[\/._-]|$)/i.test(file)
  if (bridge && (node || serverSignals.some((pattern) => pattern.test(sample)))) return 'bridge'
  if (/(^|\/)scripts?\//i.test(file) || /\.(sh|zsh|command|ps1)$/i.test(file)) return 'scripts'
  if (/^#!.*\bnode\b/.test(sample) && !serverSignals.some((p) => p.test(sample))) return 'scripts'
  const mobileImport =
    /^\s*import\s+(?:android\.|androidx\.|SwiftUI|.*['"](?:react-native|package:flutter\/))/m
  if (mobileImport.test(sample)) return 'mobile'
  const workerFile = /(^|\/)(workers?|consumers?)([./]|$)/i.test(file)
  const workerEntry = /^\s*@(RabbitListener|KafkaListener|celery\.task)\b|\bparentPort\.\w+\(/m
  if (
    workerEntry.test(sample) ||
    (workerFile && (language !== 'Python' || /__name__\s*==\s*['"]__main__/.test(sample)))
  )
    return 'worker'
  if (/(^|\/)shared\//i.test(file)) return
  if (serverSignals.some((pattern) => pattern.test(sample))) return 'api'
  const markup = /\.(jsx|tsx|vue|svelte|html|css)$/i.test(file)
  if (markup || (script && (browser.test(sample) || frontend.test(sample)))) return 'web'
  if (script && /(^|\/)(server|backend)\//i.test(file)) return 'api'
  if (script && /\bfetch\s*\(/.test(sample) && !node) return 'web'
  if (language === 'Rust' && /\b(?:axum|actix_web|Router::new)\b/.test(sample)) return 'api'
  if (/(^|\/)(frontend|client|web|www|ui)([./]|$)/i.test(file)) return 'web'
  if (/(^|\/)(api|server|backend|controllers?)([./]|$)/i.test(file)) return 'api'
}

export function localImports({ file, imports, language }, entries) {
  if (language === 'Python') return pythonImports(file, imports, entries)
  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.vue', '.svelte']
  const result = []
  for (const { path, line, clause, worker, page } of imports) {
    if (worker || !path?.startsWith('.')) continue
    const base = join(dirname(file), path)
    const source = base.replace(/\.js$/, '.ts')
    const candidates = [base, source]
    for (const ext of extensions) {
      candidates.push(base + ext, join(base, 'index' + ext))
    }
    const target = candidates.find((candidate) => entries.has(candidate))
    result.push({ target, line, clause, page })
  }
  return result
}

function inheritRoles(files) {
  const queue = []
  for (const item of files.values()) {
    if (!item.role || item.role === 'tests') continue
    queue.push([item, item.key])
  }

  // Каждая пара «файл и точка входа» проходит даже циклический граф один раз.
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const [item, key] = queue[cursor]
    for (const { target, line } of item.imports) {
      const child = files.get(target)
      if (!child || child.role || child.consumers.has(key)) continue
      child.consumers.set(key, { file: item.file, line })
      queue.push([child, key])
    }
  }
}

function defaultRole(roles) {
  for (const role of ['api', 'mobile', 'web', 'extension', 'worker']) {
    if (roles.has(role)) return role
  }
  return 'app'
}

function launchFiles(entries) {
  const launches = new Set()
  for (const { file, text } of entries.values()) {
    if (basename(file) !== 'package.json') continue
    try {
      const { scripts } = JSON.parse(text)
      for (const command of Object.values(scripts || {})) {
        const path = String(command).match(/^(?:node|tsx|ts-node)\s+["']?([\w./-]+\.[cm]?[jt]s)\b/)
        if (path) launches.add(join(dirname(file), path[1]))
      }
    } catch {
      // Незавершённый манифест не мешает разобрать сами исходники.
    }
  }
  return launches
}

export function workerTarget(file, path) {
  return path.startsWith('.') ? join(dirname(file), path) : path
}

function packageRoles(entries) {
  const packages = new Map()
  const references = new Map()
  for (const { file, text } of entries.values()) {
    const name = basename(file).toLowerCase()
    const root = dirname(file) === '.' ? '' : dirname(file)
    if (name === 'pubspec.yaml' && /^\s+sdk:\s*flutter\b/m.test(text)) {
      packages.set(root, { root, role: 'mobile' })
    }
    if (name === 'package.json') {
      if (/"react-scripts"\s*:/.test(text)) packages.set(root, { root, role: 'web' })
    }
    if (!name.endsWith('.csproj') || !/Sdk="Microsoft\.NET\.Sdk\.Web"/i.test(text)) continue
    packages.set(root, { root, role: 'api' })
    for (const match of text.matchAll(/<ProjectReference\s+Include="([^"]+)"/gi)) {
      const path = join(root, match[1].replaceAll('\\', '/'))
      if (!entries.has(path)) continue
      const library = dirname(path)
      if (!references.has(library)) references.set(library, new Set())
      references.get(library).add(root)
    }
  }
  // Сборка с единственным хостом входит в процесс, общий контракт остаётся библиотекой.
  for (const [library, parents] of references) {
    if (packages.has(library)) continue
    const host = packages.get(parents.values().next().value)
    packages.set(library, parents.size === 1 ? host : { root: library, role: 'shared' })
  }
  return packages
}

export function discover(entries, selected, moduleId) {
  const roots = new Set()
  const extensions = new Set()
  for (const { file, text } of entries.values()) {
    const name = basename(file).toLowerCase()
    if (!manifests.has(name) && !name.endsWith('.csproj')) continue
    const root = dirname(file) === '.' ? '' : dirname(file)
    roots.add(root)
    if (/"vscode"\s*:/.test(text)) extensions.add(root)
  }

  const launches = launchFiles(entries)
  const packages = packageRoles(entries)
  const flutter = [...packages.values()]
    .filter((item) => item.role === 'mobile')
    .map((item) => item.root)
  const workers = new Set()
  const swiftRoots = new Set()
  const swiftTargets = new Set()
  for (const entry of selected) {
    if (basename(entry.file) === 'main.swift') swiftTargets.add(dirname(entry.file))
    if (entry.language === 'Swift' && /\bimport UIKit\b/.test(entry.text)) {
      swiftRoots.add(scopeFor(entry.file, roots))
    }
    for (const ref of entry.imports) {
      if (!ref.worker) continue
      const target = workerTarget(entry.file, ref.path)
      if (entries.has(target)) workers.add(target)
    }
  }
  const files = new Map()
  const roles = new Map()
  for (const entry of selected) {
    const { file, text } = entry
    const packageRoot = scopeFor(file, roots, true)
    const python = entries.has(join(packageRoot, 'pyproject.toml'))
    let root = python ? packageRoot : scopeFor(file, roots)
    const platform = flutter.find((app) => {
      const prefix = app ? app + '/' : ''
      return file.startsWith(prefix + 'ios/') || file.startsWith(prefix + 'android/')
    })
    const owner = packages.get(platform ?? root)
    let role = roleFor(entry, extensions.has(root))
    if (
      owner &&
      !['tests', 'scripts', 'worker', 'bridge', 'mcp'].includes(role) &&
      (owner.role !== 'web' || !role || role === 'web')
    ) {
      root = owner.root
      role = owner.role
    }
    if (/nginx.*\.conf(?:\.template)?$/i.test(file) && /\bproxy_pass\s/.test(text)) role = 'proxy'
    if (role === 'swift' && swiftRoots.has(root)) role = 'mobile'
    if (role === 'swift' && swiftTargets.size > 1) {
      root = scopeFor(file, swiftTargets, true) || root
    }
    if (workers.has(file) && role !== 'tests') role = 'worker'
    if (!role && launches.has(file)) role = 'scripts'
    const launch =
      role === 'mcp' || launches.has(file) || /\b(?:createServer|FastAPI|Flask)\s*\(/.test(text)
    const imports = localImports(entry, entries)
    const consumers = new Map()
    files.set(file, { file, root, role, launch, imports, consumers })
    if (!roles.has(root)) roles.set(root, new Set())
    roles.get(root).add(role)
  }

  // У модулей внутри server/ путь даёт лишь предварительную роль. Если есть
  // отдельная точка запуска, владельца её зависимостей определяют импорты.
  const adapters = new Set()
  for (const item of files.values()) {
    if (item.role === 'bridge' || item.role === 'mcp') adapters.add(item.root)
  }
  const imported = new Set()
  for (const item of files.values()) {
    if (item.role === 'tests') continue
    for (const edge of item.imports) imported.add(edge.target)
  }
  for (const item of files.values()) {
    if (item.role !== 'api' || item.launch || !adapters.has(item.root) || !imported.has(item.file))
      continue
    if (
      /\.[cm]?[jt]s$/i.test(item.file) &&
      !serverSignals.some((pattern) => pattern.test(entries.get(item.file).text))
    ) {
      item.role = undefined
    }
  }
  for (const item of files.values()) item.key = item.root + '/' + item.role
  const byRole = Map.groupBy(files.values(), (item) => item.key)
  for (const group of byRole.values()) {
    const starts = group.filter(({ role, launch, file }) => {
      if (!['api', 'bridge', 'mcp', 'scripts', 'worker'].includes(role)) return false
      return workers.has(file) || launches.has(file) || (launch && !imported.has(file))
    })
    if (starts.length < 2) continue
    for (const item of starts) item.key += '/' + item.file
  }
  inheritRoles(files)
  const rootsByKey = new Map(Array.from(files.values(), (item) => [item.key, item]))
  const groups = new Map()
  const owners = new Map()
  for (const item of files.values()) {
    const { file, root, consumers } = item
    // Служебный запуск не превращает модуль приложения в общую библиотеку.
    if (consumers.size > 1) {
      const scripts = [...consumers.keys()].filter((key) => rootsByKey.get(key)?.role === 'scripts')
      if (scripts.length < consumers.size) for (const key of scripts) consumers.delete(key)
    }
    const parent = rootsByKey.get(consumers.keys().next().value)
    let role = item.role || parent?.role
    if (consumers.size > 1) role = 'shared'
    if (!role && /(^|\/)shared\//i.test(file)) role = 'shared'
    role ??= defaultRole(roles.get(root))
    let key = root + '/' + role
    if (consumers.size === 1) key = parent.key
    if (item.role) key = item.key
    if (!groups.has(key)) {
      const [kind, title] = runtimes[role]
      const prefix = root && basename(root) !== role ? basename(root) + ' · ' : ''
      const entry = rootsByKey.get(key)
      const suffix = entry && key.endsWith('/' + entry.file) ? ' · ' + entry.file : ''
      const name = prefix + title + suffix
      const id = moduleId(key, groups)
      groups.set(key, {
        key,
        id,
        role,
        kind,
        name: name.slice(0, 64),
        langs: new Set(),
        count: 0,
      })
    }
    owners.set(file, groups.get(key).id)
  }
  return { groups, owners, files }
}
