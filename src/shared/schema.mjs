function definitions(text, start) {
  const rows = []
  let from = start
  let depth = 1
  let quote = ''
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === "'" || char === '"') quote = char
    if (char === '(') depth++
    if (char === ')') depth--
    if (depth && (char !== ',' || depth !== 1)) continue
    rows.push(text.slice(from, i).trim())
    if (!depth) return { rows, end: i }
    from = i + 1
  }
  return null
}

function tableFields(rows) {
  const columns = []
  const primary = new Set()
  const links = []
  for (const row of rows) {
    const plain = row.replace(/["`\[\]]/g, '')
    const rule = plain.replace(/^constraint\s+\S+\s+/i, '')
    const key = rule.match(/^primary\s+key\s*\(([^)]+)\)/i)
    const foreign = rule.match(/^foreign\s+key\s*\(([^)]+)\)/i)
    for (const field of key?.[1].split(',') || []) primary.add(field.trim())
    const [name, ...rest] = rule.split(/\s+/)
    if (!name) continue
    const ref = rule.match(/\breferences\s+([\w.]+)\s*(?:\(([^)]+)\))?/i)
    if (ref) {
      const field = foreign?.[1] || name
      links.push({ field, target: ref[1], key: ref[2] || 'PK' })
    }
    if (foreign || key || /^(unique|check|index|key)\b/i.test(rule)) continue
    const [type] = rest
      .join(' ')
      .split(/\b(?:primary|not|null|default|unique|check|references|collate)\b/i)
    if (/\bprimary\s+key\b/i.test(rule)) primary.add(name)
    columns.push({ name, type: type.trim(), required: /\bnot\s+null\b/i.test(rule) })
  }
  const fields = columns.map(({ name, type, required }) => {
    const foreign = links.some((link) => link.field.split(',').some((key) => key.trim() === name))
    const tags = [primary.has(name) && 'PK', foreign && 'FK', required && 'NOT NULL']
    return [name, type, ...tags].filter(Boolean).join(' · ')
  })
  return { fields, links }
}

function domainEntities(file, text) {
  const heading = /^###?\s+(?:\d+\.\s+)?(.{1,60}?)\s+\(([A-Z]\w+)\).*$/gm
  const sections = [...text.matchAll(heading)]
  return sections.map((match, index) => {
    const end = sections[index + 1]?.index ?? text.length
    const section = text.slice(match.index + match[0].length, sections[index + 1]?.index).trim()
    const description = section.split(/\r?\n\s*\r?\n/)[0]
    const list = description.split(/[.\n]/).find((sentence) => sentence.split(',').length >= 3)
    const fields = list?.split(',').map((field) => field.trim()) || []
    return {
      file,
      line: text.slice(0, match.index).split('\n').length,
      end: text.slice(0, end).trimEnd().split('\n').length,
      name: match[2],
      title: match[1],
      description,
      fields,
    }
  })
}

export function schemaCatalog(entries, files = [], resources = []) {
  const owners = new Map(files.map((item) => [item.file, item.unit]))
  const databases = resources.filter((resource) => resource.kind === 'database')
  const tables = []
  const entities = []
  const create = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?([\w."`\[\]]+)\s*\(/gi
  for (const { file, text } of entries) {
    if (/(^|\/)domain\.md$/i.test(file) && text) {
      entities.push(...domainEntities(file, text))
    }
    if (!text || /\.(md|txt)$/i.test(file) || !/create\s+table/i.test(text)) continue
    // Сохраняем переносы строк для перехода к объявлению в VS Code.
    const sql = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' '))
    for (const match of sql.matchAll(create)) {
      const definition = definitions(sql, match.index + match[0].length)
      if (!definition) continue
      const end = sql.slice(0, definition.end).split('\n').length
      const name = match[1].replace(/["`\[\]]/g, '')
      const line = sql.slice(0, match.index).split('\n').length
      const matches = databases.filter((db) => db.files.has(file))
      const unit = matches.length === 1 ? matches[0].id : owners.get(file)
      tables.push({ name, file, line, end, unit, ...tableFields(definition.rows) })
    }
  }
  return { tables, entities }
}
