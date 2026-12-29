import { digest } from '../repository.mjs'
import { rebuildOverview } from '../hierarchy.mjs'
import { attachRoute, caller } from './routes.mjs'
import { edgeKey } from '../../shared/graph.mjs'

function selectUnits(map, design, { decision, session }) {
  const saved = new Map(design?.nodes.map((n) => [n.id, n]) || [])
  const excluded = new Set(design?.exclusions?.filter((e) => !e.unit).map((e) => e.key))
  const selected = new Map()
  const originalUnits = map.units.slice()
  const identifiers = new Set()
  for (const item of decision.units) {
    const source = session.seen.get(item.ref)
    if (!source) throw Error('ИИ указал непрочитанную строку ' + item.ref)
    let node = originalUnits[item.id]
    if (item.id >= 100000) {
      const id = 'ai_' + digest(source.file + ':' + source.line)
      node = { id, source, inferred: true }
      map.units.push(node)
    }
    if (!node || selected.has(item.id)) throw Error('Неоднозначный блок ИИ · ' + item.name)
    if (excluded.has('node:' + node.id)) continue
    if (identifiers.has(node.id)) throw Error('Повторное назначение блока · ' + item.name)
    identifiers.add(node.id)
    const original = saved.get(node.id)
    node.kind = original?.kind || item.kind
    node.name = original?.name || item.name
    node.description = item.purpose
    const starts = session.starts.filter((s) => s.unit === node.id)
    const own = map.files.some((f) => f.unit === node.id && f.file === source.file)
    if (own || !node.role) node.source = source
    if (starts.length === 1 && node.source?.file !== starts[0].file) {
      node.source = { file: starts[0].file, line: starts[0].line }
    }
    selected.set(item.id, node)
  }
  const visible = new Set(selected.values())
  for (const [i, node] of map.units.entries()) {
    const keep = saved.has(node.id) && node.source && !excluded.has('node:' + node.id)
    if (keep && !selected.has(i)) selected.set(i, node)
    node.logical = node.uncertain && node.kind === 'database'
    node.support = !keep && !visible.has(node)
  }
  const applications = [...selected.values()].some((n) => n.source)
  if (!applications) throw Error('ИИ не подтвердил ни одного блока.')
  return selected
}

function assignParts(map, selected, { decision, session }) {
  const issues = []
  const allowed = new Set(session.catalog.supportCandidates)
  const groups = new Map()
  const assignments = new Map()
  const support = new Set()
  for (const i of decision.supportParts) {
    const part = map.components[i]
    if (!part) throw Error('Неизвестный служебный компонент · ' + i)
    if (allowed.has(i)) support.add(part.id)
    else
      issues.push(
        'Контур сохранил «' +
          part.name +
          '» на C3. ИИ отнёс группу к служебным без достаточных оснований.',
      )
  }
  const active = new Set([...selected.values()].map((n) => n.id))
  const parts = new Map(map.components.map((p) => [p.id, p]))
  for (const item of decision.components) {
    const unit = selected.get(item.unit)?.id
    if (!unit) continue
    const id = 'component:' + unit + ':@ai:' + digest(item.name)
    parts.set(id, { id, unit, name: item.name, basis: 'architect', architect: true })
    for (const i of item.parts) {
      const part = map.components[i]
      if (!part || groups.has(part.id)) throw Error('Спорное назначение компонента · ' + i)
      groups.set(part.id, id)
    }
    for (const i of item.files) {
      if (!map.files[i] || assignments.has(i)) throw Error('Спорное назначение файла · ' + i)
      assignments.set(i, id)
    }
  }
  for (const [i, file] of map.files.entries()) {
    const target = assignments.get(i) || groups.get(file.part)
    if (!assignments.has(i) && support.has(file.part)) file.support = true
    if (target && !file.support) {
      file.unit = parts.get(target).unit
      file.part = target
    }
    if (!active.has(file.unit)) file.support = true
  }
  const members = Map.groupBy(
    map.files.filter((f) => !f.support),
    (f) => f.part,
  )
  map.components = Array.from(members, ([id, files]) => {
    const part = parts.get(id)
    if (!part) throw Error('Не найден компонент для файла · ' + files[0].file)
    const source = files.find((f) => f.file === part.source?.file) && part.source
    return {
      ...part,
      files: files.map((f) => f.file),
      source: source || { file: files[0].file, line: 1 },
    }
  })
  return issues
}

