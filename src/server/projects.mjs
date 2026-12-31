import { mkdir, readFile, writeFile, stat, realpath } from 'node:fs/promises'
import { existsSync, readFileSync, renameSync, watch, writeFileSync } from 'node:fs'
import {
  recordChanges,
  changeNote,
  declareChange,
  explainChange,
  reviewedLines,
  editorPosition,
} from './changes.mjs'
import { join, isAbsolute, basename, dirname } from 'node:path'
import { homedir } from 'node:os'
import { studioPath } from './paths.mjs'
import { listProjects, parseSnapshot, projectDetails, readPreview } from './project-library.mjs'
import { architectureChanged } from './architecture-events.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { scan, digest } from './repository.mjs'
import { compareArchitecture, fingerprints, reviewedView } from './review.mjs'
import {
  componentPlan,
  componentScope,
  legacyKeys,
  manualPlan,
  plannedClass,
  systemBoundaryId,
} from './plan-layer.mjs'
import {
  buildHierarchy,
  contextSystem,
  hierarchyView,
  needsCatalog,
  resetViews,
  searchHierarchy,
  upgradeCatalog,
} from './hierarchy.mjs'
import { areasFor } from './table-areas.mjs'
import { evidencePacket, interpret } from './architecture-ai.mjs'
import { investigate } from './architect/index.mjs'
import { explainSelection, sourceRange } from './architect/explain.mjs'
import { assemble } from './architect/model.mjs'
import { discuss } from './discussion.mjs'
import { readJourneys, changeJourneys, suggestJourneys, journeyComponents } from './journeys.mjs'
import { simulate } from './trial.mjs'
import { withObservations } from './facts.mjs'
import { reviewModel } from './levels.mjs'
import { auditProject } from './audit.mjs'
import { mergeAnalysis } from './analysis.mjs'
import { rememberRemoval, visibleGraph } from '../shared/exclusions.mjs'
import { edgeKey } from '../shared/graph.mjs'
import { retainScenarios, validate } from '../shared/model.mjs'
import { followNotes } from './follow.mjs'
import { overview, readFrames, record, testManifest } from './recordings.mjs'
import { debugPlan } from './suites.mjs'
import { watchTerminal } from './terminal.mjs'
import { configureWatch, schedule, sourceChanged, tick, watchStatus } from './watch.mjs'
import { pretty } from '../shared/scaffold.mjs'
import { formats, generateFiles } from '../shared/templates.mjs'

const defaultStore = studioPath('.studio-data/projects')
const db = process.env.STUDIO_PROJECTS || defaultStore
const projects = new Map()
const opening = new Map()
const exec = promisify(execFile)

