import { dirname, join, normalize } from 'node:path'

const protocols = {
  'postgres:': ['PostgreSQL', '5432'],
  'postgresql:': ['PostgreSQL', '5432'],
  'mysql:': ['MySQL', '3306'],
  'redis:': ['Redis', '6379'],
  'amqp:': ['AMQP', '5672'],
}

function connection(text, file) {
  const address = text.match(/\b(?:postgres(?:ql)?|mysql|redis|amqp):\/\/[^'"\s)]+/i)?.[0]
  const url = address && URL.parse(address)
  if (url?.hostname) {
    const [name, port] = protocols[url.protocol]
    const key = url.hostname.toLowerCase() + ':' + (url.port || port) + url.pathname
    return { name, key }
  }
  const path = text.match(/['"](?:sqlite:\/\/)?([^'"]+\.(?:db|sqlite3?))['"]/i)?.[1]
  if (path) {
    const relative = text.includes('import.meta.url') && !path.startsWith('/')
    return { name: 'SQLite', key: relative ? join(dirname(file), path) : normalize(path) }
  }
  const setting = text.match(/process\.env\.(\w+)\b/)?.[1]
  if (setting && /DATABASE|DB_URL|REDIS|BROKER/i.test(setting)) return { key: 'env:' + setting }
}

function clientsIn(lines, file) {
  const clients = new Map()
  for (const [index, line] of lines.entries()) {
    if (/^\s*(?:\/\/|#|\*)/.test(line)) continue
    const address = connection(line, file)
    if (!address) continue
    const variable = line.match(/(\w+)\s*=(?!=)/)?.[1]
    clients.set(variable || index, { ...address, file, line: index + 1 })
  }
  return clients
}

export function connections(entries, dependencies) {
  const declarations = new Map()
  const leases = new Map()
  for (const file of dependencies.keys()) {
    const lines = entries.get(file).text.split('\n')
    declarations.set(file, clientsIn(lines, file))
    if (!file.endsWith('.py')) continue
    const imports = dependencies.get(file)?.names
    const owners = new Map()
    leases.set(file, owners)
    for (const line of lines) {
      const lease = line.match(/\bwith\s+(\w+)\.connection\(\)\s+as\s+(\w+)/)
      const binding = lease && imports?.get(lease[1])
      if (!binding) continue
      const previous = owners.get(lease[2])
      owners.set(
        lease[2],
        previous === undefined || previous?.path === binding.path ? binding : null,
      )
    }
  }
  return (file, text, name) => {
    const clients = declarations.get(file)
    const receiver = text.match(/(\w+)\.(?:query|execute|exec|prepare|QueryRow|get|set)\s*\(/i)?.[1]
    if (clients.has(receiver)) return clients.get(receiver)
    const binding = dependencies.get(file)?.names.get(receiver) || leases.get(file)?.get(receiver)
    const imported = binding && declarations.get(binding.path)?.get(binding.name)
    if (imported) return imported
    if (binding && file.endsWith('.py') && ['SQL', 'PostgreSQL'].includes(name)) {
      const module = entries.get(binding.path)?.text || ''
      const pool = module.match(
        /^.*\b(?:AsyncConnectionPool|ConnectionPool|psycopg\.connect)\s*\(/m,
      )
      if (pool && /\b(?:psycopg|psycopg_pool)\b/.test(module)) {
        return {
          name: 'PostgreSQL',
          key: 'python:' + binding.path,
          file: binding.path,
          line: module.slice(0, pool.index).split('\n').length,
        }
      }
    }
    const possible = [...clients.values()].filter((client) => {
      const database = ['SQLite', 'MySQL', 'PostgreSQL'].includes(client.name)
      const generic = name === 'SQL' && database
      return client.name === name || generic
    })
    // Один путь может повторяться при открытии базы и в диагностике.
    if (new Set(possible.map((client) => client.key)).size === 1) return possible[0]
  }
}
