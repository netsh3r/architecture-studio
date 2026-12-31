import { createServer } from 'node:http'
import { readdirSync, statSync } from 'node:fs'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { validate } from './src/shared/model.mjs'
import { schemaCatalog } from './src/shared/schema.mjs'
import { syntaxTokens } from './src/server/syntax.mjs'
import { schedule } from './src/server/watch.mjs'
import { architectureChanged, streamArchitecture } from './src/server/architecture-events.mjs'
import { pretty } from './src/shared/scaffold.mjs'
import { codeAction } from './src/server/generation/session.mjs'
import { modelOptions, suggest } from './src/server/assistant.mjs'
import { inspectBatch } from './src/server/inspection.mjs'
import { rulesFor, rulesPath } from './src/server/rules.mjs'
import { demoRequest } from './src/server/demo.mjs'
import { codeIndex, markLine, openCode } from './src/server/index-code.mjs'
import { subscribe, editorState, confirmLine, follow } from './src/server/editor-link.mjs'
import { analysisContext, analysisDocument, projectAnalysis } from './src/server/analysis.mjs'
import {
  byId,
  openProject,
  pickFolder,
  projectLibrary,
  projectApi,
  hierarchyRequest,
  projectEditor,
  refresh,
} from './src/server/projects.mjs'
const root = fileURLToPath(new URL('.', import.meta.url))
const file = process.env.STUDIO_MODEL || root + 'architecture.json'
const port = Number(process.env.PORT || 4317),
  host = '127.0.0.1:' + port
const builtAt = Date.now()
function currentBuild() {
  if (process.env.STUDIO_PROJECTS || process.env.STUDIO_MODEL) return false
  const modules = readdirSync(root + 'src', { recursive: true })
  const paths = [
    'server.mjs',
    'package.json',
    'docs/language-rules.md',
    ...modules.map((path) => 'src/' + path),
  ]
  return paths.every((path) => statSync(root + path).mtimeMs <= builtAt)
}