export async function pickFolder() {
  if (process.platform !== 'darwin') throw Error('Введите полный путь к папке')
  try {
    return {
      folder: (
        await exec('/usr/bin/osascript', [
          '-e',
          'POSIX path of (choose folder with prompt "Выберите папку проекта для Контура")',
        ])
      ).stdout.trim(),
    }
  } catch (e) {
    if (e.stderr?.includes('-128')) return {}
    throw Error('Не удалось открыть Finder. Введите путь вручную.')
  }
}
export async function refresh(p, force = false, progress) {
  const scanInterval = p.watch ? 2000 : 5000
  if (!force && p.index && Date.now() - p.at < scanInterval) return p.index
  // Ручному запуску нужен собственный обход, даже если индекс сейчас обновляет фоновый опрос.
  while (progress && p.pending) await p.pending
  const revision = p.revision
  p.pending ??= scan(p.root, progress ? undefined : p.index, progress)
    .then((index) => {
      const unchanged =
        progress &&
        p.index?.version === index.version &&
        !p.index.errors.length &&
        !index.errors.length &&
        p.index.entries.size === index.entries.size &&
        [...index.entries].every(([file, entry]) => p.index.entries.get(file)?.text === entry.text)
      if (unchanged) {
        p.at = revision === p.revision ? Date.now() : 0
        return p.index
      }
      if (p.index !== index) {
        p.hierarchy = null
        recordChanges(p, index)
        // Результат генерации попадает в индекс, но не подменяет исходную схему следующих этапов.
        const generated = index.files.some((entry) => entry.file.startsWith('kontur-generated/'))
        const staged = generated && existsSync(join(dirname(p.file), 'code-steps.json'))
        prepareModel(p.file, index, staged || !!readAccepted(p))
        if (p.watch && sourceChanged(p.index, index)) schedule(p)
        p.runs = []
        p.observed = new Map()
        p.frame = null
        p.peer?.write(JSON.stringify({ testing: testManifest(index) }) + '\n')
      }
      p.index = index
      p.at = revision === p.revision ? Date.now() : 0
      return index
    })
    .finally(() => {
      p.pending = null
    })
  return p.pending
}
async function writeNew(path, text) {
  try {
    await writeFile(path, text, { flag: 'wx', mode: 0o600 })
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

function replaceSnapshot(file, text) {
  const temporary = file + '.analysis-' + process.pid
  writeFileSync(temporary, text, { mode: 0o600 })
  renameSync(temporary, file)
  architectureChanged(file)
}

function cachedText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

function prepareModel(file, index, frozen = false) {
  const next = pretty(index.model)
  const directory = dirname(file)
  const baseline = join(directory, 'last-analysis.json')
  const previous = cachedText(baseline)
  const saved = cachedText(file)
  const imported = !previous && index.previousImport && saved === pretty(index.previousImport)
  const manual = saved !== undefined && saved !== previous && saved !== next && !imported
  if (frozen && saved && previous) {
    index.baseline = validate(JSON.parse(previous))
    index.manual = manual
    return
  }

  if (imported && saved !== next) {
    const backup = join(directory, 'before-profile.json')
    if (cachedText(backup) === undefined) replaceSnapshot(backup, saved)
  }
  if (!manual && saved !== next) replaceSnapshot(file, next)
  index.baseline = index.model
  if (manual && previous) {
    try {
      index.baseline = validate(JSON.parse(previous))
    } catch {
      // Заменяем только повреждённый снимок, рабочую схему оставляем на месте.
      replaceSnapshot(baseline, next)
    }
  }
  if ((!manual || !previous) && previous !== next) replaceSnapshot(baseline, next)
  index.manual = manual
}

function refreshPreview(file, index) {
  const saved = validate(JSON.parse(readFileSync(file, 'utf8')))
  const base = index.baseline
  const exclusions = saved.exclusions ?? rememberRemoval(saved, base, saved)
  const proposed = visibleGraph(index.sourceModel, exclusions)
  const result = mergeAnalysis(saved, structuredClone(proposed), base)
  const previous = new Set(base.nodes.map((node) => node.id))
  const active = new Set(proposed.nodes.map((node) => node.id))
  const indexed = new Set(base.edges.map(edgeKey))
  const referenced = new Set(
    (saved.scenarios || []).flatMap((s) => s.steps.flatMap((t) => [t.source, t.target])),
  )
  for (const part of saved.c4?.components || []) referenced.add(part.unit)
  for (const person of saved.c4?.people || []) for (const id of person.uses) referenced.add(id)
  result.nodes = result.nodes.filter(
    ({ id }) => active.has(id) || !previous.has(id) || referenced.has(id),
  )
  const ids = new Set(result.nodes.map((node) => node.id))
  const manual = saved.edges.filter((edge) => {
    return ids.has(edge.source) && ids.has(edge.target) && !indexed.has(edgeKey(edge))
  })
  const manualKeys = new Set(manual.map(edgeKey))
  result.edges = [...manual, ...proposed.edges.filter((edge) => !manualKeys.has(edgeKey(edge)))]
  if (exclusions.length) result.exclusions = exclusions
  return validate(retainScenarios({ ...result, title: proposed.title }))
}

async function projectRoot(folder) {
  const path = String(folder || '')
    .trim()
    .replace(/^~\//, homedir() + '/')
  if (!isAbsolute(path)) throw Error('Укажите полный путь к папке проекта')
  const root = await realpath(path).catch(() => null)
  if (!root || !(await stat(root)).isDirectory()) throw Error('Папка не найдена или недоступна')
  if (
    root === homedir() ||
    dirname(root) === '/' ||
    /^\/(System|Library|Applications|private\/var|Users)$/.test(root)
  )
    throw Error('Выберите отдельную папку проекта')
  return root
}

export async function projectLibrary(folder) {
  if (folder === undefined) return listProjects(db)
  const root = await projectRoot(folder)
  return projectDetails(db, root)
}

export async function openProject(folder, progress) {
  const root = await projectRoot(folder)
  const id = digest(root)
  const pending = opening.get(id)
  if (pending) return pending

  const task = loadProject(root, id, progress)
  opening.set(id, task)
  try {
    return await task
  } finally {
    opening.delete(id)
  }
}

async function loadProject(root, id, progress) {
  const dir = join(db, id)
  const p = projects.get(id) || { root, id, file: join(dir, 'architecture.json') }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const accepted = readAccepted(p)
  if (accepted && cachedText(p.file)) {
    projects.set(id, p)
    return { id, root, name: basename(root), count: accepted.files.length, restored: true }
  }
  const index = await refresh(p, true, progress)
  await writeNew(join(dir, 'root.json'), JSON.stringify(root))
  projects.set(id, p)
  return { id, root, name: basename(root), count: index.files.length }
}
export async function byId(id, lazy = false) {
  if (!/^[a-f0-9]{20}$/.test(id)) throw Error('Неизвестный проект')
  if (!projects.has(id)) {
    const folder = JSON.parse(
      await readFile(join(db, id, 'root.json'), 'utf8').catch(() => {
        throw Error('Откройте папку заново')
      }),
    )
    if (digest(folder) !== id || (await realpath(folder).catch(() => null)) !== folder)
      throw Error('Папка перемещена. Выберите проект заново.')
    await openProject(folder)
  }
  const p = projects.get(id)
  if (!lazy && !p.index) await refresh(p)
  return p
}
export async function openEditor(p, { folder, file, id, line }) {
  const fn = id && p.index.functions.find((f) => f.id === id),
    name = fn?.file || file,
    path = name && join(p.root, name)
  if (!folder && (!p.index.entries.has(name) || (await realpath(path)) !== path))
    throw Error('Обновите список файлов проекта')
  const bin =
      process.platform === 'darwin'
        ? '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
        : 'code',
    at = Number.isSafeInteger(line) && line > 0 ? line : fn?.line || 1
  await exec(bin, folder ? ['--new-window', p.root] : ['--goto', path + ':' + at])
  return { ok: true }
}
function stopRecording(project) {
  for (const run of project.runs ?? []) {
    const independent = ['terminal', 'watch'].includes(run.origin)
    if (run.status === 'running' && !independent) run.status = 'stopped'
  }
}

export async function projectEditor(body, res, send) {
  if (body.probe) {
    const project = projects.get(body.probe)
    const open = Boolean(project?.viewTimer)
    return send({ available: open && !project.peer })
  }
  const p = projects.get(digest(String(body.root)))
  if (!p || p.root !== body.root) throw Error('Сначала откройте эту папку в Контуре')
  if (body.subscribe) {
    if (body.automatic && (p.peer || !p.viewTimer)) {
      return send({ available: false }, 409)
    }
    stopRecording(p)
    p.peer?.end()
    p.peer = res
    p.automatic = body.automatic
    p.channel = body.channel
    p.frame = null
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
    res.flushHeaders()
    res.write(JSON.stringify({ testing: testManifest(p.index) }) + '\n')
    res.on('close', () => {
      if (p.peer === res) {
        p.peer = null
        stopRecording(p)
        p.frame = null
        p.focus = null
      }
    })
    return
  }
  if (!p.peer || !body.channel || body.channel !== p.channel) throw Error('Соединение устарело')
  if (body.prepareTests) {
    const index = await refresh(p, true)
    const manifest = testManifest(index)
    manifest.endpoint = p.terminal?.server.address()
    if (body.testFile) manifest.plan = debugPlan(index, body.testFile)
    return send(manifest)
  }
  if (body.run) {
    record(p, body.run)
    return send({ ok: true })
  }
  const { file, line, frame } = body,
    valid = p.index.entries.has(file) && Number.isSafeInteger(line) && line > 0
  if (valid) p.focus = editorPosition(p.index, file, line)
  if (frame && valid) {
    const id = frame.session
    const step = record(p, {
      id,
      kind: 'debug',
      version: p.index.version,
      start: frame.title || 'Отладка VS Code',
      frames: [{ ...frame, file, line }],
    })
    const run = p.runs.find((item) => item.id === id)
    p.frame = {
      ...frame,
      file,
      line,
      before: run?.frames[step?.previous]?.values ?? {},
      previous: step?.caller?.file,
      at: Date.now(),
      waiting: false,
    }
    p.notice = ''
  } else if (body.notice || frame) {
    p.frame = null
    p.notice = frame ? 'Остановка вне файлов проекта' : body.notice
  }
  send({ ok: true })
}
async function createComponent(project, { language, file, preview }) {
  if (!Object.hasOwn(formats, language) || !file?.startsWith('components/')) {
    throw Error('Выберите файл компонента')
  }
  const model = JSON.parse(await readFile(project.file, 'utf8'))
  const source = generateFiles(model, language)[file]
  if (!source || preview !== source) throw Error('Схема изменилась. Проверьте код ещё раз.')

  const directory = join(project.root, 'kontur-generated')
  if ((await realpath(project.root)) !== project.root) throw Error('Папка проекта перемещена')
  await mkdir(directory, { recursive: true })
  if ((await realpath(directory)) !== directory) throw Error('Нужна обычная папка без ссылок')
  await writeFile(join(directory, basename(file)), source, { flag: 'wx' }).catch((error) => {
    if (error.code === 'EEXIST')
      throw Error('Файл уже есть. Его содержимое сохранено без изменений.')
    throw error
  })
  await refresh(project, true)
  schedule(project, 'Генерация кода')
  return { file: 'kontur-generated/' + basename(file) }
}

function revealStep(project, { id, index }) {
  if (!project.peer || project.frame) return { sent: false }
  const run = project.runs.find((item) => item.id === id)
  const step = Number.isSafeInteger(index) && run?.frames[index]
  const text = project.index.entries.get(step?.file)?.text.split('\n')[step.line - 1]
  if (text === undefined) return { sent: false }
  const reveal = { file: step.file, line: step.line, text }
  project.peer.write(JSON.stringify({ reveal }) + '\n')
  return { sent: true }
}

function observeFiles(project) {
  try {
    const observer = watch(project.root, { recursive: true, persistent: false }, (_, file) => {
      if (!file || /(^|\/)(\.|node_modules\/|target\/|build\/|dist\/)/.test(file)) return
      clearTimeout(project.rescan)
      project.rescan = setTimeout(() => {
        project.revision = (project.revision || 0) + 1
        project.at = 0
      }, 90).unref()
    })
    observer.on('error', () => observer.close())
    return observer
  } catch {
    // На дисках без уведомлений продолжает работать периодическое сканирование.
  }
}

function keepProjectOpen(project) {
  if (project.viewTimer) {
    project.viewTimer.refresh()
    return
  }
  const observer = observeFiles(project)
  project.viewTimer = setTimeout(() => {
    observer?.close()
    clearTimeout(project.rescan)
    delete project.viewTimer
    configureWatch(project, { action: 'stop' })
    if (project.automatic) project.peer?.end()
  }, 90000).unref()
}

function terminalOnline(project) {
  if (process.env.STUDIO_PROJECTS || Number(process.env.PORT || 4317) !== 4317) return false
  try {
    return watchTerminal(project, refresh)
  } catch {
    return false
  }
}

function liveSymbol(fn) {
  if (!fn.module && fn.source.length < 4096) return fn
  return { ...fn, source: '', deferred: true }
}

function hierarchyFile(p) {
  return join(dirname(p.file), 'architecture-index.json')
}

function readAccepted(p) {
  if (p.accepted !== undefined) return p.accepted
  const path = hierarchyFile(p)
  const saved = cachedText(path)
  p.accepted = null
  if (saved) {
    try {
      p.accepted = parseSnapshot(saved)
      p.snapshotRevision = digest(saved)
    } catch {
      replaceSnapshot(join(dirname(path), 'damaged-architecture-index.json'), saved)
    }
  }
  return p.accepted
}

function writeAccepted(p, map) {
  const text = JSON.stringify(map)
  replaceSnapshot(hierarchyFile(p), text)
  p.snapshotRevision = digest(text)
  architectureChanged(p.file)
}

function saveAccepted(p, map) {
  writeAccepted(p, map)
  if (p.accepted?.signature !== map.signature) p.originals?.clear()
  p.accepted = map
  p.diff = null
}

function designHash(model) {
  // План накладывается на принятую схему отдельно от разбора кода.
  const { plans, ...design } = JSON.parse(model)
  return digest(pretty(design))
}

function restorePreview(p, index, hash) {
  if (!p.accepted || index.errors.length) return
  const map = readPreview(dirname(p.file), p.snapshotRevision)
  if (map?.version === index.version && map.designHash === hash) return map
}

function loadHierarchy(p, index) {
  const model = cachedText(p.file)
  const cached = !!p.hierarchy && p.hierarchyIndex === index.version
  let accepted = readAccepted(p)
  if (cached && p.architecture === model) return p.hierarchy
  if (accepted?.version === index.version && !index.errors.length && needsCatalog(accepted)) {
    accepted = upgradeCatalog(index, accepted)
    saveAccepted(p, accepted)
  }
  const hash = designHash(model)
  const sameBuild = accepted?.version === index.version && accepted.designHash === hash
  const pending = !sameBuild && restorePreview(p, index, hash)
  let map = sameBuild ? accepted : pending
  if (!map) map = buildHierarchy(index)
  const manual = validate(JSON.parse(model))
  const legacyPath = join(dirname(p.file), 'previous-model-keys.json')
  const previousKeys = cachedText(legacyPath)
  const legacy = previousKeys ? JSON.parse(previousKeys) : legacyKeys(manual)
  if (!previousKeys) replaceSnapshot(legacyPath, JSON.stringify(legacy))
  function withPlan(target) {
    const plan = manualPlan(manual, index.baseline, legacy, target)
    if (JSON.stringify(plan) === JSON.stringify(target.plan)) return target
    return { ...target, plan }
  }
  map = withPlan(map)
  if (!sameBuild && !pending) fingerprints(map, index)
  // Миграция прежнего индекса допустима только для той же ревизии исходников.
  if (!accepted || (!accepted.checks && accepted.version === index.version)) {
    if (accepted?.signature === map.signature) map.analyses = accepted.analyses
    saveAccepted(p, map)
  } else {
    const previous = withPlan(accepted)
    const diff = compareArchitecture(previous, map, model)
    if (previous !== accepted) saveAccepted(p, previous)
    p.diff = diff
    if (!diff) map = previous
  }
  p.architecture = model
  p.hierarchyIndex = index.version
  p.hierarchy = map
  return map
}

function componentPresentation(map, body, scope) {
  const context = map.plan?.details.find((plan) => plan.scope === '@canvas:@context')
  const requested = new Set(context?.showComponents)
  const systems = [...requested].map((id) => '@plan:' + id)
  const ready = systems.filter((id) => contextSystem(map, componentScope(id)))
  const key = ready.join(',')
  const current = { scope, expanded: body.expanded, key }
  const syncing = body.action === 'restore' || body.action === 'sync'
  const active = ready.find((id) => scope === id || scope === componentScope(id))
  const eligible = !scope || scope === '@context' || active

  // После первого показа решения о сворачивании остаются за пользователем.
  if (!key || key === body.presented) return current
  if (!syncing || !eligible || body.snapshot === 'preview') return current

  const expanded = new Set(body.expanded)
  for (const id of ready) {
    expanded.add(systemBoundaryId(id))
    expanded.add(id)
  }
  return { scope: componentScope(active || ready[0]), expanded: [...expanded], key }
}

function snapshotView(p, body, scope, working) {
  const base = p.accepted
  const presentation = componentPresentation(base, body, scope)
  scope = presentation.scope
  const before = syncView(base, scope, body.trail, presentation.expanded)
  const preview = body.snapshot === 'preview' && !!p.diff
  const after = preview ? syncView(working, scope, body.trail, body.expanded) : before
  // При удалении открытой области остаёмся в ней до явного подтверждения.
  const empty = (view) => ({ ...view, nodes: [], links: [], analysis: undefined })
  const removed = preview && before.scope === scope && after.scope !== scope
  const left = preview && before.scope !== after.scope && !removed ? empty(after) : before
  const right = removed
    ? { ...empty(before), signature: working.signature, version: working.version }
    : after
  return {
    ...reviewedView(left, right, p.diff, preview),
    presented: presentation.key,
    path: hierarchyFile(p),
    liveVersion: p.index?.version,
    acceptedVersion: base.signature,
    workingSignature: working?.signature,
    architect: (preview ? working : base).architect,
    builder: (preview ? working : base).builder || 'local',
    depth: (preview ? working : base).depth,
  }
}

async function acceptChanges(p, body, index, signal) {
  const stale = 'Код или схема изменились. Посмотрите свежие изменения перед подтверждением.'
  if (!p.diff || p.diff.review.token !== body.token) throw Error(stale)
  if (index.errors.length)
    throw Error('Не все файлы доступны для разбора. Проверьте ошибки индекса и повторите проверку.')
  const candidate = p.hierarchy
  const base = p.accepted
  const revision = p.revision
  const current = await refresh(p, true)
  signal?.throwIfAborted()
  if (
    index !== current ||
    p.revision !== revision ||
    p.hierarchy !== candidate ||
    p.accepted !== base ||
    cachedText(p.file) !== p.architecture ||
    p.diff?.review.token !== body.token
  )
    throw Error(stale)
  saveAccepted(p, candidate)
  if (!index.manual) prepareModel(p.file, index)
}

function syncView(map, scope, trail = [], expanded = []) {
  if (plannedClass(map, scope) || contextSystem(map, scope)) {
    return hierarchyView(map, scope, expanded)
  }
  const valid = new Set([
    '@context',
    '',
    '@support',
    ...map.units.filter((n) => !n.support).map((n) => n.id),
    ...map.components.filter((c) => c.source).map((c) => c.id),
    ...areasFor(map).map((g) => g.id),
  ])
  for (const n of map.plan?.nodes || []) valid.add(n.id)
  for (const c of map.plan?.components || [])
    valid.add('component:' + c.unit + ':' + (c.origin || c.id))
  for (const f of map.files) {
    valid.add(f.id)
    for (const t of f.types) valid.add(t.id)
  }
  const target = [scope, ...trail.slice(-7).reverse(), '@context'].find((id) => valid.has(id))
  return hierarchyView(map, target, expanded)
}

function inventory(map) {
  return map.files.map((f) => ({
    file: f.file,
    id: f.id,
    expandable: !!(f.methods.length || f.types.length),
  }))
}

function destinations(map, level) {
  const units = new Map(map.units.filter((n) => !n.support).map((n) => [n.id, n.name]))
  const components = map.components.filter((n) => n.source && units.has(n.unit))
  if (level === 'C3') {
    const counts = Map.groupBy(components, (n) => n.unit)
    const rows = Array.from(counts, ([id, parts]) => ({
      id,
      name: units.get(id),
      count: parts.length,
    }))
    for (const n of map.units)
      if (n.tableCount && !n.support)
        rows.push({ id: n.id, name: n.name, count: n.tableCount, tables: true })
    if (map.context && map.plan) {
      const systems = hierarchyView(map, '@context').nodes
      for (const system of systems) {
        if (!system.contextSystem) continue
        const plan = componentPlan(map, system.id)
        if (!plan) continue
        rows.push({ id: componentScope(system.id), name: system.name, count: plan.nodes.length })
      }
    }
    return rows
  }
  const areas = areasFor(map)
    .filter((g) => units.has(g.database))
    .map((g) => ({
      id: g.id,
      name: g.name,
      parent: units.get(g.database),
      parentId: g.database,
      count: g.tableCount,
      tables: true,
    }))
  return areas.concat(
    components.map((n) => ({
      id: n.id,
      name: n.name,
      parent: units.get(n.unit),
      parentId: n.unit,
      count: n.files.length,
    })),
  )
}

function modelSettings(body) {
  const { engine = '', effort = '' } = body.settings || {}
  if (typeof engine !== 'string' || typeof effort !== 'string') {
    throw Error('Проверьте модель и глубину рассуждения.')
  }
  return { engine, effort }
}

function sameModel(previous, { engine, effort }) {
  return engine === (previous?.engine ?? '') && effort === (previous?.effort ?? '')
}

async function buildProject(p, body, index, working, signal, run, progress) {
  if (!['architect', 'local'].includes(body.builder)) throw Error('Неизвестный режим сборки.')
  if (p.analyzing) throw Error('Архитектура уже строится.')
  if (index.errors.length) throw Error('Проверьте ошибки чтения файлов перед сборкой.')
  const { engine, effort } = modelSettings(body)
  const previousSettings = p.accepted?.architect?.settings
  const sameSettings = sameModel(previousSettings, { engine, effort })
  // Явная проверка проекта всегда запускает выбранный анализ заново.
  const reuse =
    body.connecting &&
    p.accepted?.builder === body.builder &&
    (body.builder === 'local' || sameSettings) &&
    p.accepted.version === index.version &&
    p.accepted.designHash === designHash(p.architecture) &&
    !p.diff
  if (reuse) return { ...snapshotView(p, body, body.scope ?? '', working), restored: true }

  p.analyzing = true
  try {
    const model = p.architecture
    const accepted = p.accepted
    const manual = index.manual || model !== pretty(index.baseline)
    const design = manual ? validate(JSON.parse(model)) : undefined
    const map = buildHierarchy(index)
    const result =
      body.builder === 'architect'
        ? await investigate(index, map, design, signal, progress, run, { engine, effort })
        : undefined
    signal?.throwIfAborted()
    assemble(map, design, result)
    map.plan = working.plan
    map.builder = body.builder
    map.designHash = designHash(model)
    fingerprints(map, index)
    const current = await refresh(p, true)
    signal?.throwIfAborted()
    const changed =
      current !== index ||
      p.hierarchy !== working ||
      p.accepted !== accepted ||
      cachedText(p.file) !== model
    if (changed) throw Error('Проект изменился во время сборки. Запустите проверку заново.')
    map.builtAt = new Date().toISOString()
    if ([1, 2, 3, 4].includes(body.depth)) map.depth = body.depth
    const diff = p.diff && compareArchitecture(accepted, map, model)
    if (!diff) {
      saveAccepted(p, map)
    } else {
      // До подтверждения храним новую сборку отдельно от принятой схемы.
      const preview = { ...map, baseRevision: p.snapshotRevision }
      const path = join(dirname(p.file), 'architecture-preview.json')
      replaceSnapshot(path, JSON.stringify(preview))
      p.diff = diff
    }
    p.hierarchy = map
    return snapshotView(p, { ...body, snapshot: 'preview' }, body.scope ?? '', map)
  } finally {
    p.analyzing = false
  }
}

async function selectionAnswer(p, index, map, body, signal, run) {
  const stale = 'Код или схема изменились. Обновите обзор и выберите блок ещё раз.'
  if (
    body.signature !== map.signature ||
    body.version !== index.version ||
    map.version !== index.version
  )
    throw Error(stale)
  const { scope, selection, file, line, end } = body
  const settings = modelSettings(body)
  const key = digest(
    JSON.stringify([map.signature, map.version, scope, selection, file, line, end, settings]),
  )
  const cache = (p.explanations ??= new Map())
  if (cache.has(key)) return cache.get(key)
  if (body.generate !== true) return {}
  if (p.analyzing) throw Error('Дождитесь завершения анализа проекта.')
  const result = await explainSelection(index, map, body, signal, run, settings)
  signal?.throwIfAborted()
  const current = await refresh(p, true)
  signal?.throwIfAborted()
  const active = body.snapshot === 'accepted' ? p.accepted : p.hierarchy
  if (current !== index || active !== map || p.architecture !== cachedText(p.file))
    throw Error(stale)
  if (cache.size >= 128) cache.delete(cache.keys().next().value)
  cache.set(key, result)
  return result
}

const journeyActions = new Set(['journeys', 'journey-suggest', 'journey-save', 'journey-delete'])

async function handleJourneys(p, index, map, body, signal, run, progress) {
  const file = join(dirname(p.file), 'business-journeys.json')
  const raw = cachedText(file) || ''
  const items = readJourneys(raw)
  const revision = digest(raw)
  const result = {
    revision,
    items,
    signature: map.signature,
    version: index.version,
    components: journeyComponents(map),
    outdated: map.version !== index.version,
  }
  if (body.action === 'journeys') return result
  if (body.revision !== revision)
    throw Error('Сценарии уже изменены. Обновите список перед сохранением.')
  if (
    body.action !== 'journey-delete' &&
    (body.signature !== map.signature ||
      map.version !== index.version ||
      body.version !== index.version)
  )
    throw Error('Обновите схему по коду, чтобы использовать актуальные компоненты.')
  if (body.action === 'journey-suggest') {
    const proposal = await suggestJourneys({
      index,
      map,
      items,
      body,
      settings: modelSettings(body),
      signal,
      run,
      progress,
    })
    const latest = await refresh(p, true)
    signal?.throwIfAborted()
    if (
      latest.version !== index.version ||
      cachedText(p.file) !== p.architecture ||
      (body.snapshot === 'accepted' ? p.accepted : p.hierarchy)?.signature !== map.signature ||
      (cachedText(file) || '') !== raw
    )
      throw Error('За время анализа код, компоненты или сценарии изменились. Повторите запрос.')
    return proposal
  }
  // Чтение ревизии и атомарная запись синхронны, два окна не затирают правки друг друга.
  const next = changeJourneys(items, body, map, index)
  const text = JSON.stringify(next)
  signal?.throwIfAborted()
  replaceSnapshot(file, text)
  return { ...result, items: next, revision: digest(text) }
}

export async function hierarchyRequest(p, body, signal, run, progress) {
  const { action, signature } = body
  if (action === 'explain-selection' && body.generate !== true && !p.explanations?.size) return {}
  const scope = body.scope === '@system' ? '' : (body.scope ?? '')
  const restore =
    action === 'restore' || (action === 'view' && body.snapshot === 'accepted' && !p.index)
  const saved = restore && readAccepted(p)
  const upgrading = saved && needsCatalog(saved)
  if (saved && !upgrading) {
    const result = snapshotView(p, body, scope, p.hierarchy)
    if (!p.hierarchy) result.liveVersion = undefined
    return { ...result, restored: true }
  }
  if (
    (action === 'inventory' || action === 'destinations') &&
    body.snapshot === 'accepted' &&
    readAccepted(p) &&
    p.accepted.signature === signature
  )
    return action === 'inventory' ? inventory(p.accepted) : destinations(p.accepted, body.level)
  const index = await refresh(
    p,
    [
      'refresh',
      'packet',
      'analyze',
      'export',
      'accept',
      'discuss',
      'apply-plan',
      'journey-suggest',
      'journey-save',
    ].includes(action),
    upgrading || (body.connecting && p.index) ? undefined : progress,
  )
  signal?.throwIfAborted()
  if (action === 'changes') return { version: index.version, changes: p.changes || [] }
  if (action === 'note') return changeNote(p, body.id)
  if (action === 'agent-note') return declareChange(p, body.note)
  if (action === 'file-notes') {
    if (!index.entries.has(body.file)) throw Error('Файл недоступен')
    const notes = await followNotes(p, body.file)
    signal?.throwIfAborted()
    if (index !== p.index) throw Error('Файл изменился. Откройте подсказки ещё раз.')
    for (const row of p.changes || [])
      if (row.version === index.version && row.file === body.file && row.note?.source === 'cli')
        notes[row.note.line] = row.note
    return Object.entries(notes).map(([line, note]) => ({ line: Number(line), ...note }))
  }
  const working = loadHierarchy(p, index)
  if (action === 'refresh' && body.builder)
    return buildProject(p, body, index, working, signal, run, progress)
  if (upgrading) return { ...snapshotView(p, body, scope, working), restored: true }
  if (action === 'apply-plan') {
    const draft = p.discussion
    if (
      !draft ||
      !body.token ||
      draft.token !== body.token ||
      draft.scope !== scope ||
      draft.version !== index.version ||
      draft.accepted !== p.accepted.signature ||
      draft.base !== cachedText(p.file) ||
      draft.signature !== body.signature ||
      draft.snapshot !== body.snapshot
    )
      throw Error('Код или план изменился. Запросите новое предложение.')
    signal?.throwIfAborted()
    replaceSnapshot(p.file, pretty(draft.next))
    p.discussion = null
    index.manual = true
    const updated = loadHierarchy(p, index)
    return snapshotView(p, body, scope, updated)
  }
  if (action === 'view' && body.version && body.version !== index.version)
    throw Error('Код уже изменился. Покажу следующую сохранённую версию.')
  if (action === 'review-file') return reviewedLines(p, body)
  if (action === 'accept') await acceptChanges(p, body, index, signal)
  if (
    action === 'view' &&
    body.snapshot === 'preview' &&
    body.token &&
    body.token !== p.diff?.review.token
  )
    throw Error('Код изменился. Обновите сравнение, чтобы перейти к блоку.')
  if (body.snapshot && ['restore', 'view', 'sync', 'refresh', 'accept'].includes(action))
    return snapshotView(p, body, scope, working)
  const map = body.snapshot === 'accepted' ? p.accepted : working
  const path = hierarchyFile(p)
  const chat = action === 'discuss'
  const threadFile = chat ? 'architecture-chat-thread.json' : 'architecture-thread.json'
  const threadPath = join(dirname(path), threadFile)
  let thread
  try {
    thread = JSON.parse(cachedText(threadPath) || 'null')
  } catch {
    thread = null
  }
  if (!['refresh', 'sync'].includes(action) && signature && signature !== map.signature)
    throw Error('Изменились исходники. Обновите обзор.')
  if (action === 'explain-change')
    return explainChange(p, body.id, signal, run, modelSettings(body))
  if (action === 'explain-selection') return selectionAnswer(p, index, map, body, signal, run)
  if (journeyActions.has(action)) return handleJourneys(p, index, map, body, signal, run, progress)
  if (action === 'export') return map
  if (action === 'inventory') return inventory(map)
  if (action === 'destinations') return destinations(map, body.level)
  if (action === 'search') return searchHierarchy(map, body.query)
  if (map !== working && (action === 'analyze' || action === 'packet'))
    throw Error('Сначала откройте изменения кода.')
  if (action === 'code') {
    if (body.version && index.version !== body.version)
      throw Error('Файл изменился. Выберите строку ещё раз.')
    if (
      map !== working &&
      (p.diff.review.legacy || p.diff.review.files.some((f) => f.file === body.file))
    )
      throw Error('Этот файл изменился. Откройте изменения, чтобы увидеть актуальные строки.')
    const entry = index.entries.get(body.file)
    const { lines, end } = sourceRange(index, body)
    const start = Math.max(1, body.line - 4)
    const change = p.changes?.find(
      (row) =>
        row.version === index.version &&
        row.file === body.file &&
        row.added &&
        (body.line === row.focusLine || body.line === row.note?.line) &&
        (row.meaning?.text || row.note || row.hypothesis),
    )
    return {
      file: body.file,
      line: body.line,
      end,
      version: index.version,
      signature: map.signature,
      snapshot: body.snapshot,
      language: entry.language,
      change,
      start,
      lines: lines.slice(start - 1, end + 12),
    }
  }
  const view =
    action === 'sync'
      ? syncView(map, scope, body.trail, body.expanded)
      : hierarchyView(map, scope, body.expanded)
  const result = { ...view, path, thread: !!thread }
  const names = new Map(view.nodes.filter((n) => n.sourceName).map((n) => [n.id, n.sourceName]))
  const grounded = {
    ...view,
    nodes: view.nodes
      .filter((n) => !n.planned)
      .map((n) =>
        n.sourceName
          ? { ...n, name: n.sourceName, sourceName: undefined, description: undefined }
          : n,
      ),
    links: view.links
      .filter((e) => !e.planned)
      .map((l) =>
        names.size
          ? { ...l, fromName: names.get(l.from) || l.fromName, toName: names.get(l.to) || l.toName }
          : l,
      ),
  }
  if (action === 'packet') return evidencePacket(index, map, grounded)
  if (action !== 'analyze' && !chat) return result
  if (chat && body.version && body.version !== index.version)
    throw Error('Код изменился. Повторите вопрос для актуальной версии.')
  if (signature !== map.signature || !['once', 'thread', 'new', 'auto'].includes(body.mode))
    throw Error('Обновите обзор перед анализом.')
  if (p.analyzing) throw Error('Анализ этого проекта уже выполняется.')
  const settings = modelSettings(body)
  if (
    !chat &&
    view.analysis &&
    sameModel(view.analysis.settings, settings) &&
    (body.mode === 'auto' || view.analysis.mode === body.mode) &&
    !body.retry
  )
    return result
  // Сменив модель или глубину, передаём историю из интерфейса без настроек прошлого сеанса.
  const resume = body.mode !== 'new' && sameModel(thread?.settings, settings)
  const sessionId = resume ? thread?.id : undefined
  let session = body.mode === 'once' ? null : { id: sessionId }
  if (
    body.mode === 'auto' &&
    session.id &&
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session.id)
  )
    session = {}
  if (session?.id && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session.id))
    throw Error('Выберите новый тред.')
  p.analyzing = true
  try {
    const base = p.architecture
    const accepted = p.accepted
    const ask = (session) =>
      chat
        ? discuss(
            map === working ? index : { ...index, entries: new Map() },
            map,
            view,
            JSON.parse(base),
            body,
            session,
            signal,
            run,
            settings,
          )
        : interpret(index, map, grounded, session, signal, settings, run)
    async function verify() {
      signal?.throwIfAborted()
      const current = await refresh(p, true)
      signal?.throwIfAborted()
      if (
        current !== index ||
        p.hierarchy !== working ||
        p.accepted !== accepted ||
        cachedText(p.file) !== base
      )
        throw Error('Исходники изменились за время анализа. Обновите обзор.')
    }
    let answer
    try {
      answer = await ask(session)
    } catch (error) {
      if (body.mode !== 'auto') throw error
      await verify()
      session = null
      answer = await ask(null)
    }
    await verify()
    if (session?.started) {
      replaceSnapshot(threadPath, JSON.stringify({ id: session.started, settings }))
    }
    if (chat) {
      const { next, ...response } = answer
      if (next)
        p.discussion = {
          base,
          next,
          token: response.proposal.token,
          scope,
          signature,
          snapshot: body.snapshot,
          accepted: accepted.signature,
          version: index.version,
        }
      return { ...response, mode: session ? 'thread' : 'once' }
    }
    const analysis = {
      ...answer,
      settings,
      scope,
      mode: session ? 'thread' : 'once',
      at: new Date().toISOString(),
    }
    const analyses = [...map.analyses.filter((item) => item.scope !== scope), analysis]
    if (map === p.accepted) writeAccepted(p, { ...map, analyses })
    map.analyses = analyses
    if (analysis.tableAreas) {
      resetViews(map)
      return {
        ...result,
        ...hierarchyView(map, scope, body.expanded),
        analysis,
        thread: !!session || !!thread,
      }
    }
    return { ...result, analysis, thread: !!session || !!thread }
  } finally {
    p.analyzing = false
  }
}

export async function projectApi(p, url, body, progress) {
  if (url === '/audit') {
    const index = await refresh(p, true)
    const path = join(dirname(p.file), 'architecture-review.json')
    const saved = validate(JSON.parse(readFileSync(p.file, 'utf8')))
    return auditProject(index, saved, cachedText(path), body || {}, (text) =>
      replaceSnapshot(path, text),
    )
  }
  if (url === '/reveal') return revealStep(p, body)
  if (url === '/recording') return readFrames(p, body)
  if (url === '/generate') return createComponent(p, body)
  if (url === '/open') return openEditor(p, body)
  if (url === '/step') {
    if (!p.peer || !p.frame || p.frame.waiting || body.token !== p.frame.token)
      throw Error('Дождитесь остановки в VS Code')
    p.frame.waiting = true
    p.peer.write(JSON.stringify({ step: p.frame.token }) + '\n')
    return { ok: true }
  }
  if (url === '/source') {
    const version = p.index.version
    const entry = p.index.entries.get(body.file)
    if (!entry) throw Error('Файл недоступен')
    const notes = body.explain ? await followNotes(p, body.file) : undefined
    return { text: entry.text, notes, version }
  }
  const previousIndex = p.index
  const idx = await refresh(p, ['/refresh', '/facts', '/trial'].includes(url), progress)
  if (url === '/trial') return simulate(idx, body)
  if (url === '/facts') {
    const { facts } = idx
    if (body?.type !== 'IMPORTS') {
      const saved = validate(JSON.parse(await readFile(p.file, 'utf8')))
      const review = reviewModel(saved, idx.sourceModel)
      return { ...withObservations(facts, p), review }
    }
    const nodes = facts.nodes.filter((node) => node.type === 'FILE')
    const edges = facts.edges.filter((edge) => edge.type === 'IMPORTS')
    const unresolved = facts.unresolved.filter((item) => item.type === 'IMPORTS')
    const { schemaVersion, version, excluded } = facts
    return { schemaVersion, version, excluded, nodes, edges, unresolved }
  }
  if (url === '/refresh') {
    return {
      model: refreshPreview(p.file, idx),
      version: idx.version,
      reused: !progress && previousIndex === idx,
    }
  }
  if (url === '/watch') return configureWatch(p, body)
  if (url.startsWith('/live?')) {
    keepProjectOpen(p)
    tick(p)
  }
  if (url.startsWith('/live?'))
    return {
      version: idx.version,
      acceptedVersion: p.accepted?.signature,
      checkedAt: p.at,
      edit: idx.edit,
      errors: idx.errors,
      manual: idx.manual,
      focus: p.focus,
      editor: {
        online: !!p.peer,
        terminal: terminalOnline(p),
        watch: watchStatus(p),
        frame: p.frame,
        notice: p.notice,
        ...overview(p),
      },
      ...(url === '/live?overview' || url.slice(6) === idx.version
        ? {}
        : {
            functions: idx.functions.map(liveSymbol),
            files: idx.files,
            sourceModel: idx.sourceModel,
            suites: testManifest(idx).suites,
          }),
    }
  throw Error('Нет такой команды проекта')
}
