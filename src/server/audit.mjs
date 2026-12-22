import { createHash } from 'node:crypto'
import { codeIndex, typeUses } from '../diagram/classes.mjs'
import { architectureView, assignedFunctions, indexedModel } from '../diagram/c4.mjs'
import { visibleGraph } from '../shared/exclusions.mjs'
import { edgeKey } from '../shared/graph.mjs'

const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24)
const pair = (from, to) => JSON.stringify([from, to])
const classId = (fn, name) => '@type:' + JSON.stringify([fn.unit, fn.file, name])

function componentProof(context, unit) {
  const { facts, owners, index } = context
  const calls = new Map()
  for (const edge of index.facts.edges) {
    const from = facts.get(edge.source)
    const to = facts.get(edge.target)
    if (from?.unit !== unit && to?.unit !== unit) continue
    const local = (node) => (owners.get(node.id) || owners.get(node.file))?.part
    const endpoint = (node) => (node.unit === unit ? local(node) : node.unit || node.id)
    const label = edge.projection?.label || (edge.type === 'CALLS' && to.name + '()')
    if (!label || !endpoint(from) || !endpoint(to)) continue
    const id = edgeKey({ source: endpoint(from), target: endpoint(to), label })
    if (!calls.has(id)) calls.set(id, [])
    calls.get(id).push(...locations(edge, to))
  }
  return calls
}

function collectParts(context, unit) {
  const { model, functions, owners, add, files } = context
  const scene = architectureView(model, functions, 3, unit)
  const names = new Map(scene.nodes.map((node) => [node.id, node.name]))
  for (const part of scene.nodes.filter((node) => node.inside)) {
    const parent = { unit, part: part.id }
    const paths = [...new Set(part.members.map((fn) => fn.file))].sort()
    for (const fn of part.members) {
      owners.set(fn.id, parent)
      owners.set(fn.file, parent)
    }
    const bases = new Set(paths.map((path) => files.get(path)?.basis))
    const reasons = {
      imports: 'импорты',
      domain: 'предметная область',
      role: 'назначение модуля и имена',
      path: 'каталог',
    }
    const assigned = new Set(part.members.filter((fn) => fn.assigned).map((fn) => fn.file))
    const basis = [...bases].map((key) => reasons[key] || 'файлы проекта')
    if (assigned.size) basis.push('ручное назначение')
    add(3, part.origin || part.id, parent, {
      name: part.name,
      refs: [part.id],
      files: paths,
      origin: part.origin || part.id,
      inferred: true,
      planned: !paths.length,
      shape: hash(paths),
      reason: 'Группировка · ' + basis.join(', '),
      proof: paths.map((file) => ({
        file,
        line: 1,
        role: assigned.has(file) ? 'Назначено вручную' : 'Состав',
      })),
    })
  }
  const calls = componentProof(context, unit)
  for (const edge of scene.edges) {
    const { source, target, label } = edge
    const id = edgeKey(edge)
    const proof = calls.get(id) || []
    add(
      3,
      id,
      { unit, part: source },
      {
        refs: [id],
        link: true,
        planned: !proof.length,
        peer: { unit, part: target },
        name: names.get(source) + ' → ' + names.get(target) + ' · ' + label,
        proof,
        reason: proof.length ? 'Переход между компонентами' : 'Связь задана в модели',
      },
    )
  }
}

function inventory(index, saved, moves) {
  const source = visibleGraph(index.sourceModel, saved.exclusions)
  const model = indexedModel(saved, source)
  const owners = new Map()
  const rows = new Map()
  function add(level, identity, parent, item) {
    const key = hash([level, parent.unit, identity])
    const previous = rows.get(key)
    if (previous) previous.proof.push(...item.proof)
    else rows.set(key, { key, level, ...parent, ...item })
  }
  const functions = assignedFunctions(index.functions, moves)
  const groups = Map.groupBy(functions, (fn) => fn.unit)
  const files = new Map(index.files.map((file) => [file.file, file]))
  const projections = index.facts.edges.filter((edge) => edge.projection)
  const links = Map.groupBy(projections, (edge) => edgeKey(edge.projection))
  const facts = new Map(index.facts.nodes.map((item) => [item.id, item]))
  const names = new Map(model.nodes.map((node) => [node.id, node.name]))
  const active = new Set(source.nodes.map((node) => node.id))
  const savedUnits = new Set(saved.nodes.map((node) => node.id))
  const savedLinks = new Set(saved.edges.map(edgeKey))
  for (const { id: unit, name, kind } of model.nodes) {
    const members = groups.get(unit) || []
    const resource = facts.get(unit)?.type === 'RESOURCE'
    const uses = projections.filter((edge) => edge.source === unit || edge.target === unit)
    const paths = [...new Set(members.map((fn) => fn.file))]
    const proof = paths.map((file) => ({ file, line: 1, role: 'Файл' }))
    add(
      2,
      unit,
      { unit },
      {
        name,
        refs: [unit],
        shape: kind,
        planned: !active.has(unit),
        discovered: !savedUnits.has(unit),
        inferred: resource && !facts.get(unit).identified,
        reason: resource ? 'Обращения к ресурсу' : 'Файлы контейнера',
        proof: proof.concat(uses.flatMap((e) => locations(e))),
      },
    )
    if (!members.length && !saved.c4?.components.some((part) => part.unit === unit)) continue
    collectParts({ model, functions, owners, add, files, facts, index }, unit)
  }
  for (const edge of model.edges) {
    const id = edgeKey(edge)
    const matches = links.get(id) || []
    add(
      2,
      id,
      { unit: edge.source },
      {
        refs: [id],
        link: true,
        peer: { unit: edge.target },
        planned: !matches.length,
        discovered: !savedLinks.has(id),
        name: names.get(edge.source) + ' → ' + names.get(edge.target) + ' · ' + edge.label,
        reason: matches.length ? 'Взаимодействие в исходниках' : 'Связь задана в модели',
        proof: matches.flatMap((item) => locations(item, facts.get(item.target))),
      },
    )
  }
  collectCode({ index, owners, add })
  collectExtras(index, saved, owners, rows, add)
  return rows
}