function attachDecisions(map, selected, { decision, session }) {
  const seen = new Set()
  for (const number of decision.http) {
    const candidate = session.routes[number]
    if (!candidate || !session.catalog.http[number]?.[2][1])
      throw Error('Недоступный маршрут ИИ · ' + number)
    const key = JSON.stringify(candidate.source)
    if (seen.has(key)) throw Error('Два обработчика для одной строки · ' + candidate.source.file)
    seen.add(key)
    attachRoute(map, candidate)
  }
  const files = new Map(map.files.map((f) => [f.file, f]))
  for (const item of decision.links) {
    const source = session.seen.get(item.from)
    const resource = item.to.startsWith('unit:') && selected.get(Number(item.to.slice(5)))
    if (resource && !['external', 'database', 'queue', 'cache'].includes(resource.kind)) {
      throw Error('Для связи процессов нужны две строки кода.')
    }
    const target = resource ? resource.source : session.seen.get(item.to)
    if (!source || !target) throw Error('ИИ указал связь за пределами прочитанных строк.')
    const from = caller(files.get(source.file), source.line)
    const to = resource ? resource.id : caller(files.get(target.file), target.line)
    if (from === to || map.links.some((l) => l.from === from && l.to === to)) continue
    map.links.push({
      from,
      to,
      source,
      target,
      type: 'CALLS',
      action: item.action,
      architect: true,
      inferred: true,
    })
  }
}

function filterLinks(map, design) {
  const owners = new Map(map.units.map((n) => [n.id, { unit: n.id, support: n.support }]))
  for (const f of map.files) {
    owners.set(f.id, f)
    for (const method of f.methods) owners.set(method.id, f)
  }
  const excluded = new Set(design?.exclusions?.filter((e) => !e.unit).map((e) => e.key))
  for (const link of map.links) {
    const from = owners.get(link.from)
    const to = owners.get(link.to)
    const key = edgeKey({ source: from?.unit, target: to?.unit, label: link.action })
    if (from?.support || to?.support || excluded.has('edge:' + key)) link.support = true
  }
}

export function assemble(map, design, result) {
  const person = design?.c4?.people?.[0]
  map.project = design?.title || map.project
  if (result) {
    const { session, decision } = result
    const selected = selectUnits(map, design, result)
    const issues = assignParts(map, selected, result)
    attachDecisions(map, selected, result)
    map.actor = person || {
      inferred: true,
      name: decision.actor,
      action: decision.action,
      uses: decision.entries.map((i) => selected.get(i)?.id).filter(Boolean),
    }
    map.architect = {
      at: new Date().toISOString(),
      settings: result.settings,
      runs: result.runs,
      summary: decision.summary,
      issues: [...issues, ...decision.issues],
      queries: session.log,
      notes: session.notes,
      locations: session.seen.size,
      http: decision.http.length,
    }
  } else if (design) {
    map.actor = person
    const excluded = new Set(design.exclusions?.filter((e) => !e.unit).map((e) => e.key))
    const names = new Map(design.nodes.map((n) => [n.id, n.name]))
    for (const n of map.units) {
      if (excluded.has('node:' + n.id)) n.support = true
      n.name = names.get(n.id) || n.name
      if (n.uncertain && names.has(n.id)) n.logical = true
    }
    const hidden = new Set(map.units.filter((n) => n.support).map((n) => n.id))
    for (const f of map.files) if (hidden.has(f.unit)) f.support = true
  }
  filterLinks(map, design)
  if (map.architect)
    map.architect.http = map.links.filter((l) => l.architect && l.route && !l.support).length
  map.signature = digest(JSON.stringify([map.signature, design, result?.decision]))
  return rebuildOverview(map)
}
