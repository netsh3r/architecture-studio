import { mkdir, readFile, writeFile, stat, realpath } from 'node:fs/promises'
import { readFileSync, renameSync, watch, writeFileSync } from 'node:fs'
import { recordChanges, changeNote, explainChange } from './changes.mjs'
import { join, isAbsolute, basename, dirname } from 'node:path'
import { homedir } from 'node:os'
import { studioPath } from './paths.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { scan, digest } from './repository.mjs'
import { legacyKeys, manualPlan, plannedClass } from './plan-layer.mjs'
import { buildHierarchy, hierarchyView, resetViews, searchHierarchy } from './hierarchy.mjs'
import { evidencePacket, interpret } from './architecture-ai.mjs'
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
        prepareModel(p.file, index)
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
}

function cachedText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

function prepareModel(file, index) {
  const next = pretty(index.model)
  const directory = dirname(file)
  const baseline = join(directory, 'last-analysis.json')
  const previous = cachedText(baseline)
  const saved = cachedText(file)
  const imported = !previous && index.previousImport && saved === pretty(index.previousImport)
  const manual = saved !== undefined && saved !== previous && saved !== next && !imported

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

export async function openProject(folder, progress) {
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
  const index = await refresh(p, true, progress)
  await writeNew(join(dir, 'root.json'), JSON.stringify(root))
  projects.set(id, p)
  return { id, root, name: basename(root), count: index.files.length }
}
export async function byId(id) {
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
  return projects.get(id)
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
  if (valid) p.focus = { file, line, at: Date.now() }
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

function loadHierarchy(p, index) {
  const model = cachedText(p.file)
  const path = hierarchyFile(p)
  const cached = p.hierarchy?.version === index.version
  if (cached && p.architecture === model) return p.hierarchy
  const map = cached ? p.hierarchy : buildHierarchy(index)
  const manual = validate(JSON.parse(model))
  const legacyPath = join(dirname(path), 'previous-model-keys.json')
  const previousKeys = cachedText(legacyPath)
  const legacy = previousKeys ? JSON.parse(previousKeys) : legacyKeys(manual)
  if (!previousKeys) replaceSnapshot(legacyPath, JSON.stringify(legacy))
  p.architecture = model
  const plan = manualPlan(manual, index.baseline, legacy, map)
  if (cached && JSON.stringify(plan) === JSON.stringify(map.plan)) return map
  map.plan = plan
  resetViews(map)
  if (cached) {
    replaceSnapshot(path, JSON.stringify(map))
    return map
  }
  const saved = cachedText(path)
  if (saved) {
    let previous
    try {
      previous = JSON.parse(saved)
    } catch {
      replaceSnapshot(join(dirname(path), 'damaged-architecture-index.json'), saved)
    }
    if (previous?.signature === map.signature && Array.isArray(previous.analyses))
      map.analyses = previous.analyses
    else if (previous?.analyses?.length)
      replaceSnapshot(join(dirname(path), 'previous-architecture-index.json'), saved)
  }
  replaceSnapshot(path, JSON.stringify(map))
  p.hierarchy = map
  return map
}

function syncView(map, scope, trail = []) {
  if (plannedClass(map, scope)) return hierarchyView(map, scope)
  const valid = new Set([
    '@context',
    '',
    '@support',
    ...map.units.filter((n) => !n.support).map((n) => n.id),
    ...map.components.filter((c) => c.source).map((c) => c.id),
  ])
  for (const n of map.plan?.nodes || []) valid.add(n.id)
  for (const c of map.plan?.components || [])
    valid.add('component:' + c.unit + ':' + (c.origin || c.id))
  for (const f of map.files) {
    valid.add(f.id)
    for (const t of f.types) valid.add(t.id)
  }
  const target = [scope, ...trail.slice(-7).reverse(), '@context'].find((id) => valid.has(id))
  return hierarchyView(map, target)
}

export async function hierarchyRequest(p, body, signal, run, progress) {
  const index = await refresh(
    p,
    ['refresh', 'packet', 'analyze', 'export'].includes(body.action),
    progress,
  )
  signal?.throwIfAborted()
  const map = loadHierarchy(p, index)
  const { action, signature } = body
  const scope = body.scope === '@system' ? '' : (body.scope ?? '')
  const path = hierarchyFile(p)
  const threadPath = join(dirname(path), 'architecture-thread.json')
  let thread
  try {
    thread = JSON.parse(cachedText(threadPath) || 'null')
  } catch {
    thread = null
  }
  if (!['refresh', 'sync'].includes(action) && signature && signature !== map.signature)
    throw Error('Изменились исходники. Обновите обзор.')
  if (action === 'explain-change') return explainChange(p, body.id, signal, run)
  if (action === 'note') return changeNote(p, body.id)
  if (action === 'changes') return { version: index.version, changes: p.changes || [] }
  if (action === 'export') return map
  if (action === 'inventory')
    return map.files.map((f) => ({
      file: f.file,
      id: f.id,
      expandable: !!(f.methods.length || f.types.length),
    }))
  if (action === 'search') return searchHierarchy(map, body.query)
  if (action === 'code') {
    const entry = index.entries.get(body.file)
    if (!entry || !Number.isSafeInteger(body.line) || body.line < 1)
      throw Error('Нет строки в индексе')
    const lines = entry.text.split('\n')
    if (body.line > lines.length) throw Error('Строка вне файла')
    const start = Math.max(1, body.line - 4)
    return {
      file: body.file,
      line: body.line,
      start,
      lines: lines.slice(start - 1, body.line + 12),
    }
  }
  const view = action === 'sync' ? syncView(map, scope, body.trail) : hierarchyView(map, scope)
  const result = { ...view, path, thread: !!thread }
  const grounded = {
    ...view,
    nodes: view.nodes.filter((n) => !n.planned),
    links: view.links.filter((e) => !e.planned),
  }
  if (action === 'packet') return evidencePacket(index, map, grounded)
  if (action !== 'analyze') return result
  if (signature !== map.signature || !['once', 'thread', 'new', 'auto'].includes(body.mode))
    throw Error('Обновите обзор перед анализом.')
  if (p.analyzing) throw Error('Анализ этого проекта уже выполняется.')
  if (view.analysis && (body.mode === 'auto' || view.analysis.mode === body.mode) && !body.retry)
    return result
  let session = body.mode === 'once' ? null : { id: body.mode === 'new' ? undefined : thread?.id }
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
    async function verify() {
      signal?.throwIfAborted()
      const current = await refresh(p, true)
      signal?.throwIfAborted()
      if (current !== index || p.hierarchy !== map)
        throw Error('Исходники изменились за время анализа. Обновите обзор.')
    }
    let answer
    try {
      answer = await interpret(index, map, grounded, session, signal, {}, run)
    } catch (error) {
      if (body.mode !== 'auto') throw error
      await verify()
      session = null
      answer = await interpret(index, map, grounded, null, signal, {}, run)
    }
    await verify()
    const analysis = {
      ...answer,
      scope,
      mode: session ? 'thread' : 'once',
      at: new Date().toISOString(),
    }
    const analyses = [...map.analyses.filter((item) => item.scope !== scope), analysis]
    if (session?.started) replaceSnapshot(threadPath, JSON.stringify({ id: session.started }))
    replaceSnapshot(path, JSON.stringify({ ...map, analyses }))
    map.analyses = analyses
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
    const entry = p.index.entries.get(body.file)
    if (!entry) throw Error('Файл недоступен')
    const notes = body.explain ? await followNotes(p, body.file) : undefined
    return { text: entry.text, notes }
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