function collectExtras(index, saved, owners, rows, add) {
  const functions = Map.groupBy(index.functions, (fn) => fn.file)
  for (const { type, file, line, candidates } of index.facts.unresolved) {
    const parent = owners.get(file)
    if (!parent) continue
    const symbols = functions.get(file) || []
    const fn = symbols.find((item) => !item.module && item.line <= line && item.end >= line)
    const owner = fn || symbols[0]
    add(4, [type, file, line], parent, {
      name: type + ' · ' + file.split('/').pop(),
      refs: fn ? [fn.id] : [],
      unknown: true,
      group: owner && classId(owner, owner.typeName),
      reason: candidates ? 'Возможных адресатов · ' + candidates : 'Адресат не найден',
      proof: [{ file, line, role: type }],
    })
  }
  for (const plan of saved.plans || []) {
    const part = [...rows.values()].find((row) => {
      if (!row.origin) return false
      const scope = row.unit + '/' + row.origin
      return plan.scope === scope || plan.scope.startsWith(scope + '/')
    })
    if (!part) continue
    for (const item of [...plan.nodes, ...plan.edges]) {
      const id = item.id ? '@plan:' + item.id : pair(item.source, item.target)
      add(
        4,
        [plan.scope, id],
        { unit: part.unit, part: part.part },
        {
          name: item.name || item.label || 'Связь в плане',
          refs: [id],
          planned: true,
          reason: 'План C4',
          proof: [],
        },
      )
    }
  }
}

function verdict(current, before, approved) {
  if (current?.unknown) return 'unknown'
  if (!current) return 'conflict'
  if (before && current.shape !== before.shape) return 'conflict'
  if (before && !before.planned && current.planned) return 'conflict'
  if (current.planned) return 'planned'
  if (!approved && current.discovered) return 'new'
  if (approved && !before) return 'new'
  if (current.inferred) return 'inferred'
  return current.proof.length ? 'code' : 'unknown'
}

function compare(rows, state) {
  const baseline = new Map(state.baseline?.map((row) => [row.key, row]))
  const keys = new Set([...rows.keys(), ...baseline.keys()])
  return [...keys].map((key) => {
    const before = baseline.get(key)
    const current = rows.get(key)
    const row = current || { ...before, proof: [], missing: true, reason: 'Больше нет в индексе' }
    let status = verdict(current, before, !!state.baseline)
    const previous = state.decisions[key]
    const stamp = hash([status, row.shape, row.missing, row.planned])
    const decision = previous?.stamp === stamp ? previous.action : undefined
    if (decision === 'keep') status = 'conflict'
    if (decision === 'confirm') status = 'confirmed'
    if (decision === 'allow' || decision === 'reject') status = 'allowed'
    return {
      ...row,
      before: status === 'conflict' ? before : undefined,
      status,
      stamp,
      decision,
    }
  })
}

function snapshot(row) {
  const { proof, status, stamp, decision, before, reason, ...item } = row
  return item
}

function decide(state, rows, body) {
  const { key, action, file } = body
  const row = rows.find((item) => item.key === key)
  if (!row) throw Error('Элемент изменился. Обновите проверку.')
  if (action === 'move') {
    if (!row.files?.includes(file) || row.missing) throw Error('Файл недоступен')
    state.moves = state.moves.filter((move) => move.file !== file)
    if (body.target !== 'auto') {
      const target = rows.find((r) => r.key === body.target && r.unit === row.unit && !r.missing)
      const title = String(body.title || '').trim()
      if (!target?.origin && !/^[^/\\\x00-\x1f]{1,64}$/.test(title))
        throw Error('Укажите компонент')
      const origin = target?.origin || '@part:domain/' + title
      state.moves.push({ unit: row.unit, file, origin })
    }
    return
  }
  if (action === 'accept' && state.baseline && !row.unknown) {
    state.baseline = state.baseline.filter((entry) => entry.key !== key)
    if (!row.missing) state.baseline.push(snapshot(row))
    state.revision++
    delete state.decisions[key]
  } else if (action === 'reset') {
    delete state.decisions[key]
  } else if (['confirm', 'allow', 'keep', 'reject'].includes(action)) {
    if (action === 'confirm' && row.status !== 'inferred') throw Error('Нет предположения')
    state.decisions[key] = { action, stamp: row.stamp }
  } else throw Error('Действие недоступно')
}

