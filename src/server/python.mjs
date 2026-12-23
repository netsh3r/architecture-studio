import { dirname, join } from 'node:path'

// Настройка URL задаёт логический клиент. Реальное сетевое назначение может менять транспорт.
export function configuredClients(entries, dependencies, files, tests) {
  const clients = new Map()
  for (const [file, dep] of dependencies) {
    if (
      !dep?.python ||
      tests.has(files.get(file)?.[0]?.unit) ||
      /(^|\/)(scripts|docs|integration_checks)\//.test(file)
    )
      continue
    const source = entries.get(file).text
    for (const match of source.matchAll(
      /\b(\w+)\(\s*base_url\s*=\s*(?:settings|config)\.(\w+)_url\b/g,
    )) {
      const binding = dep.names.get(match[1])
      if (!binding?.name) continue
      const target = entries.get(binding.path).text
      if (!target.includes('httpx.') || !/\bself\.base_url\s*=\s*base_url\b/.test(target)) continue
      const id = binding.path + ':' + binding.name
      const key = match[2]
      if (clients.has(id)) {
        if (clients.get(id)?.key !== key) clients.set(id, null)
        continue
      }
      const name = key
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ')
      const line = source.slice(0, match.index + match[0].indexOf('base_url')).split('\n').length
      clients.set(id, { key, name, file, line })
    }
  }
  return (fn, argument, line) => {
    const client = clients.get(fn.file + ':' + fn.typeName)
    if (!client) return
    if (/^f["']\{self\.base_url\}\//.test(argument)) return client
    if (!/^\w+$/.test(argument)) return
    const before = fn.source
      .split('\n')
      .slice(0, line - fn.line)
      .join('\n')
    const assignments = Array.from(before.matchAll(/^\s*(\w+)\s*=\s*(.+)$/gm)).filter(
      (m) => m[1] === argument,
    )
    if (assignments.length === 1 && /^f["']\{self\.base_url\}\//.test(assignments[0][2]))
      return client
  }
}

// Разрешаем только существующие локальные модули. Внешний пакет не означает пропущенный файл.
export function pythonImports(file, imports, entries) {
  const result = []
  for (const { python, line } of imports) {
    if (!python) continue
    const match = python
      .replace(/#[^\n]*/g, '')
      .replace(/\\\n/g, ' ')
      .match(/^(?:from\s+([\w.]+)\s+)?import\s+([^)]+)/s)
    if (!match) continue
    const [, prefix = '', list] = match
    const relative = prefix.match(/^\.+/)?.[0].length || 0
    const base = join(dirname(file), '../'.repeat(Math.max(0, relative - 1)))
    const dirs = relative ? [base] : ['.']
    if (!relative) {
      for (let path = dirname(file); path !== '.'; path = dirname(path)) {
        dirs.push(path)
        if (entries.has(join(path, 'pyproject.toml'))) break
      }
    }
    const locate = (name) => {
      if (!name && !relative) return
      const module = name.replace(/^\.+/, '').replaceAll('.', '/')
      const possible = new Set()
      for (const dir of dirs) {
        const path = join(dir, module)
        for (const option of [path + '.py', join(path, '__init__.py')]) {
          if (entries.has(option)) possible.add(option)
        }
      }
      return possible.size === 1 ? possible.values().next().value : undefined
    }
    for (const item of list.replace('(', '').split(',')) {
      const [name, alias] = item.trim().split(/\s+as\s+/)
      if (!name) continue
      const module = prefix && !prefix.endsWith('.') ? prefix + '.' + name : prefix + name
      const child = locate(module)
      const target = child || locate(prefix)
      if (target === file || (!target && !relative)) continue
      result.push({ target, line, binding: alias || name, name: child ? undefined : name })
    }
  }
  return result
}

// Префиксы FastAPI принадлежат конкретному экземпляру APIRouter.
// Учитываем прямое подключение, а также общий список роутеров в цикле регистрации.
export function routerPaths(entries, files) {
  const mounts = new Map()
  const prefixes = new Map()
  const add = (file, prefix) => {
    if (!mounts.has(file)) mounts.set(file, new Set())
    mounts.get(file).add(prefix)
  }
  for (const file of files.keys()) {
    const entry = entries.get(file)
    if (entry.language !== 'Python' || /(^|\/)(tests?\/|test_)/i.test(file)) continue
    const { text } = entry
    for (const [, name, args] of text.matchAll(/^\s*(\w+)\s*=\s*APIRouter\(([^)]*)\)/gm)) {
      prefixes.set(file + ':' + name, args.match(/\bprefix\s*=\s*["']([^"']+)/)?.[1] || '')
    }
    if (!text.includes('include_router')) continue
    const imports = pythonImports(file, entry.imports, entries)
    const candidates = new Map(imports.map((item) => [item.binding, item]))
    const lists = new Map()
    for (const [, name, items] of text.matchAll(
      /^(\w+)(?:\s*:[^=\n]+)?\s*=\s*[\[(]([^\])]+)[\])]/gm,
    )) {
      lists.set(
        name,
        items
          .split(',')
          .map((item) => item.trim())
          .filter((item) => /^\w+(?:\.\w+)?$/.test(item)),
      )
    }
    const loops = new Map(
      Array.from(text.matchAll(/for\s+(\w+)\s+in\s+(\w+)\s*:/g), (m) => [m[1], lists.get(m[2])]),
    )
    for (const [, ref, args] of text.matchAll(/^\s*\w+\.include_router\(\s*([\w.]+)([^)]*)\)/gm)) {
      const prefix = args.match(/\bprefix\s*=\s*["']([^"']+)/)?.[1] || ''
      for (const instance of loops.get(ref) || [ref]) {
        const [owner, member] = instance.split('.')
        const binding = candidates.get(owner)
        if (binding?.target) add(binding.target + ':' + (member || binding.name || owner), prefix)
        else if (!member && prefixes.has(file + ':' + owner)) add(file + ':' + owner, prefix)
      }
    }
  }
  return (file, line, path) => {
    const router = line.match(/^\s*@(\w+)\./)?.[1]
    const key = file + ':' + router
    if (!prefixes.has(key)) return [path]
    const local = prefixes.get(key)
    return Array.from(mounts.get(key) || [''], (prefix) => prefix + local + path)
  }
}