const bundle = await build({
  entryPoints: [root + 'src/ui/app.jsx'],
  outdir: root + 'dist',
  bundle: true,
  write: false,
  minify: true,
  loader: { '.woff2': 'dataurl', '.woff': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
})
const assets = new Map(
  bundle.outputFiles.map((f) => [
    '/' + f.path.split('/').pop(),
    [f.path.endsWith('css') ? 'text/css' : 'text/javascript', f.contents],
  ]),
)
assets.set('/favicon.ico', [
  'image/svg+xml',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#17677b"/><path d="M17 7 7 16h18l-10 9" stroke="white" stroke-width="3" fill="none"/></svg>',
])
assets.set('/health', ['text/plain', 'kontur-studio'])
assets.set('/', [
  'text/html',
  '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Контур · Архитектура</title><link rel="stylesheet" href="/app.css"><script defer src="/app.js"></script></head><body><div id="root"></div></body></html>',
])

function current(target = file) {
  const raw = readFileSync(target, 'utf8')
  return {
    model: validate(JSON.parse(raw)),
    version: createHash('sha256').update(raw).digest('hex'),
    file: target,
  }
}
function save({ model }, target = file) {
  const tmp = target + '.' + process.pid + '.tmp'
  writeFileSync(tmp, pretty(validate(model)), { flag: 'w', mode: 0o600 })
  renameSync(tmp, target)
  architectureChanged(target)
  return current(target)
}
async function streamBuild(res, project, url, body) {
  res.setHeader('Content-Type', 'application/x-ndjson')
  res.setHeader('Cache-Control', 'no-store')
  function emit(message) {
    if (!res.destroyed) res.write(JSON.stringify(message) + '\n')
  }
  const job = new AbortController()
  res.once('close', () => job.abort())
  const progress = (title, detail, data) => {
    if (body.summaryOnly) {
      if (data?.stage || data?.project) emit(data)
    } else emit({ title, detail, ...data })
  }
  progress.summaryOnly = body.summaryOnly === true
  try {
    if (url === '/code-stage') {
      const result = await codeAction(project, body, {
        emit,
        signal: job.signal,
        settings: { engine: body.engine, effort: body.effort },
        current: () => current(project.file),
        refresh: () => refresh(project, true),
      })
      emit({ result })
      return res.end()
    }
    const result =
      url === '/projects'
        ? await openProject(body.folder, progress)
        : url === '/hierarchy'
          ? await hierarchyRequest(project, body, job.signal, undefined, progress)
          : await projectApi(project, url, body, progress)
    emit({ result })
  } catch (error) {
    emit({ error: error.message })
  }
  res.end()
}

let busy = false
createServer(async (req, res) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  )
  const send = (obj, code = 200) =>
    res
      .writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(obj))
  try {
    if (req.headers.host !== host) return send({ error: 'Адрес недоступен' }, 403)
    if (req.method === 'GET' && req.url === '/build-status') {
      return res.end(currentBuild() ? 'current' : 'outdated')
    }
    if (assets.has(req.url)) {
      const [type, body] = assets.get(req.url)
      return res
        .writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(body)
    }
    if (req.method === 'GET' && req.url === '/models') return send(await modelOptions())
    const events = req.url.match(/^\/architecture-events(?:\?project=([a-f0-9]{20}))?$/)
    if (req.method === 'GET' && events) {
      if (req.headers.origin && req.headers.origin !== 'http://' + host)
        return send({ error: 'Запрос отклонён' }, 403)
      const owner = events[1] && (await byId(events[1], true))
      return streamArchitecture(owner?.file ?? file, res)
    }
    const projectKey = req.headers['x-kontur-project']
    const project = projectKey
      ? await byId(projectKey, req.url === '/model' || req.url === '/hierarchy')
      : null
    if (req.method === 'GET' && req.url === '/model')
      return send({
        ...current(project?.file),
        snapshotRevision: project?.snapshotRevision,
        root: project?.root,
        rulesPath: project && rulesPath,
      })
    if (project && req.method === 'GET' && req.url.startsWith('/live?'))
      return send(await projectApi(project, req.url))
    if (req.method === 'GET' && req.url.startsWith('/live?'))
      return send({ ...codeIndex(req.url.slice(6)), editor: editorState() })
    const editor =
      ['/editor', '/project-editor'].includes(req.url) &&
      !req.headers.origin &&
      req.headers['x-kontur-editor'] === '1'
    if (req.method === 'GET' && req.url.startsWith('/demo/'))
      return await demoRequest(req.url, null, res, send)
    if (
      req.method !== 'POST' ||
      (!editor && req.headers.origin !== 'http://' + host) ||
      req.headers['content-type'] !== 'application/json'
    )
      return send({ error: 'Запрос отклонён' }, 403)
    let raw = ''
    req.setEncoding('utf8')
    for await (const part of req) {
      raw += part
      if (raw.length > 1500000) throw Error('Слишком большая модель')
    }
    const body = JSON.parse(raw)
    if (req.url === '/projects' && body.action) {
      if (body.action === 'list') return send(await projectLibrary())
      if (body.action === 'inspect') return send(await projectLibrary(body.folder ?? ''))
    }
    if (project && req.url === '/code-stage') {
      return await streamBuild(res, project, req.url, body)
    }
    if (
      body.progress &&
      (req.url === '/projects' ||
        (project &&
          (req.url === '/refresh' ||
            (req.url === '/hierarchy' && ['refresh', 'journey-suggest'].includes(body.action)))))
    ) {
      return await streamBuild(res, project, req.url, body)
    }
    if (req.url === '/syntax') return send(await syntaxTokens(body))
    if (project && req.url === '/hierarchy') {
      const job = new AbortController()
      res.once('close', () => job.abort())
      return send(await hierarchyRequest(project, body, job.signal))
    }
    if (editor && req.url === '/project-editor') return await projectEditor(body, res, send)
    if (req.url === '/projects')
      return send(body.pick ? await pickFolder() : await openProject(body.folder))
    if (project && req.url === '/analysis-document') {
      return send(analysisDocument(project.index, body.file))
    }
    if (project && req.url === '/analysis') {
      return send(projectAnalysis(await refresh(project, true), body.focus))
    }
    if (req.url === '/structure') {
      if (project) {
        const { entries, files, resources } = project.index
        return send(schemaCatalog(entries.values(), files, resources))
      }
      const file = 'scenario/db.mjs'
      const text = readFileSync(root + file, 'utf8')
      return send(schemaCatalog([{ file, text }], [{ file, unit: 'db' }]))
    }
    if (project && req.url === '/inspection') {
      const last = project.inspection
      const savedVersion = current(project.file).version
      const valid = last?.version === project.index.version && last.savedVersion === savedVersion
      return send(valid ? last : null)
    }
    if (project && !['/save', '/suggest', '/inspect'].includes(req.url))
      return send(await projectApi(project, req.url, body))
    if (editor) {
      if (body.subscribe) return subscribe(body, res)
      if (body.token) {
        confirmLine(body)
        return send({ ok: true })
      }
      markLine(body)
      return send({ ok: true })
    }
    if (req.url === '/open') return send(await openCode(body.id, body.line))
    if (req.url === '/follow') return send(follow(body))
    if (req.url === '/demo/order' || req.url === '/demo/debug')
      return await demoRequest(req.url, body, res, send)
    if (req.url === '/save') {
      const saved = current(project?.file)
      if (saved.version !== body.version) {
        return send({ error: 'Схема обновилась в другом окне. Проверьте изменения.' }, 409)
      }
      const result = save(body, project?.file)
      if (project && body.generated === true) schedule(project, 'Применение схемы')
      return send(result)
    }
    const inspecting = project && req.url === '/inspect'
    if ((!inspecting && req.url !== '/suggest') || busy)
      return send({ error: 'Запрос недоступен или Codex уже занят' }, 409)
    const job = new AbortController()
    res.once('close', () => job.abort())
    busy = true
    try {
      if (inspecting) {
        if (typeof body.run !== 'string' || !/^[a-f0-9-]{36}$/.test(body.run)) {
          throw Error('Откройте разбор заново.')
        }
        const index = await refresh(project, true)
        const saved = current(project.file)
        const readings = await inspectBatch(index, saved.model, body, job.signal)
        const changed = (await refresh(project, true)).version !== index.version
        if (changed || current(project.file).version !== saved.version) {
          throw Error('Проект изменился во время разбора. Обновите источники.')
        }
        job.signal.throwIfAborted()
        const last = project.inspection
        const sameRun = last?.run === body.run && last.savedVersion === saved.version
        const continuing = sameRun && last.version === index.version
        const previous = continuing ? last.readings : []
        project.inspection = {
          run: body.run,
          savedVersion: saved.version,
          version: index.version,
          readings: [...previous, ...readings],
        }
        return send({ readings })
      }
      let analysis
      if (body.analysis) {
        if (!project || body.container || body.detail) throw Error('Откройте схему проекта на C2.')
        const index = await refresh(project, true)
        analysis = { context: analysisContext(index, body.analysis), baseline: index.model }
      }
      const result = await suggest(
        validate(body.model),
        body.request,
        job.signal,
        body,
        analysis,
        project && rulesFor(project.index).text,
      )
      send(body.review ? result : result.model)
    } finally {
      busy = false
    }
  } catch (e) {
    if (!res.destroyed) send({ error: e.message }, 400)
  }
}).listen(port, '127.0.0.1', () => console.log('Контур · http://' + host))