export function auditProject(index, saved, text, body, write) {
  const state = text ? JSON.parse(text) : { moves: [], decisions: {}, revision: 0 }
  let items = inventory(index, saved, state.moves)
  let rows = compare(items, state)
  const token = () => hash([index.version, saved, state])
  if (body.action) {
    if (body.token !== token()) throw Error('Схема изменилась. Обновите проверку.')
    if (body.action === 'approve' || body.action === 'accept') {
      if (index.errors.length || index.facts.levels.issues.length) {
        throw Error('Устраните ошибки анализа проекта перед утверждением')
      }
    }
    if (body.action === 'approve') {
      state.baseline = [...items.values()].filter((row) => !row.unknown).map(snapshot)
      state.revision++
    } else decide(state, rows, body)
    if (['approve', 'accept'].includes(body.action)) state.date = new Date().toISOString()
    write(JSON.stringify(state))
    if (body.action === 'move') items = inventory(index, saved, state.moves)
    rows = compare(items, state)
  }
  const { revision, date, moves } = state
  return { revision, date, moves, rows, token: token(), version: index.version }
}

function locations(edge, target) {
  const proof = [{ file: edge.file, line: edge.line, role: edge.type }]
  const registration = edge.registrationSource
  if (registration) proof.push({ ...registration, role: 'Регистрация DI' })
  if (edge.connectionFile) {
    proof.push({ file: edge.connectionFile, line: edge.connectionLine, role: 'Подключение' })
  }
  if (target?.file) {
    proof.push({ file: target.file, line: edge.entryLine || target.line, role: 'Назначение' })
  }
  return proof
}

function collectCode({ index, owners, add }) {
  const symbols = new Map()
  for (const type of index.facts.nodes.filter((node) => node.type === 'TYPE')) {
    const parent = owners.get(type.file)
    if (!parent) continue
    const id = classId(type, type.name)
    add(4, id, parent, {
      name: type.name,
      refs: [id],
      reason: type.kind + ' объявлен в коде',
      proof: [{ file: type.file, line: type.line, role: 'Объявление' }],
    })
  }
  for (const fn of index.functions) {
    const parent = owners.get(fn.id)
    if (!parent) continue
    const key = hash([fn.unit, fn.file, fn.typeName, fn.name, fn.params])
    const group = classId(fn, fn.typeName)
    const name = [fn.typeName, fn.name].filter(Boolean).join('.')
    symbols.set(fn.id, { parent, group, key, name, fn })
    add(4, key, parent, {
      name,
      refs: [fn.id, group],
      group,
      reason: fn.module ? 'Файл модуля' : 'Объявление в исходнике',
      proof: [{ file: fn.file, line: fn.line, role: 'Определение' }],
    })
  }
  const connected = new Set()
  const nodes = new Map(index.facts.nodes.map((node) => [node.id, node]))
  for (const edge of index.facts.edges) {
    if (edge.type === 'MEMBER_OF') continue
    const projection = edge.projection
    const from = symbols.get(edge.source)
    const to = symbols.get(edge.target)
    if (!from || !to) {
      if (!projection) continue
      const local = from || to
      const file = nodes.get(edge.source)
      const parent = local?.parent || owners.get(file.file)
      if (!parent) continue
      const group = local?.group || classId(file)
      const source = to ? projection.source : group
      const target = to ? group : projection.target
      const peer = nodes.get(to ? source : target)
      add(4, [local?.key || file.id, edgeKey(projection)], parent, {
        refs: [pair(source, target)],
        link: true,
        group: source,
        destination: target,
        name: [local?.name || file.file, projection.label, peer?.name].join(' · '),
        reason: edge.type,
        proof: locations(edge, nodes.get(edge.target)),
      })
      continue
    }
    connected.add(pair(from.group, to.group))
    const refs = [pair(edge.source, edge.target), pair(from.group, to.group)]
    add(4, [from.key, to.key, edge.type], from.parent, {
      refs,
      link: true,
      peer: to.parent,
      group: from.group,
      destination: to.group,
      name: from.name + ' → ' + to.name,
      reason: edge.registrationSource ? 'Реализация определена по регистрации DI' : edge.type,
      proof: locations(edge, to.fn),
    })
  }
  const { classes } = codeIndex(index.functions)
  typeUses(classes, (from, to) => {
    const id = pair(from.id, to.id)
    const parent = owners.get(from.file)
    const peer = owners.get(to.file)
    if (connected.has(id) || !parent || !peer) return
    add(4, id, parent, {
      refs: [id],
      link: true,
      inferred: true,
      group: from.id,
      destination: to.id,
      peer,
      name: from.name + ' → ' + to.name,
      reason: 'Совпадение имени типа без вызова метода',
      proof: [from, to].map(({ file, line }) => ({
        file,
        line: line || 1,
        role: 'Объявление типа',
      })),
    })
  })
}
