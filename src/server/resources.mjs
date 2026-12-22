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
  for (const file of dependencies.keys()) {
    const lines = entries.get(file).text.split('\n')
    declarations.set(file, clientsIn(lines, file))
  }
  return (file, text, name) => {
    const clients = declarations.get(file)
    const receiver = text.match(/(\w+)\.(?:query|execute|exec|prepare|QueryRow|get|set)\s*\(/i)?.[1]
    if (clients.has(receiver)) return clients.get(receiver)
    const binding = dependencies.get(file)?.names.get(receiver)
    const imported = binding && declarations.get(binding.path)?.get(binding.name)
    if (imported) return imported
    const possible = [...clients.values()].filter((client) => {
      const database = ['SQLite', 'MySQL', 'PostgreSQL'].includes(client.name)
      const generic = name === 'SQL' && database
      return client.name === name || generic
    })
    if (possible.length === 1) return possible[0]
  }
}
