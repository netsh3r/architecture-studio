import { basename, dirname, join } from 'node:path'

const runtimes = {
  web: ['client', 'Веб-интерфейс'],
  mobile: ['mobile', 'Мобильный клиент'],
  api: ['service', 'Сервер API'],
  worker: ['worker', 'Обработчик задач'],
  extension: ['worker', 'Расширение VS Code'],
  tests: ['worker', 'Тесты'],
  app: ['service', 'Приложение'],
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

function scopeFor(file, roots) {
  let directory = dirname(file)
  while (directory !== '.') {
    if (roots.has(directory) || serviceFolder.test(directory)) return directory
    directory = dirname(directory)
  }
  return ''
}

function roleFor({ file, text }, extension) {
  const sample = text.slice(0, 32000)
  const testFile = /(^|\/)(__tests__|tests?|spec)\/|[._](test|spec)\.|test_.*\.py$|Test\.(java|kt)$/i
  const frontend = /createRoot\(|ReactDOM\.|createApp\(|from ['"]react['"]/
  if (testFile.test(file)) return 'tests'
  if (extension || /require\(['"]vscode['"]\)/.test(sample)) return 'extension'
  const mobileImport =
    /^\s*import\s+(?:android\.|androidx\.|SwiftUI|.*['"](?:react-native|package:flutter\/))/m
  if (mobileImport.test(sample)) return 'mobile'
  const workerFile = /(^|\/)(workers?|consumers?)([./]|$)/i.test(file)
  const workerEntry = /^\s*@(RabbitListener|KafkaListener|celery\.task)\b|\bparentPort\.\w+\(/m
  if (workerFile || workerEntry.test(sample)) return 'worker'
  if (serverSignals.some((pattern) => pattern.test(sample))) return 'api'
  if (browser.test(sample) || frontend.test(sample) || /\.(jsx|tsx|vue|svelte|html|css)$/i.test(file))
    return 'web'
  if (/\bfetch\s*\(/.test(sample) && !/\bnode:/.test(sample)) return 'web'
  if (/(^|\/)(frontend|client|web|www|ui)([./]|$)/i.test(file)) return 'web'
  if (/(^|\/)(api|server|backend|controllers?)([./]|$)/i.test(file)) return 'api'
}

function inheritRoles(files, entries) {
  const local = new Map(files.map((item) => [item.file, item]))
  const imports = /(?:\bfrom\s+|\brequire\(\s*)['"](\.[^'"\n]+)['"]/g
  for (let depth = 0; depth < 6; depth++) {
    const owners = new Map()
    for (const { file, role } of files) {
      if (!role || role === 'tests') continue
      for (const [, path] of entries.get(file).text.matchAll(imports)) {
        const key = join(dirname(file), path)
        const child = local.get(key) ?? local.get(key + '.ts') ?? local.get(key + '.js')
        if (!child || child.role) continue
        if (!owners.has(child)) owners.set(child, new Set())
        owners.get(child).add(role)
      }
    }
    if (!owners.size) break
    for (const [child, roles] of owners) {
      if (roles.size === 1) child.role = [...roles][0]
    }
  }
}

function defaultRole(roles) {
  for (const role of ['api', 'mobile', 'web', 'extension', 'worker']) {
    if (roles.has(role)) return role
  }
  return 'app'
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

  const packages = new Map()
  for (const entry of selected) {
    const root = scopeFor(entry.file, roots)
    if (!packages.has(root)) packages.set(root, [])
    const role = roleFor(entry, extensions.has(root))
    packages.get(root).push({ file: entry.file, role })
  }

  const groups = new Map()
  const owners = new Map()
  for (const [root, files] of packages) {
    inheritRoles(files, entries)
    const roles = new Set(files.map((item) => item.role))
    const fallback = defaultRole(roles)
    for (const item of files) {
      const role = item.role ?? fallback
      const key = root + '/' + role
      if (!groups.has(key)) {
        const [kind, title] = runtimes[role]
        const prefix = root && basename(root) !== role ? basename(root) + ' · ' : ''
        const name = prefix + title
        const id = moduleId(key, groups)
        groups.set(key, { key, id, name: name.slice(0, 64), kind, langs: new Set(), count: 0 })
      }
      owners.set(item.file, groups.get(key).id)
    }
  }
  return { groups, owners }
}
