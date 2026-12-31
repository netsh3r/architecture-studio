import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { hierarchyRequest, projectApi } from '../src/server/projects.mjs'
import { analysisInfo } from '../src/server/project-library.mjs'
import { buildHierarchy, hierarchyView, searchHierarchy } from '../src/server/hierarchy.mjs'
import { groundedAnswer } from '../src/server/architecture-ai.mjs'
import { rulesFor } from '../src/server/rules.mjs'
import {
  collapsedView,
  latestRequest,
  neighborhood,
  overview,
  reconcileSelection,
  buildSequence,
  sectionRoutes,
  frameAt,
  stepText,
  writingTarget,
  scopeTitle,
} from '../src/ui/hierarchy.mjs'
import { scan } from '../src/server/repository.mjs'
import { editorPosition } from '../src/server/changes.mjs'
import { logicHints } from '../src/server/review.mjs'
import { branchViewport, focusViewport, restoreViewport } from '../src/ui/nested.mjs'
import { changeMeaning, lineMeaning } from '../src/shared/change-meaning.mjs'
import { nestedRoutes, routeBetween, routeEndpoint, routeNested } from '../src/diagram/routing.mjs'

const example = {
  'backend/pyproject.toml': '[project]\nname="demo"',
  'backend/main.py': [
    'from fastapi import FastAPI',
    'from routers import portfolio',
    'app = FastAPI()',
    'ROUTES = [portfolio.router]',
    'for item in ROUTES:',
    '    app.include_router(item, prefix="/api/{project}")',
  ].join('\n'),
  'backend/routers/portfolio.py': [
    'from fastapi import APIRouter',
    'from services.projects import list_items as items',
    'router=APIRouter(prefix="/portfolio")',
    '@router.get("/projects")',
    'def projects():',
    '    return items()',
    '@router.post("/projects")',
    'def update():',
    '    return items()',
  ].join('\n'),
  'backend/services/projects.py': [
    'from storage import db',
    'def list_items():',
    '    with db.connection() as conn:',
    '        return conn.execute("SELECT 1")',
    'def fetch():',
    '    return 1',
  ].join('\n'),
  'backend/storage/db.py': 'import psycopg_pool\npool = psycopg_pool.ConnectionPool()',
  'backend/services/worker.py': 'async def worker():\n    return 1',
  'backend/tests/test_fake.py':
    'def list_items():\n    return 0\n@router.get("/projects")\ndef test_route():\n    return 1',
  'frontend/src/api.js': [
    'function send(url, init) { return fetch(url, init) }',
    "function path(input,project){ const suffix=input.replace(/^\\/api(?=\\/)/,''); return \x60/api/\x24{project}\x24{suffix}\x60 }",
    'export function api(url, init) { return send(path(url),init) }',
  ].join('\n'),
  'frontend/src/views/PortfolioView.vue': [
    '<script setup>',
    "import { api as read } from '../api.js'",
    "function load(){ return read('/api/portfolio/projects?query=1') }",
    "function save(){ return read('/api/portfolio/projects',{method:'POST'}) }",
    '</script>',
  ].join('\n'),
  'frontend/tests/fake.js': "fetch('/api/{id}/portfolio/projects')",
  'README.md': 'Notes',
  'docs/mock.html': '<button>Example</button>',
  '.env': 'DO_NOT_INDEX=never',
  'node_modules/unused/index.js': 'throw new Error()',
}

test('HTTP-клиент из настройки требует реального вызова в том же классе, ссылка в UI не создаёт связи', async (t) => {
  const { view } = await project(t, {
    'backend/main.py':
      'from services.wiki import WikiClient as Wiki\nwiki = Wiki(base_url=settings.wiki_url)',
    'backend/services/wiki.py': [
      'import httpx',
      'class WikiClient:',
      '    def __init__(self, base_url):',
      '        self.base_url = base_url.rstrip("/")',
      '    async def read(self):',
      '        url = f"{self.base_url}/page"',
      '        async with httpx.AsyncClient() as client:',
      '            return await client.get(url)',
      '    def link(self):',
      '        return f"{self.base_url}/page"',
    ].join('\n'),
  })
  const [edge] = view.links
  assert.equal(edge.toName, 'Wiki')
  assert.equal(edge.count, 1)
  assert.equal(edge.refs[0].via.file, 'backend/main.py')
  assert.equal(edge.refs[0].source.line, 8)
})

async function project(t, files = example) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'hierarchy-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'src')
  await mkdir(root)
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  const p = { root, file: join(directory, 'architecture.json') }
  const request = (body = {}, run, signal) =>
    hierarchyRequest(p, body, signal || new AbortController().signal, run)
  const view = await request()
  return { p, view, request, directory }
}

test('Режим сборки изменяет холст C1–C4 и переживает повторное открытие', async (t) => {
  const client =
    "export function read(){ return apiJson('/items') }\nconst password = 'hidden-value'"
  const server =
    "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef items(): return []"
  const { p, request } = await project(t, {
    'frontend/src/index.ts': client,
    'backend/main.py': server,
    '.env': 'never-share',
  })
  const build = { action: 'refresh', snapshot: 'accepted', builder: 'local' }
  const local = await request(build, () => assert.fail('Вызов ИИ в локальном режиме'))
  assert.equal(local.builder, 'local')
  const web = p.accepted.units.findIndex((n) => n.kind === 'client')
  const api = p.accepted.units.findIndex((n) => n.kind === 'service')
  const serverPart = p.accepted.components.findIndex(
    (part) => part.unit === p.accepted.units[api].id,
  )
  const file = p.accepted.files.findIndex((f) => f.file.endsWith('index.ts'))
  const settings = { engine: 'test', effort: 'high' }
  let calls = 0
  function run(schema, prompt, signal, options) {
    assert.equal(options.engine, settings.engine)
    assert.equal(options.effort, settings.effort)
    options.onRuntime(settings)
    const data = JSON.parse(prompt.split('\n').at(-1))
    assert.ok(!prompt.includes('hidden-value'))
    assert.ok(!prompt.includes('never-share'))
    calls++
    if (calls === 1)
      return {
        observations: [{ kind: 'finding', ref: '0:9999', text: 'Неизвестный адрес' }],
        queries: [{ tool: 'read', key: String(file), line: 1 }],
      }
    assert.match(data.history[0][0].rows[0][1], /apiJson/)
    if (calls === 2) {
      const ref = data.history[0][0].rows[0][0]
      return {
        queries: [],
        observations: [
          { kind: 'finding', ref, text: 'Клиент загружает список по HTTP.' },
          { kind: 'question', ref, text: 'password hidden-value' },
        ],
      }
    }
    const candidate = data.http.find((item) => item[1] === 'GET /items')
    assert.ok(candidate)
    return {
      summary: 'Чтение списка',
      actor: 'Читатель',
      action: 'Читает список',
      entries: [web],
      units: [web, api].map((id) => ({
        id,
        name: id === web ? 'Каталог' : 'Сервер',
        kind: p.accepted.units[id].kind,
        ref: data.units.find((row) => row[0] === id).at(-1)[0],
        purpose: 'Список',
      })),
      components: [{ unit: web, name: 'Загрузка', files: [file], parts: [] }],
      supportParts: [serverPart],
      http: [candidate[0]],
      links: [],
      issues: [],
    }
  }
  const ai = { ...build, builder: 'architect', scope: '@context', depth: 3, settings }
  const events = []
  const context = await hierarchyRequest(p, ai, undefined, run, (title, detail, event) => {
    if (event?.stage === 'architect' && event.runtime) events.push(event)
  })
  assert.deepEqual(context.architect.settings, settings)
  assert.deepEqual(events[2].runtime, settings)
  assert.deepEqual(
    events.map((event) => event.phase),
    [1, 2, 3],
  )
  assert.deepEqual(events[0].queries, [])
  assert.equal(events[1].queries[0].count, 1)
  assert.deepEqual(events[2].notes, context.architect.notes)
  assert.equal(events[2].notes.length, 1)
  assert.deepEqual(events[2].notes[0].source, { file: 'frontend/src/index.ts', line: 1 })
  assert.doesNotMatch(JSON.stringify(events), /hidden-value|never-share|apiJson/)
  assert.equal(calls, 3)
  assert.equal(context.nodes[0].name, 'Читатель')
  assert.match(context.architect.issues[0], /Контур сохранил/)
  assert.ok(p.accepted.files.some((f) => f.file === 'backend/main.py' && !f.support))
  assert.ok(p.accepted.overview.links.some((e) => e.architect && e.toName === 'Сервер'))
  const c3 = await request({ scope: p.accepted.units[web].id })
  const group = c3.nodes.find((part) => part.name === 'Загрузка')
  const c4 = await request({ scope: group.id })
  assert.equal(c4.nodes[0].source.file, 'frontend/src/index.ts')
  assert.ok(c4.links.some((edge) => edge.inferred && edge.refs[0].route.endpoint === 'GET /items'))
  const reopened = { root: p.root, file: p.file }
  const restored = await hierarchyRequest(reopened, { action: 'restore', scope: '@context' })
  assert.equal(restored.builder, 'architect')
  assert.equal(reopened.index, undefined)
  assert.equal(restored.depth, 3)
  const info = analysisInfo(reopened.accepted)
  assert.equal(info.at, p.accepted.builtAt)
  assert.ok(Number.isFinite(Date.parse(info.at)))
  assert.deepEqual(info.runtime, settings)
  assert.deepEqual(
    restored.architect.runs,
    [1, 2, 3].map((phase) => ({ phase, ...settings })),
  )
  assert.equal(restored.signature, context.signature)

  const connected = await hierarchyRequest(reopened, { ...ai, connecting: true }, undefined, () =>
    assert.fail('Повторная отправка неизменённого проекта'),
  )
  assert.equal(connected.restored, true)
  assert.equal(connected.signature, context.signature)

  const changedDepth = { ...settings, effort: 'low' }
  await assert.rejects(
    request({ ...ai, connecting: true, settings: changedDepth }, () => {
      throw Error('Запуск с другой глубиной')
    }),
    /Запуск с другой глубиной/,
  )

  calls = 0
  function invalidReference(...args) {
    const response = run(...args)
    if (response.units) response.units[0].ref = '0:9999'
    return response
  }
  await assert.rejects(request(ai, invalidReference), /непрочитанную строку/)
  const saved = JSON.parse(await readFile(context.path, 'utf8'))
  assert.equal(saved.signature, context.signature)
  assert.equal(saved.builtAt, info.at)
  assert.equal(saved.depth, 3)

  // При локальной сверке исчезнут группы ИИ, но изменился только сервер.
  await writeFile(join(p.root, 'backend/main.py'), server + '\n# updated')
  const check = await hierarchyRequest(
    { root: p.root, file: p.file },
    { action: 'refresh', snapshot: 'accepted' },
  )
  assert.equal(check.builder, 'architect')
  assert.equal(check.review.localPreview, true)
  assert.deepEqual(
    check.review.files.map((row) => row.file),
    ['backend/main.py'],
  )
  assert.equal(check.signature, context.signature)
})

test('C2 → C3 → файл → метод сохраняет обе строки HTTP и реальный импорт Python', async (t) => {
  const { p, view, request } = await project(t)
  const map = JSON.parse(await readFile(view.path, 'utf8'))
  assert.equal(map.files.length, Object.keys(example).length - 2)
  assert.equal(view.stats.methods, map.files.flatMap((f) => f.methods).length)
  assert.deepEqual(
    view.nodes.map((n) => n.kind),
    ['client', 'service', 'database'],
  )
  const web = view.nodes[0]
  const api = view.nodes[1]
  assert.equal(api.source.file, 'backend/main.py')
  const http = view.links.find((e) => e.type === 'HTTP_REQUEST')
  assert.equal(http.from, web.id)
  assert.equal(http.to, api.id)
  assert.equal(http.count, 2)
  assert.deepEqual(
    http.refs.map((r) => [r.source.line, r.route.line, r.target.line]),
    [
      [3, 4, 5],
      [4, 7, 8],
    ],
  )
  assert.equal(http.refs[0].route.endpoint, 'GET /api/:param/portfolio/projects')
  assert.deepEqual(http.refs[0].via, { file: 'frontend/src/api.js', line: 2 })
  const components = await request({ scope: api.id })
  assert.equal(components.level, 'C3')
  const part = components.nodes.find((n) => n.name === 'portfolio')
  const files = await request({ scope: part.id })
  assert.equal(files.level, 'C4')
  const methods = await request({ scope: files.nodes.find((n) => n.name === 'portfolio.py').id })
  assert.deepEqual(
    methods.trail.map((n) => n.id),
    ['@context', '', api.id, part.id, files.nodes.find((n) => n.name === 'portfolio.py').id],
  )
  assert.equal(methods.level, 'C4')
  assert.equal(methods.methods, true)
  const method = methods.nodes.find((n) => n.name === 'projects')
  assert.equal(method.source.line, 5)
  assert.ok(methods.links.some((l) => l.to === method.id && l.type === 'HTTP_REQUEST'))
  assert.ok(
    methods.links.some(
      (l) => l.from === method.id && l.refs[0].target?.file === 'backend/services/projects.py',
    ),
  )
  assert.ok(
    map.links.some((e) => e.type === 'IMPORTS' && e.target.file === 'backend/services/projects.py'),
  )
  assert.equal(view.links.find((e) => e.type === 'READS').refs[0].via.file, 'backend/storage/db.py')
  assert.equal(
    map.links.some((l) => !l.support && l.target?.file.includes('tests/')),
    false,
  )
  assert.ok((await request({ scope: '@support' })).nodes.some((n) => n.name === 'README.md'))
  assert.equal((await request({ action: 'search', query: 'GET /api/' }))[0].line, 5)
  assert.equal(
    (await request({ action: 'code', ...method.source })).lines.includes('def projects():'),
    true,
  )
  await assert.rejects(request({ action: 'code', file: '../.env', line: 1 }), /индексе/)
  await assert.rejects(request({ action: 'code', file: 'README.md', line: 20 }), /вне файла/)
  assert.equal(buildHierarchy(p.index).signature, map.signature)
  assert.deepEqual(hierarchyView(map).links, view.links)
  assert.ok(!JSON.stringify(map).includes('SELECT 1'))
})

test('Одинаковые маршруты остаются неоднозначными, тестовые имена и Python fetch не создают рёбер', async (t) => {
  const { p, view } = await project(t, {
    'backend/main.py':
      'from fastapi import FastAPI\napp=FastAPI()\n@app.get("/items")\ndef one():\n    return helper()\n@app.get("/items")\ndef two():\n    return fetch("/items")',
    'backend/tests/test.py': 'def helper():\n    return 1',
    'web/index.js': 'fetch("/items")',
  })
  assert.equal(view.links.length, 0)
  assert.ok(p.hierarchy.unresolved.find((e) => e.type === 'HTTP_REQUEST' && e.candidates === 2))
  assert.equal(
    p.hierarchy.links.some((e) => e.target?.file.endsWith('test.py')),
    false,
  )
})

test('Пакет выбирает правила, фильтрует секреты, сохраняет маршрут и отвергает выдуманные ссылки', async (t) => {
  const { p, view, request } = await project(t, {
    ...example,
    'frontend/src/main.js': "createApp({ password: 'DO_NOT_SEND' })",
  })
  const packet = await request({ action: 'packet' })
  const rules = rulesFor(p.index)
  assert.match(rules.text, /APIRouter/)
  assert.match(rules.text, /Vue/)
  assert.doesNotMatch(rules.text, /Axum/)
  assert.ok(view.languages.includes('Vue'))
  assert.ok(!JSON.stringify(packet).includes('DO_NOT_SEND'))
  assert.equal(packet.links[0].examples[0].route.code, '@router.get("/projects")')
  assert.throws(
    () => groundedAnswer({ ...reply, blocks: [{ ...reply.blocks[0], ref: 99 }] }, packet, view),
    /вне выборки/,
  )
  assert.throws(
    () =>
      groundedAnswer(
        { ...reply, relations: [{ link: 199, reason: 'Ложная связь' }] },
        packet,
        view,
      ),
    /вне выборки/,
  )
  assert.throws(
    () => groundedAnswer({ ...reply, blocks: [reply.blocks[0], reply.blocks[0]] }, packet, view),
    /повторная/,
  )
})

const reply = {
  summary: 'Приложение',
  blocks: [{ node: 0, name: 'Точка входа', purpose: 'Принимает запросы', ref: 0 }],
  relations: [],
  hypotheses: [],
}
test('Тред закрепляется за проектом, разовый CLI изолирован, перезапуск восстанавливает разбор', async (t) => {
  const { p, view, request } = await project(t)
  const modes = []
  const run = async (schema, prompt, signal, opts, thread) => {
    assert.ok(prompt.includes('APIRouter'))
    modes.push(thread ? thread.id || 'new' : 'once')
    if (thread) thread.started = thread.id || 'aaaaaaaa-1111-2222-3333-123456789012'
    return reply
  }
  const body = { action: 'analyze', mode: 'thread', signature: view.signature }
  const first = await request(body, run)
  assert.equal(first.analysis.summary, 'Приложение')
  assert.equal(first.thread, true)
  await request(body, run)
  await request({ ...body, scope: view.nodes[0].id }, run)
  await request({ ...body, mode: 'once' }, run)
  await request({ ...body, mode: 'new' }, run)
  assert.deepEqual(modes, ['new', 'aaaaaaaa-1111-2222-3333-123456789012', 'once', 'new'])
  const reopened = await hierarchyRequest({ root: p.root, file: p.file }, {})
  assert.equal(reopened.analysis.summary, reply.summary)
  assert.equal((await request({ action: 'export' })).analyses.length, 2)
  assert.ok(!(await readFile(view.path, 'utf8')).includes('aaaaaaaa-1111'))
})

test('Гонка навигации, отмена и смена версии во время анализа не заменяют актуальные данные', async (t) => {
  const channel = latestRequest()
  const pending = Promise.withResolvers()
  const seen = []
  const show = (result) => seen.push(result)
  const one = channel.start(
    () => pending.promise,
    show,
    show,
    () => show('done1'),
  )
  await channel.start(
    () => Promise.resolve(2),
    show,
    show,
    () => show('done2'),
  )
  pending.resolve(1)
  await one
  assert.deepEqual(seen, [2, 'done2'])
  const { p, view, request } = await project(t)
  const job = { action: 'analyze', signature: view.signature, mode: 'once' }
  const lock = Promise.withResolvers(),
    entered = Promise.withResolvers()
  const task = request(job, async () => {
    entered.resolve()
    return lock.promise
  })
  await entered.promise
  await assert.rejects(
    request(job, async () => reply),
    /уже выполняется/,
  )
  await writeFile(join(p.root, 'new.py'), 'def added():\n    return 1\n')
  lock.resolve(reply)
  await assert.rejects(task, /изменились/)
  await assert.rejects(
    request(job, async () => reply),
    /Изменились/,
  )
  const current = await request()
  assert.notEqual(current.signature, view.signature)
  const controller = new AbortController()
  await assert.rejects(
    request(
      { ...job, signature: current.signature },
      async () => {
        controller.abort()
        return reply
      },
      controller.signal,
    ),
    { name: 'AbortError' },
  )
  assert.equal((await request()).analysis, undefined)
})

test('Сценарий и привязки ручной модели переживают удаление из автоматической проекции', async (t) => {
  const { p, request } = await project(t, {
    'client/index.js': "fetch('https://server.test/path')",
  })
  const saved = JSON.parse(await readFile(p.file, 'utf8'))
  const [{ source, target }] = saved.edges
  saved.scenarios = [
    {
      id: 'follow',
      name: 'Путь',
      initiator: 'Человек',
      trigger: 'Клик',
      steps: [{ source, target, action: 'Вызов', evidence: null }],
      outcome: { result: 'Конец', evidence: null },
      exceptions: [],
    },
  ]
  const text = JSON.stringify(saved)
  await writeFile(p.file, text)
  await writeFile(join(p.root, 'client/index.js'), 'export const n = 123')
  const latest = await request({ action: 'refresh' })
  assert.equal(
    latest.nodes.some((n) => n.id === target),
    false,
  )
  const { model } = await projectApi(p, '/refresh', {})
  assert.equal(model.scenarios.length, 1)
  assert.equal(await readFile(p.file, 'utf8'), text)
})

test('Rust Axum разрешает модуль и методы за nginx, не смешивая GET с POST', async (t) => {
  const { view, p } = await project(t, {
    'backend/src/lib.rs':
      'fn router(){ Router::new().route("/api/items", get(items::read).post(items::save)); }',
    'backend/src/items.rs': 'async fn read() {}\nasync fn save() {}',
    'deploy/local/nginx.conf': 'location /api/ {\n    proxy_pass http://localhost:8010;\n}',
    'frontend/main.js': "fetch('/api/items')\nfetch('/api/items',{method:'POST'})",
  })
  const hops = view.links.filter((e) => e.type === 'HTTP_REQUEST')
  assert.equal(hops.length, 2)
  assert.equal(
    hops.every((e) => e.count === 2),
    true,
  )
  const routed = p.hierarchy.links.filter((e) => e.route)
  assert.deepEqual(
    routed.map((e) => [e.route.file, e.target.line]),
    [
      ['backend/src/lib.rs', 1],
      ['backend/src/lib.rs', 2],
    ],
  )
})

test('Локальный Swift-обработчик требует совпадения пути и порта', async (t) => {
  const { view } = await project(t, {
    'Sources/Server.swift':
      'class Server {\n let listener: NWListener\n init(port: UInt16 = 8901){ print("127.0.0.1") }\n}',
    'Sources/main.swift':
      'func main() {\n let server = try Server() { request in\n switch request.path {\n case "/ping":\n return 1\n default: return 0\n }\n }\n}',
    'frontend/main.js':
      "const BASE='http://127.0.0.1:8901'\nfunction local(path){return fetch(BASE + path,{method:'POST'})}\nlocal('/ping')\nfetch('http://127.0.0.1:8902/ping')",
  })
  const [link] = view.links
  assert.equal(link.count, 1)
  assert.equal(link.refs[0].target.line, 4)
  assert.equal(link.refs[0].route.endpoint, 'POST /ping')
})

test('Схема показывает малый граф целиком и переключается на соседей при цикле', async (t) => {
  const { view } = await project(t)
  assert.equal(overview(view).length, 3)
  const graph = neighborhood(view)
  assert.equal(graph.current.kind, 'service')
  assert.equal(graph.inputs.length, 1)
  assert.equal(graph.outputs.length, 1)
  const [{ from, to }] = view.links
  assert.equal(
    overview({ ...view, links: [...view.links, { from: to, to: from, count: 1 }] }),
    null,
  )
})

test('C1 по документации сохраняет участников и связи на общем холсте до C4', async (t) => {
  const { p, request } = await project(t, { 'README.md': '# Проект' })
  const model = JSON.parse(await readFile(p.file, 'utf8'))
  model.plans = [
    {
      scope: '@canvas:@context',
      nodes: [
        { id: 'owner', name: 'Владелец', kind: 'person', description: '' },
        { id: 'mail', name: 'Почта', kind: 'external', description: '' },
      ],
      edges: [
        { source: '@plan:owner', target: '@system', label: 'Вход' },
        { source: '@system', target: '@plan:mail', label: '' },
        { source: '@plan:mail', target: '@plan:owner', label: 'Код' },
      ],
    },
  ]
  await writeFile(p.file, JSON.stringify(model))

  const context = await request({ scope: '@context' })
  const closed = frameAt(buildSequence(context), Infinity)
  const contextEdges = closed.edges.map((edge) => [edge.source, edge.target])
  assert.equal(contextEdges.length, 3)
  let view = await request()
  for (const level of ['C2', 'C3', 'C4']) {
    assert.equal(view.level, level)
    const opened = frameAt(buildSequence(view), Infinity)
    assert.equal(opened.frames[0].id, '@system')
    const [frame] = opened.frames
    const system = routeEndpoint('@system', new Map(), opened.frames)
    assert.equal(system.x - system.w, frame.x)
    assert.equal(system.y + system.h, frame.y + frame.height)
    const outside = opened.nodes.filter((n) => n.depth === -1)
    const outsideIds = outside.map((n) => n.id)
    const connections = opened.edges.map((edge) => [edge.source, edge.target])
    assert.deepEqual(outsideIds, ['@plan:owner', '@plan:mail'])
    assert.deepEqual(connections, contextEdges)
    if (level === 'C4') break
    view = await request({ scope: view.nodes.find((n) => n.expandable).id })
  }
})

async function deviceProject(t) {
  const { p, request } = await project(t, { 'README.md': '# Проект' })
  const model = JSON.parse(await readFile(p.file, 'utf8'))
  const clients = ['phone', 'web']
  const clientStores = clients.map((id) => ({
    id: id + '_db',
    systemId: '@plan:' + id,
    name: 'База ' + id,
    kind: 'database',
    description: '',
  }))
  model.plans = [
    {
      scope: '@canvas:@context',
      nodes: [{ id: 'owner', name: 'Владелец', kind: 'person', description: '' }],
      edges: clients.map((id) => ({
        source: '@plan:owner',
        target: '@plan:' + id,
        label: 'Вход',
      })),
    },
    {
      scope: '@canvas:',
      nodes: [
        { id: 'phone', name: 'Телефон', kind: 'mobile', description: '' },
        { id: 'web', name: 'Веб', kind: 'client', description: '' },
        { id: 'api', name: 'Сервер', kind: 'service', description: '' },
        ...clientStores,
      ],
      edges: clients.flatMap((id) => [
        { source: '@plan:' + id, target: '@plan:' + id + '_db', label: 'Запись' },
        { source: '@plan:' + id, target: '@plan:api', label: 'Обмен' },
      ]),
    },
    {
      scope: '@canvas:@plan:phone',
      labels: [{ id: '@plan:phone', name: 'Flutter', description: 'Клиент для телефона' }],
      nodes: [],
      edges: [],
    },
  ]
  return { p, request, model, clients }
}

function deviceComponents(client) {
  const app = '@plan:' + client
  const names = Array.from({ length: 7 }, (_, index) => client + '_' + index)
  const ids = names.map((name) => '@plan:' + name)
  const steps = ids.slice(1).map((target, index) => ({
    source: ids[index],
    target,
    label: 'Шаг',
  }))
  return {
    scope: '@canvas:@components:' + app,
    nodes: names.map((id) => ({ id, name: id, kind: 'component', description: '' })),
    edges: [
      ...steps,
      { source: '@plan:owner', target: ids[0], label: 'Вход' },
      { source: ids[5], target: app + '_db', label: 'Запись' },
      { source: ids[6], target: '@plan:api', label: 'Обмен' },
    ],
  }
}

test('Отдельные системы C1 сохраняют входы владельца без дублей на C2', async (t) => {
  const { p, request, model, clients } = await deviceProject(t)
  await writeFile(p.file, JSON.stringify(model))

  const context = await request({ scope: '@context' })
  const applications = await request()
  assert.equal(context.planOnly, true)
  assert.equal(applications.planOnly, true)
  const closed = frameAt(buildSequence(context), Infinity)
  const opened = frameAt(buildSequence(applications), Infinity)
  assert.equal(closed.nodes.length, 3)
  assert.equal(closed.edges.length, 2)
  assert.equal(opened.edges.length, 6)
  for (const client of clients) {
    const id = '@plan:' + client
    assert.ok(closed.nodes.some((n) => n.id === id && n.contextSystem))
    assert.equal(opened.nodes.filter((n) => n.id === id).length, 1)
    assert.ok(opened.edges.some((e) => e.source === '@plan:owner' && e.target === id))
    assert.equal(neighborhood(applications, id).inputs[0].name, 'Владелец')
    assert.ok(applications.nodes.find((n) => n.id === id).expandable)

    const device = await request({ scope: id })
    const diagram = frameAt(buildSequence(device), Infinity)
    assert.equal(device.level, 'C2')
    assert.equal(device.trail.at(-1).name, context.nodes.find((n) => n.id === id).name)
    assert.deepEqual(
      device.nodes.map((n) => n.id),
      [id, id + '_db'],
    )
    assert.equal(diagram.frames[0].key, id)
    assert.equal(new Set(diagram.nodes.map((n) => n.id)).size, 5)
    assert.equal(diagram.edges.length, 4)
    assert.ok(diagram.nodes.some((n) => n.contextSystem && n.id !== id && n.expandable))
    assert.equal(diagram.nodes.find((n) => n.id === '@plan:api').depth, -1)
    const synced = await request({ action: 'sync', scope: id, trail: ['@context', id] })
    assert.equal(synced.scope, id)
  }
  const phone = await request({ scope: '@plan:phone' })
  assert.equal(phone.nodes[0].name, 'Flutter')
  assert.equal(phone.canvas.links.find((l) => l.from === '@plan:owner').toName, 'Flutter')

  const [first] = phone.canvas.levels
  const both = await request({ scope: '@plan:web', expanded: [first.id] })
  const levels = both.canvas.levels
  assert.deepEqual(
    levels.map((level) => level.key),
    ['@plan:phone', '@plan:web'],
  )
  const expanded = levels.map((level) => level.id)
  const synced = await request({ action: 'sync', scope: '@plan:phone', expanded })
  for (const view of [both, synced]) {
    const diagram = buildSequence(view).model
    assert.equal(diagram.activeFrame.key, view.scope)
    assert.equal(diagram.frames.length, 2)
    assert.equal(diagram.nodes.length, 6)
    assert.equal(new Set(diagram.nodes.map((n) => n.id)).size, 6)
    assert.equal(diagram.edges.length, 6)
    for (const client of clients) {
      const id = '@plan:' + client
      const store = diagram.nodes.find((n) => n.id === id + '_db')
      assert.equal(store.frameKey, id)
      assert.ok(diagram.edges.some((e) => e.source === id && e.target === store.id))
    }
  }

  const [mobileFrame, webFrame] = levels
  assert.deepEqual(collapsedView(both, mobileFrame, '@plan:web_db'), {
    scope: '@plan:web',
    selection: '@plan:web_db',
    expanded: [webFrame.id],
  })
  assert.deepEqual(collapsedView(both, webFrame, '@plan:web_db'), {
    scope: '@plan:phone',
    selection: '',
    expanded: [mobileFrame.id],
  })
  assert.deepEqual(collapsedView(phone, first, ''), {
    scope: '@context',
    selection: '@plan:phone',
    expanded: [],
  })
})

test('Два плана C3 открываются вместе и не отменяют ручное сворачивание', async (t) => {
  const { p, request, model, clients } = await deviceProject(t)
  await writeFile(p.file, JSON.stringify(model))
  const snapshot = 'accepted'
  const phone = await request({ action: 'view', snapshot, scope: '@plan:phone' })
  assert.equal(phone.nodes[0].child, undefined)

  model.plans[0].showComponents = clients
  model.plans.push(...clients.map(deviceComponents))
  await writeFile(p.file, JSON.stringify(model))
  const sync = await request({ action: 'sync', snapshot, scope: phone.scope })
  const fresh = await request({ action: 'restore', snapshot, scope: '@context' })
  for (const view of [sync, fresh]) {
    assert.equal(view.level, 'C3')
    assert.equal(view.canvas.levels.length, 4)
    for (const narrow of [false, 'small']) {
      const diagram = buildSequence(view, '', false, narrow).model
      assert.equal(diagram.nodes.length, 18)
      assert.equal(diagram.edges.length, 18)
      const pairs = new Set(diagram.edges.map((e) => e.source + ' → ' + e.target))
      assert.equal(pairs.size, 18)
      for (const plan of model.plans.slice(-2)) {
        for (const { source, target } of plan.edges) {
          assert.ok(pairs.has(source + ' → ' + target), source + ' → ' + target)
        }
      }
    }
  }

  const expanded = sync.canvas.levels.map((frame) => frame.id)
  const parent = await request({ action: 'view', snapshot, scope: phone.scope, expanded })
  const store = neighborhood(parent, '@plan:phone_db')
  const sources = store.inputs.map((input) => input.id)
  assert.deepEqual(sources, ['@plan:phone_5'])
  assert.equal(buildSequence(parent).model.edges.length, 18)

  const web = sync.canvas.levels.find((frame) => frame.id === '@plan:web')
  const closed = collapsedView(sync, web, '')
  const next = await request({ action: 'sync', snapshot, presented: sync.presented, ...closed })
  assert.equal(next.canvas.levels.length, 3)
  assert.equal(buildSequence(next).model.edges.length, 12)
})

test('C1 содержит границу системы, вход и внешние вызовы, раскрытие не изменяет ручную схему', async (t) => {
  const { request, view, p } = await project(t, {
    ...example,
    'frontend/src/main.js': "createApp(App)\nfetch('https://catalog.example.org/items')",
  })
  const saved = await readFile(p.file, 'utf8')
  const context = await request({ scope: '@context' })
  assert.equal(context.level, 'C1')
  assert.equal(context.planOnly, false)
  assert.deepEqual(
    context.nodes.map((n) => n.kind),
    ['person', 'system', 'external'],
  )
  assert.equal(context.links[0].inferred, true)
  assert.equal(context.links[1].from, '@system')
  assert.equal(context.links[1].toName, 'catalog.example.org')
  assert.equal(context.links[1].refs[0].source.line, 2)
  const inside = await request({ scope: context.nodes.find((n) => n.expandable).id })
  assert.equal(inside.level, 'C2')
  assert.deepEqual(inside.nodes, view.nodes)
  const exterior = (model) =>
    model.nodes
      .filter((n) => ['person', 'external'].includes(n.kind))
      .map(({ id, x, y, w, h, depth, tech }) => ({ id, x, y, w, h, depth, tech }))
  for (const width of [false, true, 'small']) {
    const closed = buildSequence(context, '', false, width).model
    const opened = buildSequence(inside, '', false, width).model
    assert.deepEqual(exterior(opened), exterior(closed))
    assert.equal(closed.reserve.w, opened.frames[0].w)
    assert.equal(closed.reserve.h, opened.frames[0].h)
    assert.ok(exterior(closed).every((n) => n.depth === -1 && n.tech))
  }
  assert.ok(context.outline.nodes.every((n) => !n.source))
  assert.ok(context.outline.links.every((l) => !l.refs))
  assert.equal((await request({ action: 'export' })).context.nodes[1].id, '@system')
  assert.deepEqual(
    (await request({ scope: '@context', action: 'packet' })).nodes.find((n) => n.kind === 'system')
      .groups,
    view.nodes.map((n) => n.name),
  )
  assert.equal(await readFile(p.file, 'utf8'), saved)
})

test('Сборка расширяет один уровень без пересчёта позиций и без висячих стрелок', async (t) => {
  const { view } = await project(t)
  const plan = buildSequence(view)
  assert.equal(plan.steps.length, 3)
  const first = frameAt(plan, 0),
    web = frameAt(plan, 1),
    last = frameAt(plan, 2)
  assert.deepEqual(
    first.nodes.map((n) => n.kind),
    ['client', 'person'],
  )
  assert.deepEqual(
    first.edges.map((e) => e.label),
    ['Вход'],
  )
  assert.deepEqual(
    web.edges.map((e) => e.label),
    ['Вход', 'HTTP'],
  )
  assert.deepEqual(
    web.nodes.filter((n) => n.kind !== 'service'),
    first.nodes,
  )
  assert.deepEqual(
    last.nodes.filter((n) => n.kind !== 'database'),
    web.nodes,
  )
  assert.deepEqual(frameAt(plan, 0), first)
  assert.deepEqual(
    last.edges.map((e) => e.label),
    ['Вход', 'HTTP', 'Чтение'],
  )
  for (const frame of [first, web, last]) {
    const ids = new Set(frame.nodes.map((n) => n.id))
    assert.ok(frame.edges.every((e) => ids.has(e.source) && ids.has(e.target)))
  }
  const analysis = { blocks: [], relations: [{ id: view.links[1].id, reason: 'Читает данные.' }] }
  const ai = { ...view, analysis }
  assert.equal(stepText(ai, frameAt(buildSequence(ai), 0)), 'Читает данные.')
  assert.equal(view.level, 'C2')
})

test('Длинная связь между методами выходит в зазор и обходит соседний метод', () => {
  const from = { id: 'last', x: 0, y: 0, w: 106, h: 44 }
  const peer = { ...from, id: 'first', x: 300 }
  const to = { ...from, id: 'list', x: 220, y: 525 }
  const boxes = [from, peer, to, { ...to, id: 'available', y: 175 }, { ...to, id: 'count', y: 350 }]
  for (const start of [from, peer]) {
    const [path, labelX] = routeBetween(start, to, {
      source: start.id,
      target: to.id,
      data: { boxes, shift: 0 },
    })
    assert.ok(path.startsWith('M' + start.x + ' 49'))
    assert.ok(start === from ? labelX < to.x - to.w : labelX > to.x + to.w)
  }
})

test('Стрелка между колонками огибает карточку и заголовок открытого блока', () => {
  const from = { id: 'a', x: 0, y: 0, w: 78, h: 44 }
  const to = { ...from, id: 'b', x: 480 }
  const middle = { ...from, id: 'c', x: 220 }
  const frames = [{ x: -100, y: -140, width: 700, header: 80 }]
  const [path, x, y] = routeNested(from, to, [from, to, middle], frames)
  assert.ok(path.includes(' Q'))
  assert.ok(x > middle.x - middle.w && x < middle.x + middle.w)
  assert.ok(y >= middle.y + middle.h + 10)
})

test('Занятый выход C3 не уводит стрелку за соседнюю карточку', () => {
  const trial = { id: 'trial', x: 0, y: 118, w: 78, h: 41 }
  const plan = { ...trial, id: 'plan', y: 0 }
  // От проверки покупки уже идёт стрелка к прогнозу через верхний выход.
  const forecast = [
    { x: 0, y: 72 },
    { x: 0, y: 61 },
    { x: 184, y: 61 },
    { x: 184, y: 72 },
  ]
  const tracks = [forecast]
  routeNested(trial, plan, [trial, plan], [], tracks)
  const route = tracks[1]
  assert.ok(route)
  for (const point of route) {
    const withinWidth = Math.abs(point.x - plan.x) < plan.w
    if (withinWidth) assert.ok(point.y > plan.y + plan.h)
  }
})

test('Большой уровень раскрывается целиком без страниц, наложений и посторонних узлов', () => {
  const nodes = Array.from({ length: 1921 }, (_, i) => ({
    id: 'f' + i,
    name: 'file' + i,
    kind: 'file',
  }))
  const links = nodes.slice(1).map(({ id, name }, i) => ({
    id: 'l' + i,
    from: i % 2 ? id : 'f0',
    to: i % 2 ? 'f0' : id,
    fromName: i % 2 ? name : nodes[0].name,
    toName: i % 2 ? nodes[0].name : name,
    type: 'IMPORTS',
    count: 1,
    refs: [],
  }))
  links.unshift({ ...links[0], id: 'external', to: 'other', toName: 'Другой компонент' })
  const view = { level: 'C4', nodes, links }
  const close = buildSequence(view, 'f0')
  assert.equal(close.model.nodes.length, 7)
  assert.ok(close.model.nodes.some((n) => n.outside))
  const plan = buildSequence(view, 'f0', true)
  assert.equal(plan.steps.length, 1)
  assert.equal(plan.model.hub, 'f0')
  const visible = frameAt(plan, 0)
  assert.deepEqual(new Set(visible.nodes.map((n) => n.id)), new Set(nodes.map((n) => n.id)))
  assert.equal(visible.edges.length, 6)
  assert.ok(visible.edges.every((e) => e.target !== 'other' && [e.source, e.target].includes('f0')))
  assert.equal(plan.graph.links.length, links.length)
  assert.equal(new Set(visible.nodes.map(({ x, y }) => x + ',' + y)).size, nodes.length)
  const end = buildSequence(view, 'f1920', true)
  assert.equal(end.model.hub, 'f1920')
  assert.equal(end.model.edges.length, 1)
})

test('Сводный прогресс не рассылает пути и определения при индексации', async (t) => {
  const { p } = await project(
    t,
    Object.fromEntries(
      Array.from({ length: 180 }, (_, i) => ['src/' + i + '.js', 'function f(){}']),
    ),
  )
  const events = []
  const progress = (_title, _detail, data) => {
    if (data) events.push(data)
  }
  progress.summaryOnly = true
  await scan(p.root, undefined, progress)
  const counts = events.filter((event) => event.stage === 'files')
  assert.equal(counts[0].done, 0)
  assert.equal(counts.at(-1).done, 180)
  assert.equal(events.at(-1).stage, 'links')
  assert.ok(events.every((event) => !event.inventory && !event.batch && !event.file))
  assert.deepEqual(
    counts,
    counts.toSorted((a, b) => a.done - b.done),
  )
})

test('FastAPI отличает два именованных роутера из одного файла и пустой путь обработчика', async (t) => {
  const { view } = await project(t, {
    'backend/main.py':
      "from routers import public, protected as internal\napp=FastAPI()\napp.include_router(public,prefix='/api')\napp.include_router(internal,prefix='/admin')",
    'backend/routers.py':
      "public=APIRouter(prefix='/people')\nprotected=APIRouter(prefix='/people')\n@public.get('')\ndef people():\n    return []\n@protected.get('')\ndef all_people():\n    return []",
    'web/main.js': "fetch('/api/people')\nfetch('/admin/people')",
  })
  const link = view.links.find((l) => l.type === 'HTTP_REQUEST')
  assert.deepEqual(
    link.refs.map((r) => [r.route.endpoint, r.target.line]),
    [
      ['GET /api/people', 4],
      ['GET /admin/people', 7],
    ],
  )
})

test('Тестовые модули Rust и SQL без известного подключения не создают фиктивные базы', async (t) => {
  const { view, request, p } = await project(t, {
    'src/main.rs': [
      'fn main() { sqlx::query("SELECT 1"); }',
      '#[cfg(test)]',
      'mod tests {',
      '    fn helper() { sqlx::query("DELETE FROM fake"); }',
      '}',
      '#[tokio::test]',
      'async fn runs() { sqlx::query("UPDATE fake SET value=1"); }',
    ].join('\n'),
    'src/tests.rs': 'fn fake() { sqlx::query("INSERT INTO fake VALUES(1)"); }',
  })
  assert.equal(view.stats.unboundSQL, 1)
  assert.equal(
    view.nodes.some((n) => n.kind === 'database'),
    false,
  )
  assert.equal(view.gaps.find((g) => g.type === 'SQL').line, 1)
  assert.equal(p.hierarchy.files.find((f) => f.file === 'src/tests.rs').support, true)
  assert.equal(
    p.hierarchy.files.find((f) => f.file === 'src/main.rs').methods.filter((m) => m.testOnly)
      .length,
    2,
  )
  const inner = await request({ scope: view.nodes[0].id })
  assert.equal(
    inner.links.some((e) => e.type === 'WRITES' || e.type === 'READS'),
    false,
  )
})

const catalog = {
  'frontend/app.js': "createApp(App)\nfunction show(){return fetch('/books')}",
  'backend/main.py':
    "from fastapi import FastAPI\nfrom services.catalog import Catalog\napp=FastAPI()\n@app.get('/books')\ndef books():\n    return Catalog().products()",
  'backend/services/catalog.py':
    "class Catalog:\n    def products(self):\n        return ['Atlas']\n\n    def count(self):\n        return len(self.products())\n",
}
test('Пояснение выбора привязано к классу, методу, диапазону и версии кода', async (t) => {
  const file = 'backend/services/catalog.py'
  const source = catalog[file] + 'password = "hidden-value"'
  const { view, request } = await project(t, { ...catalog, [file]: source })
  const scope = 'file:' + file
  const [type] = (await request({ scope })).nodes
  const methods = await request({ scope: type.id })
  const base = {
    action: 'explain-selection',
    signature: view.signature,
    version: view.version,
    generate: true,
  }
  const targets = []
  function run(schema, prompt) {
    assert.doesNotMatch(prompt, /hidden-value/)
    const { target, rows } = JSON.parse(prompt.split('\n').at(-1))
    targets.push(target)
    const ref = rows.find((row) => row.line === target.line)
    return { what: 'Подсчёт', why: 'Размер каталога', connections: '', refs: [ref.i] }
  }
  await request({ ...base, scope, selection: type.id }, run)
  await request({ ...base, scope: type.id, selection: methods.nodes[1].id }, run)
  const focus = { ...base, file, line: 5, end: 6 }
  const snippet = await request({ ...focus, action: 'code' })
  assert.equal(snippet.end, 6)
  const answer = await request(focus, run)
  assert.deepEqual(answer.sources, [{ file, line: 5 }])
  assert.deepEqual(await request(focus, run), answer)
  assert.deepEqual(
    targets.map((target) => target.kind),
    ['class', 'method', 'fragment'],
  )
  assert.equal(targets[2].name, 'count')

  const profiles = [
    { engine: 'one', effort: 'low' },
    { engine: 'one', effort: 'high' },
    { engine: 'two', effort: 'high' },
  ]
  for (const settings of profiles) {
    const next = { ...focus, settings }
    assert.deepEqual(await request({ ...next, generate: false }, assert.fail), {})
    const actual = { ...settings, engine: settings.engine + '-cli' }
    const explained = await request(next, (schema, prompt, signal, options) => {
      assert.equal(options.engine, settings.engine)
      assert.equal(options.effort, settings.effort)
      options.onRuntime(actual)
      return run(schema, prompt)
    })
    assert.deepEqual(explained.runtime, actual)
    assert.deepEqual(await request(next, assert.fail), explained)
  }
  assert.deepEqual(await request(focus, assert.fail), answer)
  await assert.rejects(
    request({ ...focus, settings: { effort: [] } }, assert.fail),
    /Проверьте модель/,
  )

  assert.deepEqual(await request({ ...focus, line: 6, generate: false }, assert.fail), {})
  await assert.rejects(request({ ...base, file, line: 7 }, assert.fail), /нет доступного/)
  await assert.rejects(request({ ...focus, end: 3 }, assert.fail), /вне файла/)
  await assert.rejects(request({ ...focus, version: 'old' }, assert.fail), /изменились/)
  await assert.rejects(
    request({ ...focus, line: 6 }, (...args) => ({ ...run(...args), refs: [999] })),
    /вне полученного кода/,
  )
  await assert.rejects(
    request({ ...focus, line: 6 }, (...args) => ({ ...run(...args), refs: [0] })),
    /ИИ не сослался/,
  )
  const controller = new AbortController()
  function cancel(...args) {
    controller.abort()
    return run(...args)
  }
  const single = { ...focus, line: 6 }
  await assert.rejects(request(single, cancel, controller.signal), { name: 'AbortError' })
  assert.deepEqual(await request({ ...single, generate: false }, assert.fail), {})
})

test('Контекст родителей не пропадает при переходах C1 → C4, поиск открывает класс и метод', async (t) => {
  const { view, request } = await project(t, catalog)
  assert.equal(view.parents[0].id, '@system')
  const paths = await request({ action: 'inventory' })
  const file = paths.find((f) => f.file.endsWith('catalog.py'))
  assert.equal(file.expandable, true)
  const inside = await request({ scope: file.id })
  const type = inside.nodes.find((n) => n.kind === 'class')
  assert.equal(type.name, 'Catalog')
  assert.equal(type.methods, 2)
  const methods = await request({ scope: type.id })
  assert.equal(methods.level, 'C4')
  assert.equal(methods.file, file.file)
  assert.equal(methods.className, 'Catalog')
  assert.deepEqual(
    methods.nodes.map((n) => n.name),
    ['products', 'count'],
  )
  assert.deepEqual(
    methods.links.filter((l) => l.type === 'CALLS').map((l) => [l.fromName, l.toName]),
    [['count', 'products']],
  )
  assert.ok(
    methods.parents.some((p) => p.level === 'C2' && p.links.some((l) => l.type === 'HTTP_REQUEST')),
  )
  assert.ok(methods.parents.every((p) => p.links.every((l) => l.from === p.id || l.to === p.id)))
  const [hit] = await request({ action: 'search', query: 'products' })
  assert.equal(hit.scope, type.id)
  assert.equal(hit.method, methods.nodes[0].id)
  assert.equal(hit.line, 2)
  const packet = await request({ action: 'packet', scope: '@context' })
  assert.equal(packet.internal[0].action, 'HTTP')
})

test('Сохранение кода автоматически раскрывает новую связь на завершённом шаге и сохраняет выбор после вставки строк', async (t) => {
  const { p, request } = await project(t, catalog)
  const file = 'backend/services/catalog.py'
  const [type] = (await request({ scope: 'file:' + file })).nodes
  const original = await request({ scope: type.id })
  const source =
    catalog[file].replace('Atlas', 'Solaris') +
    '\n    def available(self):\n        return self.count()>0\n'
  await writeFile(join(p.root, file), source)
  p.at = 0
  const current = await request({ action: 'sync', scope: type.id, signature: original.signature })
  assert.equal(current.nodes.length, 3)
  const state = reconcileSelection(original, current, {
    position: buildSequence(original).steps.length - 1,
    selection: original.nodes[0].id,
    playing: false,
  })
  assert.equal(state.position, Infinity)
  const complete = frameAt(buildSequence(current), state.position)
  assert.equal(complete.nodes.filter((n) => n.kind === 'method').length, 3)
  assert.ok(complete.nodes.some((n) => n.kind === 'person'))
  assert.ok(
    complete.edges.some((e) =>
      e.items.some((l) => l.fromName === 'available' && l.toName === 'count'),
    ),
  )
  const { changes } = await request({ action: 'changes' })
  assert.equal(changes.length, 2)
  assert.equal(changes[0].type, 'Catalog')
  assert.equal(changes[0].method, 'products')
  assert.equal(changes[1].method, 'available')
  assert.equal(changes[1].focusLine, 8)
  assert.equal(changes[0].line, 3)
  assert.deepEqual(changes[0].before, ["        return ['Atlas']"])
  assert.deepEqual(changes[0].after, ["        return ['Solaris']"])
  const result = await request(
    { action: 'explain-change', id: changes[0].id },
    async (_, prompt) => {
      assert.ok(prompt.includes('Solaris'))
      assert.ok(!prompt.includes('FastAPI'))
      return { technical: 'Замена названия.', product: 'Изменён пример книги.' }
    },
  )
  assert.equal(result.technical, 'Замена названия.')
  const changeRequest = { action: 'explain-change', id: changes[0].id }
  const settings = { engine: 'other', effort: 'low' }
  const revised = await request({ ...changeRequest, settings }, (_, prompt, signal, options) => {
    assert.equal(options.engine, settings.engine)
    assert.equal(options.effort, settings.effort)
    options.onRuntime(settings)
    return { technical: 'Изменена книга.', product: 'В каталоге другой пример.' }
  })
  assert.deepEqual(revised.runtime, settings)
  assert.deepEqual(await request({ ...changeRequest, settings }, assert.fail), revised)

  await writeFile(join(p.root, file), '\n' + source)
  p.at = 0
  const shifted = await request({ action: 'sync', scope: type.id })
  assert.notEqual(shifted.nodes[0].id, state.selection)
  assert.equal(reconcileSelection(current, shifted, state).selection, shifted.nodes[0].id)
  await assert.rejects(
    request({ action: 'explain-change', id: changes[0].id }, () => assert.fail()),
    /изменилась/,
  )
  await rm(join(p.root, file))
  p.at = 0
  const back = await request({
    action: 'sync',
    scope: type.id,
    trail: shifted.trail.map((n) => n.id),
  })
  assert.equal(back.level, 'C3')
  assert.equal((await request({ action: 'changes' })).changes[0].kind, 'deleted')
  assert.ok(!(await request({ action: 'inventory' })).some((n) => n.file === file))
})

test('Добавленные файлы видны в истории, защищённые строки скрыты, отменённая интерпретация не сохраняется', async (t) => {
  const { p, request } = await project(t, catalog)
  await writeFile(
    join(p.root, 'backend/other.py'),
    "password = 'DO_NOT_SHOW'\ndef foo(): return 2\n",
  )
  p.at = 0
  const { changes } = await request({ action: 'changes' })
  assert.equal(changes[0].kind, 'added')
  assert.equal(changes[0].added, 2)
  assert.doesNotMatch(JSON.stringify(changes), /DO_NOT_SHOW/)
  const stop = new AbortController()
  await assert.rejects(
    request(
      { action: 'explain-change', id: changes[0].id },
      async (_, prompt) => {
        assert.doesNotMatch(prompt, /DO_NOT_SHOW/)
        stop.abort()
        return { technical: 'Отмена', product: 'Отмена' }
      },
      stop.signal,
    ),
    { name: 'AbortError' },
  )
  assert.equal(changes[0].hypothesis, undefined)
})

test('Сбой диалога и ответ без ссылок дают один изолированный повтор, отмена прерывает повторы', async (t) => {
  const { view, request } = await project(t)
  const body = { action: 'analyze', mode: 'auto', signature: view.signature, retry: true }
  const modes = []
  const ok = await request(body, async (_, prompt, signal, opts, session) => {
    modes.push(session ? 'session' : 'once')
    return session ? { ...reply, blocks: [] } : reply
  })
  assert.equal(ok.analysis.mode, 'once')
  assert.deepEqual(modes, ['session', 'once'])
  const stop = new AbortController()
  let n = 0
  await assert.rejects(
    request(
      body,
      async () => {
        n++
        stop.abort()
        throw Error('сбой')
      },
      stop.signal,
    ),
    { name: 'AbortError' },
  )
  assert.equal(n, 1)
  assert.equal((await request()).analysis.summary, reply.summary)
  assert.equal(
    (
      await request(body, async (_, prompt, signal, opts, session) => {
        if (session) throw Error('resume')
        return reply
      })
    ).analysis.mode,
    'once',
  )
})

test('Ручной план дополняет холст, сохраняется после перезапуска и не подмешивается к основаниям ИИ', async (t) => {
  const { p, view, request } = await project(t, catalog)
  const saved = JSON.parse(await readFile(p.file, 'utf8'))
  const node = {
    id: 'future',
    name: 'Планируемая доставка',
    description: '',
    tech: '',
    kind: 'service',
    x: 0,
    y: 0,
  }
  saved.nodes.push(node)
  saved.edges.push({ source: view.nodes[1].id, target: 'future', label: 'Уведомить' })
  saved.c4.components.push({
    id: 'dispatch',
    unit: 'future',
    name: 'Отправка',
    description: 'Сборка',
    functions: [],
    links: [],
  })
  saved.plans = [
    {
      scope: 'future/dispatch/classes',
      nodes: [{ id: 'carrier', name: 'Carrier', description: '' }],
      edges: [],
    },
    {
      scope: 'future/dispatch/methods/@plan:carrier',
      nodes: [{ id: 'deliver', name: 'deliver', description: '' }],
      edges: [],
    },
  ]
  const source = JSON.stringify(saved)
  await writeFile(p.file, source)
  const next = await request({ action: 'sync' })
  assert.ok(next.nodes.find((n) => n.id === 'future').planned)
  assert.equal(next.links.find((l) => l.to === 'future').planned, true)
  assert.doesNotMatch(JSON.stringify(await request({ action: 'packet' })), /Планируемая доставка/)
  const inside = await request({ scope: 'future' })
  assert.equal(inside.nodes[0].name, 'Отправка')
  const classes = await request({ scope: inside.nodes[0].id })
  assert.equal(classes.nodes[0].name, 'Carrier')
  assert.ok(classes.nodes[0].expandable)
  const methods = await request({ scope: classes.nodes[0].id })
  assert.equal(methods.nodes[0].name, 'deliver')
  assert.equal(methods.nodes[0].kind, 'method')
  assert.equal(methods.className, 'Carrier')
  const reopened = await hierarchyRequest({ root: p.root, file: p.file }, {})
  assert.equal(reopened.nodes.find((n) => n.id === 'future').planned, true)
  assert.equal(await readFile(p.file, 'utf8'), source)
})

test('SQLx находит отдельное основание для PostgreSQL и не приписывает пул случайному запросу или тесту', async (t) => {
  const { view } = await project(t, {
    'src/main.rs': [
      'async fn main(){',
      '  let pool = sqlx::postgres::PgPoolOptions::new()',
      '    .max_connections(3)',
      '    .connect(&config.url).await?;',
      '  sqlx::query("SELECT 1");',
      '}',
      '#[cfg(test)]',
      'mod tests { async fn setup(){ PgConnection::connect_with(&test).await; } }',
    ].join('\n'),
  })
  const db = view.nodes.filter((n) => n.kind === 'database')
  assert.equal(db.length, 1)
  const [link] = view.links.filter((l) => l.action === 'Подключение')
  assert.equal(link.count, 1)
  assert.equal(link.refs[0].source.line, 4)
  assert.equal(view.stats.unboundSQL, 1)
})

const rustCatalog = {
  'backend/Cargo.toml': '[package]\nname = "test-service"\n[dependencies]\naxum = "0.8"',
  'backend/src/database.rs': [
    'static M: Migrator = sqlx::migrate!();',
    'pub async fn connect() { open().await; }',
    'async fn open() { PgConnection::connect_with(options).await; }',
    'pub fn schema() -> String { String::new() }',
  ].join('\n'),
  'backend/src/main.rs': [
    'async fn main() {',
    '    test_service::database::connect().await;',
    '    let name = format!("{}", test_service::database::schema());',
    '    other_package::database::connect().await;',
    '}',
  ].join('\n'),
  'backend/src/lib.rs': 'pub mod database;\npub mod pg;\npub fn check() { database::schema(); }',
  'backend/src/pg.rs': 'pub fn query(sql: &str) { sqlx::query(sql); }',
  'backend/src/tasks/mod.rs': [
    'pub fn save() {',
    '    super::database::schema();',
    '    crate::pg::query(',
    '        r#"INSERT INTO items(id) SELECT id FROM people WHERE name = \'FROM ignored\'"#,',
    '    );',
    '    sqlx::query_as::<_, Item>("SELECT * FROM items");',
    '}',
    '#[test]',
    'fn fake() { crate::pg::query("DELETE FROM people"); }',
  ].join('\n'),
  'backend/migrations/001_init.sql': [
    '-- CREATE TABLE invisible (password text);',
    'CREATE TABLE IF NOT EXISTS people (id uuid PRIMARY KEY, name text);',
    'CREATE TABLE items (',
    '  id uuid, total numeric(10, 2), obsolete text,',
    '  CONSTRAINT uq UNIQUE (id,total)',
    ');',
    'CREATE TABLE ignored (id integer);',
    'CREATE TEMP TABLE scratch (id integer);',
    'CREATE TABLE old (id integer);',
  ].join('\n'),
  'backend/migrations/002_change.up.sql': [
    'DROP TABLE IF EXISTS old;',
    "ALTER TABLE items ADD COLUMN IF NOT EXISTS note text DEFAULT 'secret-value', DROP COLUMN obsolete;",
    'ALTER TABLE items RENAME COLUMN total TO balance;',
  ].join('\n'),
  'backend/migrations/002_change.down.sql': 'DROP TABLE items;',
  'other/migrations/001_init.sql': 'CREATE TABLE unrelated (x text);',
}

test('Rust и SQLx сохраняют путь до подключения, таблицы, строки полей и обращения через обёртку', async (t) => {
  const { p, view, request } = await project(t, rustCatalog)
  const { hierarchy: map } = p
  const db = view.nodes.find((n) => n.kind === 'database')
  assert.ok(db.expandable)
  assert.equal(db.tableCount, 3)
  const inbound = map.links.filter(
    (e) =>
      e.type === 'CALLS' &&
      e.target.file === 'backend/src/database.rs' &&
      e.source.file !== e.target.file,
  )
  assert.deepEqual(
    inbound.map((e) => [e.source.file, e.source.line, e.target.line]),
    [
      ['backend/src/lib.rs', 3, 4],
      ['backend/src/main.rs', 2, 2],
      ['backend/src/main.rs', 3, 4],
      ['backend/src/tasks/mod.rs', 2, 4],
    ],
  )
  const tables = await request({ scope: db.id })
  const rows = tables.nodes.filter((n) => n.kind === 'table')
  assert.deepEqual(
    rows.map((n) => n.name),
    ['ignored', 'items', 'people'],
  )
  const item = rows[1]
  assert.deepEqual(
    item.columns.map((c) => [c.name, c.type, c.source.line]),
    [
      ['id', 'uuid', 4],
      ['note', 'text', 2],
      ['balance', 'numeric(10, 2)', 3],
    ],
  )
  assert.equal(item.columns[1].source.file, 'backend/migrations/002_change.up.sql')
  assert.equal(searchHierarchy(map, 'items')[0].method, item.id)
  assert.equal(searchHierarchy(map, 'items')[0].scope, db.id)
  assert.doesNotMatch(JSON.stringify(map), /secret-value|INSERT INTO|SELECT \*/)
  const sql = map.links.filter((e) => e.to.startsWith('table:'))
  assert.deepEqual(
    sql.map((e) => [e.type, e.to.split(':').at(-1), e.source.line]),
    [
      ['WRITES', 'items', 3],
      ['READS', 'people', 3],
      ['READS', 'items', 6],
    ],
  )
  assert.equal(sql[0].via.file, 'backend/src/pg.rs')
  assert.equal(sql[0].target.line, 3)
  const diagram = buildSequence(tables).model
  assert.ok(diagram.edges.some((e) => e.target === item.id))
  assert.ok(diagram.edges.some((e) => e.target === '@body:' + db.id))
  const file = await request({ scope: 'file:backend/src/database.rs', expanded: [db.id] })
  const nested = buildSequence(file).model
  assert.ok(nested.links.some((e) => e.toName === 'connect' && e.type === 'CALLS'))
  assert.ok(nested.links.some((e) => e.fromName === 'open' && e.to === '@body:' + db.id))
  assert.equal(nested.frames.find((f) => f.id === db.id).total, 3)
})

test('SQL в константе и групповой use ведут к таблице и обеим строкам исходника', async (t) => {
  const { p, view, request } = await project(t, {
    ...rustCatalog,
    'backend/src/tasks/sync.rs': [
      'use crate::{ App, pg, services::{other, helper} };',
      'pub fn sync() { pg::query(SYNC); }',
      'const SYNC: &str = "SELECT id FROM people";',
      'const UNUSED: &str = "DELETE FROM ignored";',
      'pub fn skip() { other::query(UNUSED); }',
    ].join('\n'),
  })
  const db = view.nodes.find((n) => n.kind === 'database')
  const result = await request({ scope: db.id })
  const links = p.hierarchy.links.filter(
    (l) => l.source.file.endsWith('/sync.rs') && l.to.startsWith('table:'),
  )
  assert.equal(links.length, 1)
  const edge = links[0]
  assert.equal(edge.to, 'table:' + db.id + ':people')
  assert.equal(edge.source.line, 2)
  assert.equal(edge.statement.line, 3)
  assert.equal(edge.via.file, 'backend/src/pg.rs')
  assert.ok(result.links.some((l) => l.refs.some((r) => r.statement?.line === 3)))
  assert.doesNotMatch(JSON.stringify(p.hierarchy), /SELECT id FROM people|DELETE FROM ignored/)
})

test('Области PostgreSQL раскрываются до таблиц. ИИ распределяет весь каталог и сохраняет только проверенный результат', async (t) => {
  const { p, view, request } = await project(t, {
    ...rustCatalog,
    'backend/migrations/003_scopes.sql': Array.from(
      { length: 12 },
      (_, i) => 'CREATE TABLE ' + (i < 6 ? 'teams' : 'projects') + '_' + i + ' (id uuid);',
    ).join('\n'),
  })
  const db = view.nodes.find((n) => n.kind === 'database')
  const catalog = await request({ scope: db.id })
  const groups = catalog.nodes.filter((n) => n.kind === 'area')
  assert.ok(groups.length >= 2)
  assert.equal(catalog.tableIndex.length, 15)
  const overview = buildSequence(catalog).model
  const cells = overview.nodes.filter((n) => n.kind === 'area')
  assert.equal(cells.length, groups.length)
  assert.ok(new Set(cells.map((n) => n.x)).size > 1)
  const item = catalog.tableIndex.find((t) => t.name === 'items')
  const sibling = groups.find((g) => g.id !== item.scope)
  const detail = await request({ scope: item.scope, expanded: [sibling.id] })
  assert.equal(detail.level, 'C4')
  assert.ok(detail.nodes.some((n) => n.id === item.id && n.kind === 'table'))
  assert.ok(detail.canvas.levels.some((l) => l.key === sibling.id))
  const model = buildSequence(detail, item.id).model
  assert.ok(model.edges.some((e) => e.target === item.id))
  const open = model.frames.filter((f) => f.kind === 'area')
  const closed = model.nodes.filter((n) => n.kind === 'area' || n.body)
  assert.equal(open.length, 2)
  assert.ok(open.every((f) => closed.every((n) => n.y + n.h < f.y)))
  assert.ok(open[0].y + open[0].height < open[1].y)
  const boxes = new Map(
    model.nodes.map((n) => [
      n.id,
      {
        ...n,
        x: n.x + n.w / 2,
        y: n.y + n.h / 2,
        w: n.w / 2,
        h: n.h / 2,
      },
    ]),
  )
  const paths = nestedRoutes(model.edges, boxes, model.frames)
  const sql = model.edges.filter((e) => ['area', 'table'].includes(boxes.get(e.target)?.kind))
  assert.ok(sql.length >= 2)
  const bus = paths.get(sql[0]).bus
  assert.ok(bus)
  assert.ok(sql.every((e) => paths.get(e).bus === bus))
  const together = await request({ scope: item.scope, expanded: groups.map((g) => g.id) })
  const grid = buildSequence(together).model
  const panels = grid.frames.filter((f) => f.kind === 'area')
  assert.equal(panels.length, groups.length)
  assert.ok(new Set(panels.map((f) => f.x)).size > 1)
  assert.ok(
    panels.every((a) =>
      panels.every(
        (b) =>
          a === b || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
      ),
    ),
  )
  const body = {
    scope: db.id,
    action: 'analyze',
    signature: view.signature,
    mode: 'once',
    retry: true,
  }
  const prior = await readFile(view.path, 'utf8')
  const answer = {
    summary: 'Области по владельцам записи.',
    groups: [
      { name: 'Команды', purpose: 'Планирование команд', tables: [0, 1] },
      { name: 'Задачи', purpose: 'Учёт работы', tables: [1, 2] },
    ],
  }
  await assert.rejects(
    request(body, async () => answer),
    /группировк/,
  )
  assert.equal(await readFile(view.path, 'utf8'), prior)
  const good = await request(body, async (schema, prompt, signal, options, session) => {
    assert.equal(session, null)
    const rows = JSON.parse(prompt.split('\n').at(-1))
    assert.equal(rows.length, 15)
    assert.match(prompt, /tasks\/mod.rs/)
    assert.match(prompt, /Для обзора базы выдели предметные области/)
    assert.doesNotMatch(prompt, /INSERT INTO|secret-value/)
    const team = (t) => t.name.startsWith('teams_')
    answer.groups[0].tables = rows.filter(team).map((t) => t.i)
    answer.groups[1].tables = rows.filter((t) => !team(t)).map((t) => t.i)
    return answer
  })
  assert.deepEqual(
    good.nodes.filter((n) => n.kind === 'area').map((n) => n.tableCount),
    [6, 9],
  )
  const active = good.tableIndex.find((t) => t.name === 'items')
  assert.equal(active.area, 'Задачи')
  assert.equal(searchHierarchy(p.hierarchy, 'items')[0].scope, active.scope)
  const next = await request({ scope: active.scope })
  assert.ok(next.links.some((l) => l.to === active.id && l.type === 'WRITES'))
  assert.ok(next.canvas.levels.some((l) => l.id === db.id))
  const cold = { root: p.root, file: p.file }
  const restored = await hierarchyRequest(cold, {
    action: 'restore',
    scope: db.id,
    snapshot: 'accepted',
  })
  assert.equal(cold.index, undefined)
  assert.deepEqual(restored.tableIndex, good.tableIndex)
  assert.equal(restored.analysis.tableAreas.length, 2)
  const saved = await readFile(view.path, 'utf8')
  answer.groups[0].tables[0] = 100
  await assert.rejects(
    request({ ...body, mode: 'thread' }, async (...args) => {
      assert.ok(args[4])
      return answer
    }),
    /группировк/,
  )
  assert.equal(await readFile(view.path, 'utf8'), saved)
})

test('Два пула в пакете не получают произвольных связей с одним SQL-запросом', async (t) => {
  const { p } = await project(t, {
    ...rustCatalog,
    'backend/src/other.rs': 'pub fn open(){ PgPool::connect(uri); }',
  })
  assert.equal(p.hierarchy.tables.length, 3)
  assert.ok(!p.hierarchy.links.some((l) => l.to.startsWith('table:')))
})

test('Каталог SQL сохраняет ключи и обе стороны связи после переименования', async (t) => {
  const file = 'backend/migrations/003_links.sql'
  const { p, request } = await project(t, {
    ...rustCatalog,
    [file]: [
      'ALTER TABLE items ADD COLUMN buyer uuid REFERENCES people(id);',
      'ALTER TABLE items ADD CONSTRAINT old_fk FOREIGN KEY (id) REFERENCES people(id);',
      'ALTER TABLE items DROP CONSTRAINT old_fk;',
      'ALTER TABLE people RENAME COLUMN id TO code;',
      'ALTER TABLE items RENAME COLUMN buyer TO customer_id;',
      'ALTER TABLE people RENAME TO customers;',
    ].join('\n'),
  })
  const [hit] = searchHierarchy(p.hierarchy, 'customer_id')
  assert.equal(hit.name, 'items.customer_id')
  const view = await request({ scope: hit.scope })
  const item = view.nodes.find((n) => n.id === hit.method)
  const customer = view.nodes.find((n) => n.name === 'customers')
  assert.deepEqual(customer.primary, ['code'])
  assert.equal(item.relations.length, 1)
  const [key] = item.relations
  assert.equal(key.id, customer.id)
  assert.deepEqual(key.fields, ['customer_id'])
  assert.deepEqual(key.keys, ['code'])
  assert.deepEqual(key.source, { file, line: 1 })
  assert.equal(customer.relations[0].incoming, true)
})

test('Структура из schema.sql требует единственной базы приложения', async (t) => {
  const files = {
    'backend/main.js':
      "const db = connect('postgres://local/one')\n" + "db.query('SELECT id FROM people')",
    'backend/schema.sql': 'CREATE TABLE people (id uuid PRIMARY KEY);',
  }
  const single = await project(t, files)
  assert.equal(single.p.hierarchy.tables[0]?.inferredDatabase, true)
  const multiple = await project(t, {
    ...files,
    'backend/other.js':
      "const second = connect('postgres://local/two')\n" + "second.query('SELECT id FROM people')",
  })
  assert.deepEqual(multiple.p.hierarchy.tables, [])
})

test('Снимок EF связывает физические поля только с подходящим контекстом', async (t) => {
  const file = 'backend/Migrations/OrdersModelSnapshot.cs'
  const files = {
    'backend/Program.cs': [
      'var options = new DbContextOptionsBuilder<Orders>();',
      'options.UseNpgsql(url);',
    ].join('\n'),
    [file]: [
      '[DbContext(typeof(Orders))]',
      'modelBuilder.Entity("Shop.Order", b => {',
      '    b.Property<Guid>("ClientId").HasColumnName("buyer");',
      '    b.ToTable("orders", "shop");',
      '});',
      'modelBuilder.Entity("Shop.Customer", b => {',
      '    b.Property<Guid>("Id").HasColumnName("code");',
      '    b.HasKey("Id");',
      '    b.ToTable("customers", "shop");',
      '});',
      'modelBuilder.Entity("Shop.Order", b => {',
      '    b.HasOne("Shop.Customer", null).WithMany().HasForeignKey("ClientId");',
      '});',
    ].join('\n'),
  }
  const { p, request } = await project(t, files)
  const [hit] = searchHierarchy(p.hierarchy, 'ClientId')
  assert.equal(hit.name, 'orders.buyer')
  const catalog = await request({ scope: hit.scope })
  const order = catalog.nodes.find((n) => n.id === hit.method)
  assert.equal(order.entity, 'Shop.Order')
  assert.deepEqual(order.relations[0].source, { file, line: 12 })
  assert.deepEqual(order.relations[0].keys, ['code'])
  const selection = {
    action: 'explain-selection',
    scope: hit.scope,
    selection: order.id,
    version: catalog.version,
    signature: catalog.signature,
    generate: true,
  }
  const answer = await request(selection, (schema, prompt) => {
    const { rows } = JSON.parse(prompt.split('\n').at(-1))
    assert.deepEqual(
      rows.map((row) => row.line),
      [4, 12, 3],
    )
    assert.equal(rows[1].code, 'orders(buyer) → customers(code)')
    return { what: 'Заказ', why: 'Связь с покупателем', connections: '', refs: [1] }
  })
  assert.deepEqual(answer.sources, [{ file, line: 12 }])
  const foreign = files[file].replace('typeof(Orders)', 'typeof(Other)')
  const other = await project(t, { ...files, [file]: foreign })
  assert.deepEqual(other.p.hierarchy.tables, [])
})

test('Архив IndexedDB показывает поля переданного объекта без значений записи', async (t) => {
  const { p } = await project(t, {
    'frontend/src/store.js': [
      'export function save(value) {',
      "  const db = indexedDB.open('history', 1)",
      "  db.result.createObjectStore('records', { keyPath: 'id' })",
      "  transaction.objectStore('records').put(value)",
      '}',
      'function snapshot(id) {',
      "  return { id, title: 'private-value' }",
      '}',
      'export function archive(id) { return save(snapshot(id)) }',
    ].join('\n'),
  })
  const [store] = p.hierarchy.tables
  assert.deepEqual(store.primary, ['id'])
  assert.deepEqual(
    store.columns.map((c) => c.name),
    ['id', 'title'],
  )
  assert.doesNotMatch(JSON.stringify(store), /private-value/)
})

test('Старый индекс обновляется один раз при тех же файлах и сохраняет ручную схему', async (t) => {
  const { p, view } = await project(t, rustCatalog)
  const model = await readFile(p.file, 'utf8')
  const legacy = JSON.parse(await readFile(view.path, 'utf8'))
  delete legacy.tables
  const db = legacy.units.find((n) => n.tableCount)
  delete db.tableCount
  legacy.signature = 'old'
  await writeFile(view.path, JSON.stringify(legacy))
  const cold = () => ({ root: p.root, file: p.file })
  const body = { action: 'restore', scope: '', snapshot: 'accepted' }
  const next = await hierarchyRequest(cold(), body)
  assert.ok(next.restored)
  assert.equal(next.nodes.find((n) => n.id === db.id).tableCount, 3)
  const repeated = cold()
  await hierarchyRequest(repeated, body)
  assert.equal(repeated.index, undefined)
  await writeFile(view.path, JSON.stringify(legacy))
  await writeFile(
    join(p.root, 'backend/src/main.rs'),
    rustCatalog['backend/src/main.rs'] + '\nfn added(){}',
  )
  const changed = await hierarchyRequest(cold(), body)
  assert.equal(changed.signature, 'old')
  assert.ok(changed.review)
  assert.equal(await readFile(view.path, 'utf8'), JSON.stringify(legacy))
  assert.equal(await readFile(p.file, 'utf8'), model)
})

test('Принятая схема восстанавливается до сканирования, правку можно отложить и отменить без записи', async (t) => {
  const file = 'backend/services/catalog.py'
  const { p, view, request } = await project(t, catalog)
  const baseline = await readFile(view.path, 'utf8')
  const model = await readFile(p.file, 'utf8')
  const type = (await request({ scope: 'file:' + file })).nodes[0].id
  const added = '    def available(self):\n        return self.count() > 0\n'
  await writeFile(join(p.root, file), catalog[file] + '\n' + added)
  p.at = 0
  const current = await request({ action: 'sync', snapshot: 'accepted', scope: type })
  assert.equal(current.nodes.length, 2)
  assert.equal(current.review.structural, 1)
  const preview = await request({ action: 'view', snapshot: 'preview', scope: type })
  assert.equal(preview.nodes.find((n) => n.name === 'available').delta, 'added')
  assert.ok(preview.links.some((e) => e.delta === 'added'))
  assert.equal(await readFile(view.path, 'utf8'), baseline)
  const cold = { root: p.root, file: p.file }
  const restored = await hierarchyRequest(cold, {
    action: 'restore',
    snapshot: 'accepted',
    scope: type,
  })
  assert.equal(cold.index, undefined)
  assert.equal(restored.nodes.length, 2)
  const later = await hierarchyRequest(cold, {
    action: 'sync',
    snapshot: 'accepted',
    scope: '@context',
  })
  assert.equal(later.nodes.find((n) => n.id === '@system').delta, 'changed')
  assert.equal(later.review.token, preview.review.token)
  await writeFile(join(p.root, file), catalog[file])
  cold.at = 0
  const reverted = await hierarchyRequest(cold, {
    action: 'sync',
    snapshot: 'accepted',
    scope: type,
  })
  assert.ok(!reverted.review)
  assert.equal(reverted.signature, view.signature)
  assert.equal(await readFile(p.file, 'utf8'), model)
  assert.equal(await readFile(view.path, 'utf8'), baseline)
})

test('Правка формулы внутри метода видна без изменения схемы, комментарии и пробелы не меняют логику', async (t) => {
  const path = 'backend/services/capacity.py'
  const code = 'def capacity(days, vacation):\n    return days - vacation\n'
  const { p, request, view } = await project(t, { [path]: code })
  const file = join(p.root, path)
  const check = async (text) => {
    await writeFile(file, text)
    p.at = 0
    return request({ action: 'sync', snapshot: 'preview', scope: 'file:' + path })
  }
  const comment = await check(
    '# if paid: return 500\n' + code.replace('days - vacation', 'days-vacation  # note'),
  )
  assert.equal(comment.review.logic, 0)
  assert.equal(comment.review.files[0].formatting, true)
  assert.equal(comment.review.structural, 0)
  assert.equal(comment.nodes.length, 1)
  const next = await check(code.replace(' - vacation', ''))
  assert.equal(next.review.structural, 0)
  assert.equal(next.review.logic, 1)
  assert.equal(next.review.files[0].method.name, 'capacity')
  assert.ok(next.review.files[0].hints.includes('formula'))
  assert.equal(next.nodes[0].delta, 'changed')
  assert.equal(
    next.review.blocks.added +
      next.review.blocks.removed +
      next.review.links.added +
      next.review.links.removed,
    0,
  )
  const changes = (await request({ action: 'changes' })).changes.filter(
    (c) => c.version === next.version,
  )
  assert.ok(changes.some((c) => c.hints.includes('formula')))
  assert.ok(changes.some((c) => !c.hints.length && c.before[0].startsWith('#')))
  const reopened = await hierarchyRequest(
    { root: p.root, file: p.file },
    { action: 'sync', snapshot: 'accepted' },
  )
  assert.equal(reopened.review.logic, 1)
  const details = { action: 'review-file', token: next.review.token, file: path }
  const diff = await request(details)
  assert.deepEqual(diff.rows[0].before, ['    return days - vacation'])
  assert.deepEqual(diff.rows[0].after, ['    return days'])
  assert.equal((await hierarchyRequest({ root: p.root, file: p.file }, details)).rows, undefined)
  assert.doesNotMatch(await readFile(view.path, 'utf8'), /return days|vacation/)
})

test('Подтверждается только просмотренная версия, включая удаление и добавление файлов', async (t) => {
  const { p, request, view } = await project(t, catalog)
  const path = 'backend/services/catalog.py'
  const before = await readFile(view.path, 'utf8')
  const original = await request({ scope: 'file:' + path })
  const part = original.trail.at(-2).id
  await writeFile(join(p.root, 'backend/services/other.py'), 'def ship():\n    return True')
  p.at = 0
  const first = await request({ action: 'sync', snapshot: 'preview', scope: part })
  const accept = (token) => request({ action: 'accept', snapshot: 'accepted', scope: part, token })
  await rm(join(p.root, path))
  await assert.rejects(accept(first.review.token), /изменились/)
  assert.equal(await readFile(view.path, 'utf8'), before)
  const next = await request({ action: 'sync', snapshot: 'preview', scope: part })
  assert.ok(next.nodes.some((n) => n.delta === 'removed' && n.source.file === path))
  assert.ok(next.nodes.some((n) => n.delta === 'added' && n.source.file.endsWith('other.py')))
  assert.equal(next.review.files.length, 2)
  const ok = await accept(next.review.token)
  assert.ok(!ok.review)
  assert.ok(!ok.nodes.some((n) => n.source.file === path))
  assert.ok(ok.nodes.some((n) => n.source.file.endsWith('other.py')))
  await assert.rejects(accept(next.review.token), /изменились/)
  const restored = await hierarchyRequest(
    { root: p.root, file: p.file },
    { action: 'restore', snapshot: 'accepted', scope: part },
  )
  assert.deepEqual(restored.nodes, ok.nodes)
  assert.equal(restored.signature, next.signature)
})

test('Новое сохранение или изменение ручного плана не подменяет сравнение и ссылки на код', async (t) => {
  const { p, request, view } = await project(t, catalog)
  const file = 'backend/services/catalog.py'
  const path = join(p.root, file)
  await writeFile(path, catalog[file].replace('Atlas', 'Solaris'))
  p.at = 0
  const current = await request({ action: 'sync', snapshot: 'accepted' })
  await assert.rejects(
    request({ snapshot: 'accepted', action: 'code', file, line: 3, signature: view.signature }),
    /файл изменился/i,
  )
  const live = await request({
    snapshot: 'preview',
    action: 'code',
    file,
    line: 3,
    version: current.liveVersion,
  })
  assert.match(live.lines[2], /Solaris/)
  const review = await request({ action: 'view', snapshot: 'preview' })
  const manual = JSON.parse(await readFile(p.file, 'utf8'))
  manual.title = 'Уточнённое название'
  const saved = JSON.stringify(manual)
  await writeFile(p.file, saved)
  await assert.rejects(
    request({ action: 'accept', snapshot: 'accepted', token: review.review.token }),
    /изменились/,
  )
  const updated = await request({ action: 'view', snapshot: 'preview' })
  await writeFile(path, '\n' + catalog[file].replace('Atlas', 'Change'))
  p.at = 0
  await assert.rejects(
    request({ action: 'view', snapshot: 'preview', token: updated.review.token }),
    /сравнение/,
  )
  await assert.rejects(
    request({ snapshot: 'preview', action: 'code', file, line: 3, version: current.liveVersion }),
    /изменился/,
  )
  const fresh = await request({ action: 'view', snapshot: 'preview' })
  await request({ action: 'accept', snapshot: 'accepted', token: fresh.review.token })
  assert.equal(await readFile(p.file, 'utf8'), saved)
})

test('После изменения 50 файлов не теряется список, удалённый файл не исчезает до подтверждения', async (t) => {
  const files = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [
      'backend/services/m' + i + '.py',
      'def count():\n    return ' + i,
    ]),
  )
  const { p, request, view } = await project(t, files)
  await Promise.all(
    Object.entries(files).map(([file, value], i) =>
      i === 0 ? rm(join(p.root, file)) : writeFile(join(p.root, file), value + ' + 1'),
    ),
  )
  p.at = 0
  const draft = await request({ action: 'sync', snapshot: 'preview' })
  assert.equal(draft.review.files.length, 50)
  assert.equal(draft.review.logic, 49)
  assert.equal(
    (await request({ action: 'inventory', snapshot: 'accepted', signature: view.signature }))
      .length,
    50,
  )
  assert.equal(
    (await request({ action: 'inventory', snapshot: 'preview', signature: draft.signature }))
      .length,
    49,
  )
  const cancelled = new AbortController()
  cancelled.abort()
  await assert.rejects(
    request(
      { action: 'accept', snapshot: 'accepted', token: draft.review.token },
      undefined,
      cancelled.signal,
    ),
    { name: 'AbortError' },
  )
  assert.equal(JSON.parse(await readFile(view.path, 'utf8')).signature, view.signature)
  const fresh = await hierarchyRequest(
    { root: p.root, file: p.file },
    { action: 'sync', snapshot: 'accepted' },
  )
  assert.equal(fresh.review.token, draft.review.token)
  assert.equal(fresh.review.files.length, 50)
})

test('Условия, фильтры и формулы отделены от изменения комментариев и текста документации', () => {
  const hints = (a, b, language = 'JavaScript') => logicHints([a], [b], language)
  assert.ok(hints('if (age >= 18) {', 'if(age >= 21) {').includes('condition'))
  assert.ok(hints('return users.filter(active)', 'return users').includes('filter'))
  assert.ok(hints('return a / b', 'return a * b', 'Go').includes('formula'))
  assert.deepEqual(hints('return a + b // if (old)', 'return a+b // if (new)'), [])
  assert.deepEqual(hints('return a /* return old */', 'return a /* if new */'), [])
  assert.deepEqual(hints('return days # before', 'return days # if b', 'Python'), [])
  assert.deepEqual(hints('if the user', 'if the system', 'Markdown'), [])
  assert.deepEqual(hints('const title = "a-b"', 'const title = "x+y"'), [])
})

test('Список C3 и C4 открывает рабочие блоки и доступен из сохранённой схемы до сканирования', async (t) => {
  const { p, view } = await project(t, catalog)
  const cold = { root: p.root, file: p.file }
  const request = (level) =>
    hierarchyRequest(cold, {
      action: 'destinations',
      snapshot: 'accepted',
      signature: view.signature,
      level,
    })
  const apps = await request('C3')
  const components = await request('C4')
  assert.ok(apps.length && components.length)
  assert.equal(cold.index, undefined)
  for (const [level, targets] of [
    ['C3', apps],
    ['C4', components],
  ]) {
    for (const target of targets) {
      const inside = await hierarchyRequest(cold, {
        action: 'view',
        snapshot: 'accepted',
        scope: target.id,
      })
      assert.equal(inside.level, level)
      assert.ok(inside.nodes.length > 0)
    }
  }
  assert.equal(cold.index, undefined)
})

test('Раскрытие C2–C4 оставляет участников вне системы и уточняет концы реальных вызовов', async (t) => {
  const { view, request } = await project(t, {
    ...example,
    'frontend/src/main.js': 'createApp(App)',
    'backend/routers/portfolio.py':
      example['backend/routers/portfolio.py'] +
      "\nimport requests\ndef send():\n    return requests.get('https://catalog.example.org/items')",
  })
  const web = view.nodes.find((n) => n.kind === 'client')
  const api = view.nodes.find((n) => n.kind === 'service')
  const components = await request({ scope: api.id })
  const part = components.nodes.find((n) => n.name === 'portfolio')
  const files = await request({ scope: part.id })
  const file = files.nodes.find((n) => n.name === 'portfolio.py')
  const code = await request({ scope: file.id })
  const context = buildSequence(await request({ scope: '@context' })).model
  assert.equal(context.horizontal, true)
  assert.deepEqual(
    context.nodes.map((n) => n.kind),
    ['person', 'system', 'external'],
  )
  for (const [i, level] of [view, components, files, code].entries()) {
    const { nodes, frames, edges } = buildSequence(level).model
    const [pmo] = frames
    assert.equal(frames.length, i + 1)
    assert.deepEqual(
      frames.filter((f) => f.current),
      [frames.at(-1)],
    )
    assert.ok(nodes.find((n) => n.kind === 'person').x < pmo.x)
    assert.ok(nodes.find((n) => n.kind === 'external').x > pmo.x + pmo.width)
    const db = nodes.find((n) => n.kind === 'database')
    assert.ok(db && db.x > pmo.x && db.x + db.w < pmo.x + pmo.width)
    for (const [j, f] of frames.entries()) {
      assert.ok(!nodes.some((n) => n.id === f.id))
      if (j) {
        const outer = frames[j - 1]
        assert.ok(f.x > outer.x && f.y >= outer.y + outer.header)
        assert.ok(f.x + f.width < outer.x + outer.width && f.y + f.height < outer.y + outer.height)
      }
    }
    const input = edges.find((e) => e.source === web.id && e.label === 'HTTP')
    const point = [api.id, part.id, file.id, code.nodes.find((n) => n.name === 'projects').id][i]
    assert.equal(input.target, point)
    assert.equal(input.items[0].refs[0].target.file, 'backend/routers/portfolio.py')
    const output = edges.find((e) => nodes.find((n) => n.id === e.target).kind === 'external')
    assert.equal(output.source, i === 3 ? code.nodes.find((n) => n.name === 'send').id : point)
    assert.equal(output.items[0].refs[0].source.file, 'backend/routers/portfolio.py')
    for (const e of edges)
      assert.ok([e.source, e.target].every((id) => nodes.some((n) => n.id === id)))
  }
  assert.equal(scopeTitle(files), 'Файлы компонента')
  assert.equal(scopeTitle(code), 'Функции файла')
  const noUI = await project(t, { 'backend/main.py': 'def worker():\n    return 3' })
  assert.ok(!buildSequence(noUI.view).model.nodes.some((n) => n.kind === 'person'))
})

test('Две ветки сохраняются при выборе метода, показе шагов и восстановлении проекта', async (t) => {
  const { view, request, p } = await project(t, {
    ...example,
    'frontend/src/main.js': "import './api.js'\ncreateApp(App)\nfunction other() { return 2 }",
  })
  const file = 'file:backend/routers/portfolio.py'
  const entry = 'file:frontend/src/main.js'
  const web = await request({ scope: entry })
  const expanded = web.canvas.levels.map((f) => f.id)
  const input = buildSequence(web).model.edges.find((e) => e.source === '@user')
  assert.equal(input.target, '@body:' + entry)
  const bodyPacket = await request({ action: 'packet', scope: entry })
  assert.ok(bodyPacket.nodes.find((n) => n.id === input.target).refs.length)
  const combined = await request({ scope: file, expanded, action: 'view', snapshot: 'accepted' })
  const plan = buildSequence(combined)
  assert.ok(plan.model.frames.some((f) => f.key === entry))
  assert.equal(plan.model.activeFrame.key, file)
  const first = frameAt(plan, 0)
  for (const n of plan.model.nodes.filter((n) => n.frameKey !== file))
    assert.ok(
      first.nodes.some((item) => item.id === n.id),
      n.name,
    )
  assert.ok(first.edges.some((e) => e.source === '@user' && e.target === input.target))
  assert.ok(
    plan.model.edges.some((e) =>
      e.items.some(
        (l) =>
          l.type === 'HTTP_REQUEST' && l.refs[0].target.file === 'backend/routers/portfolio.py',
      ),
    ),
  )
  const coordinates = ({ model }) => model.nodes.map((n) => [n.id, n.x, n.y])
  for (const n of combined.nodes.filter((n) => n.kind === 'method')) {
    assert.deepEqual(coordinates(buildSequence(combined, n.id)), coordinates(plan))
  }
  const restored = await hierarchyRequest(
    { root: p.root, file: p.file },
    { action: 'restore', scope: file, expanded },
  )
  assert.deepEqual(coordinates(buildSequence(restored)), coordinates(plan))
  const folded = await request({ scope: file, expanded: [], action: 'view', snapshot: 'accepted' })
  assert.ok(!folded.canvas.levels.some((f) => f.id === entry))
  assert.equal(buildSequence(folded).model.activeFrame.key, file)
  assert.ok(
    buildSequence(folded).model.edges.some(
      (e) => e.source === '@user' && e.target === view.nodes.find((n) => n.kind === 'client').id,
    ),
  )
})

test('Большой компонент показывает выборку и весь список внутри каждой рамки', () => {
  const nodes = Array.from({ length: 100 }, (_, i) => ({
    id: 'file:' + i,
    name: 'service' + i + '.py',
    kind: 'file',
  }))
  const view = {
    level: 'C4',
    nodes,
    links: [],
    canvas: {
      levels: [
        {
          id: '@system',
          level: 'C2',
          name: 'PMO',
          nodes: [{ id: 'client', name: 'Приложение', kind: 'client' }],
        },
        { id: 'api', level: 'C3', name: 'Сервер', nodes: [] },
        { id: 'part', level: 'C4', name: 'Задачи' },
      ],
      links: [],
    },
  }
  const selection = nodes[76].id
  const brief = buildSequence(view, selection)
  assert.ok(brief.model.nodes.some((n) => n.id === selection))
  assert.ok(brief.model.nodes.length <= 6)
  for (const narrow of [true, false]) {
    const { model } = buildSequence(view, selection, true, narrow)
    assert.equal(model.nodes.filter((n) => n.kind === 'file').length, 100)
    assert.equal(new Set(model.nodes.map((n) => n.x + ',' + n.y)).size, model.nodes.length)
    for (const f of model.frames)
      for (const n of model.nodes.filter((n) => n.kind === 'file')) {
        assert.ok(n.y >= f.y + f.header && n.y + n.h <= f.y + f.height)
        assert.ok(n.x >= f.x && n.x + n.w <= f.x + f.width)
      }
  }
})

test('Слежение раскрывает только файл и метод актуального сохранения', async (t) => {
  const { p, request } = await project(t, catalog)
  const file = 'backend/services/catalog.py'
  await writeFile(join(p.root, file), catalog[file].replace('Atlas', 'Solaris'))
  p.at = 0
  const view = await request({ action: 'sync', snapshot: 'accepted' })
  const {
    changes: [row],
  } = await request({ action: 'changes' })
  const target = writingTarget(view, row)
  assert.equal(target.selection, row.selection)
  const cursor = editorPosition(p.index, file, row.focusLine)
  assert.deepEqual(writingTarget(view, cursor), target)
  assert.equal(cursor.kind, 'focus')
  assert.equal(editorPosition(p.index, 'missing', 1), undefined)
  assert.equal(editorPosition(p.index, file, -10), undefined)
  assert.equal((await request({ action: 'changes' })).changes.length, 1)
  const source = await projectApi(p, '/source', { file })
  assert.equal(source.version, row.version)
  assert.ok(source.text.includes('Solaris'))
  assert.equal(writingTarget(view, { ...row, kind: 'deleted' }), undefined)
  assert.equal(writingTarget(view, { ...row, version: 'stale' }), undefined)
  assert.equal(writingTarget(view, { ...row, added: 0 }).scope, 'file:' + file)
  const opened = await request({
    action: 'view',
    scope: target.scope,
    snapshot: 'preview',
    version: row.version,
  })
  assert.equal(scopeTitle(opened), 'Методы класса')
  assert.equal(opened.nodes.find((n) => n.id === target.selection).name, 'products')
  await writeFile(join(p.root, file), catalog[file])
  p.at = 0
  await assert.rejects(
    request({ action: 'view', scope: target.scope, snapshot: 'preview', version: row.version }),
    /Код уже изменился/,
  )
})

const proposalAnswer = {
  text: 'Добавлю очередь обработки.',
  sources: [{ node: 0, ref: 0 }],
  blocks: [{ key: 'new0', name: 'Очередь', kind: 'queue', description: 'Фоновая обработка' }],
  links: [{ from: 'n0', to: 'new0', label: 'Отправка' }],
  removeBlocks: [],
  removeLinks: [],
}

test('Чат меняет сеанс при смене модели или глубины и различает запрос и отчёт CLI', async (t) => {
  const { view, request } = await project(t)
  const body = {
    action: 'discuss',
    mode: 'auto',
    signature: view.signature,
    request: 'Как устроен проект?',
  }
  const id = 'aaaaaaaa-1111-2222-3333-123456789012'
  const sessions = []
  for (const settings of [
    { engine: 'one', effort: 'low' },
    { engine: 'one', effort: 'low' },
    { engine: 'one', effort: 'high' },
    { engine: 'two', effort: 'high' },
  ]) {
    const reply = await request({ ...body, settings }, (_, prompt, signal, options, session) => {
      assert.equal(options.engine, settings.engine)
      assert.equal(options.effort, settings.effort)
      sessions.push(session.id)
      session.started = id
      return { ...proposalAnswer, blocks: [], links: [], sources: [] }
    })
    assert.deepEqual(reply.settings, settings)
    assert.equal(reply.runtime, undefined)
  }
  assert.deepEqual(sessions, [undefined, id, undefined, undefined])
})

test('Диалог привязан к выбранному блоку, изолированный повтор, применение только по подтверждению', async (t) => {
  const { p, view, request } = await project(t)
  const saved = await readFile(p.file, 'utf8')
  const service = view.nodes.find((n) => n.kind === 'service')
  const settings = { engine: 'dialog', effort: 'medium' }
  const body = {
    action: 'discuss',
    settings,
    mode: 'auto',
    scope: '',
    selection: service.id,
    snapshot: 'accepted',
    signature: view.signature,
    request: 'Добавь очередь',
  }
  const calls = []
  const answer = await request(body, async (schema, prompt, signal, opts, session) => {
    assert.equal(opts.engine, settings.engine)
    assert.equal(opts.effort, settings.effort)
    calls.push(session)
    const packet = JSON.parse(prompt.split('\n').at(-1))
    assert.equal(packet.nodes[0].id, service.id)
    if (session) throw Error('Тред недоступен')
    opts.onRuntime(settings)
    return proposalAnswer
  })
  assert.equal(calls.length, 2)
  assert.equal(answer.mode, 'once')
  assert.deepEqual(answer.runtime, settings)
  assert.deepEqual(answer.sources, [service.source])
  assert.ok(answer.proposal.nodes.some((n) => n.planned && n.name === 'Очередь'))
  assert.ok(
    answer.proposal.links.some(
      (l) => l.from === service.id && l.action === 'Отправка' && l.planned,
    ),
  )
  const apply = { ...body, action: 'apply-plan', token: answer.proposal.token }
  for (const change of [
    { token: 'wrong' },
    { scope: service.id },
    { snapshot: 'preview' },
    { signature: 'old' },
  ])
    await assert.rejects(request({ ...apply, ...change }), /план изменился/)
  assert.equal(await readFile(p.file, 'utf8'), saved)
  const after = await request({ ...apply, nodes: [{ name: 'Подмена' }] })
  assert.equal(after.nodes.length, view.nodes.length + 1)
  assert.equal(after.nodes.at(-1).name, 'Очередь')
  assert.equal(after.links.at(-1).planned, true)
  assert.deepEqual(
    after.links.filter((l) => !l.planned),
    view.links,
  )
  await assert.rejects(request(apply), /план изменился/)
  const restored = await hierarchyRequest(
    { root: p.root, file: p.file },
    { action: 'restore', scope: '' },
  )
  assert.deepEqual(
    JSON.parse(JSON.stringify(restored.nodes)),
    JSON.parse(JSON.stringify(after.nodes)),
  )
  const packet = await request({ action: 'packet', scope: '' })
  assert.ok(!packet.nodes.some((n) => n.name === 'Очередь'))
  const edit = await request({ ...body, selection: after.nodes.at(-1).id }, async () => ({
    ...proposalAnswer,
    sources: [],
    blocks: [],
    links: [],
    removeBlocks: ['n0'],
  }))
  const original = await request({ ...apply, token: edit.proposal.token })
  assert.deepEqual(original.nodes, view.nodes)
  assert.deepEqual(original.links, view.links)
})

test('Изменённая в диалоге подпись не заменяет имя из исходников в данных анализа', async (t) => {
  const { view, request } = await project(t)
  const api = view.nodes.find((n) => n.kind === 'service')
  const body = {
    action: 'discuss',
    scope: '',
    selection: api.id,
    mode: 'once',
    snapshot: 'accepted',
    signature: view.signature,
    request: 'Назови блок иначе',
  }
  const next = await request(body, async () => ({
    ...proposalAnswer,
    links: [],
    blocks: [{ key: 'n0', name: 'Портал', kind: 'service', description: 'Работа с проектами' }],
  }))
  const updated = await request({ ...body, action: 'apply-plan', token: next.proposal.token })
  assert.equal(updated.nodes.find((n) => n.id === api.id).name, 'Портал')
  const packet = await request({ action: 'packet', scope: '' })
  assert.equal(packet.nodes.find((n) => n.id === api.id).name, api.name)
  assert.ok(packet.links.every((l) => l.from !== 'Портал' && l.to !== 'Портал'))
})

test('Чат отклоняет выдуманные ссылки, удаление данных из кода и устаревшие предложения', async (t) => {
  const { p, view, request } = await project(t)
  const before = await readFile(p.file, 'utf8')
  const body = {
    action: 'discuss',
    scope: '',
    selection: view.nodes[0].id,
    mode: 'once',
    snapshot: 'accepted',
    signature: view.signature,
    request: 'Уточни схему',
  }
  await assert.rejects(
    request(body, async () => ({ ...proposalAnswer, sources: [{ node: 41, ref: 10 }] })),
    /пределами выборки/,
  )
  await assert.rejects(
    request(body, async () => ({ ...proposalAnswer, removeBlocks: ['n0'] })),
    /Нельзя удалить/,
  )
  await assert.rejects(
    request(body, async () => ({ ...proposalAnswer, removeLinks: [64] })),
    /Из плана можно убрать/,
  )
  const answer = await request(body, async () => proposalAnswer)
  await writeFile(
    join(p.root, 'backend/services/projects.py'),
    example['backend/services/projects.py'] + '\n# правка\n',
  )
  await assert.rejects(
    request({ ...body, action: 'apply-plan', token: answer.proposal.token }),
    /план изменился/,
  )
  assert.equal(await readFile(p.file, 'utf8'), before)
})

test('Vue Router связывает оболочку со статической и ленивыми страницами, включая раскрытую ветку', async (t) => {
  const names = [
    'Home',
    'Portfolio',
    'Absences',
    'Goals',
    'TeamResources',
    'AdminAccess',
    'SprintCard',
  ]
  const { p, view } = await project(t, {
    'frontend/src/main.js': "import router from './router/index.js'\ncreateApp(App).use(router)",
    'frontend/src/router/index.js': [
      "import {createRouter} from 'vue-router'",
      "import Shell from '../views/Shell.vue'",
      "import Helper from '../views/Helper.vue'",
      'const routes=[{path:"/",component:Shell},',
      ...names.map(
        (n) => "{path:'/" + n + "', component:()=>import('../views/" + n + "View.vue')},",
      ),
      "{path:'/old',redirect:'/Home'}]",
      'export default createRouter({routes})',
    ].join('\n'),
    'frontend/src/views/Shell.vue': '<template><router-view /></template>',
    'frontend/src/views/Helper.vue': '<template>helper</template>',
    ...Object.fromEntries(
      names.map((n) => [
        'frontend/src/views/' + n + 'View.vue',
        '<script setup>function show(){}</script>',
      ]),
    ),
  })
  const map = p.hierarchy
  const pages = map.links.filter((l) => l.type === 'PAGE' && !l.support)
  assert.equal(pages.length, names.length + 1)
  assert.ok(!pages.some((l) => l.target.file.endsWith('Helper.vue')))
  const web = view.nodes.find((n) => n.kind === 'client').id
  const list = hierarchyView(map, web)
  for (const all of [true, false]) {
    const diagram = buildSequence(list, '', all).model
    for (const page of list.nodes.filter((n) => n.page))
      assert.ok(
        diagram.links.some((l) => l.to === page.id && l.type === 'PAGE'),
        page.name,
      )
  }
  const page = map.files.find((f) => f.file.endsWith('/PortfolioView.vue'))
  const router = map.files.find((f) => f.file.endsWith('router/index.js'))
  const detail = buildSequence(hierarchyView(map, page.part, [router.part])).model
  assert.ok(detail.links.some((l) => l.from === router.id && l.to === page.id && l.type === 'PAGE'))
  assert.ok(detail.links.some((l) => l.from === 'file:frontend/src/main.js' && l.to === router.id))
})

test('Axum отличает общий обработчик от точного пути, другого префикса и неверного метода', async (t) => {
  const { p } = await project(t, {
    'frontend/src/main.js': [
      'fetch("/api/known")',
      'fetch("/api/dynamic")',
      'fetch("/assets/icon")',
      'fetch("/api/known",{method:"POST"})',
    ].join('\n'),
    'backend/src/lib.rs': [
      'pub fn router() -> axum::Router {',
      ' axum::Router::new()',
      '  .route("/api/known", get(known))',
      '  .fallback(service::handle)',
      '}',
      'async fn known(){}',
    ].join('\n'),
    'backend/src/service/mod.rs': 'pub async fn handle(){}',
  })
  const http = p.hierarchy.links.filter((l) => l.type === 'HTTP_REQUEST')
  assert.deepEqual(
    http.map((l) => [l.source.line, l.route.line, !!l.route.fallback, l.target.line]),
    [
      [1, 3, false, 6],
      [2, 4, true, 1],
    ],
  )
})

test('Четыре независимых метода выходят к одной шине без продолжения подсветки за API', () => {
  const node = (id, kind) => ({ id, kind, name: id })
  const methods = ['start', 'create', 'link', 'save'].map((id) => node(id, 'method'))
  const link = (from, to, type) => ({ id: from + to, from, to, type, count: 1, refs: [] })
  const calls = methods.map((m) => link(m.id, 'api', 'HTTP_REQUEST'))
  const view = {
    level: 'C4',
    methods: true,
    nodes: methods,
    links: calls,
    canvas: {
      levels: [
        {
          ...node('@system', 'system'),
          level: 'C2',
          nodes: [node('web', 'client'), node('api', 'service')],
        },
        { ...node('web', 'client'), level: 'C3', nodes: [node('part', 'component')] },
        {
          ...node('part', 'component'),
          level: 'C4',
          nodes: [node('view', 'file'), node('file', 'file'), node('gantt', 'file')],
        },
        { ...node('file', 'file'), level: 'C4' },
      ],
      links: [
        ...calls,
        link('view', 'start', 'CALLS'),
        link('view', 'gantt', 'CALLS'),
        link('gantt', 'api', 'HTTP_REQUEST'),
      ],
    },
  }
  for (const narrow of [true, false]) {
    const model = buildSequence(view, '', false, narrow).model
    const selected = buildSequence(view, 'start', false, narrow).model
    const coords = (m) => m.nodes.map((n) => [n.id, n.x, n.y])
    assert.deepEqual(coords(selected), coords(model))
    const boxes = new Map(
      model.nodes.map((n) => [
        n.id,
        {
          id: n.id,
          x: n.x + n.w / 2,
          y: n.y + n.h / 2,
          w: n.w / 2,
          h: n.h / 2,
          frameKey: n.frameKey,
        },
      ]),
    )
    const paths = nestedRoutes(model.edges, boxes, model.frames)
    const methodsToApi = model.edges.filter((e) => e.target === 'api' && e.source !== 'gantt')
    assert.equal(methodsToApi.length, 4)
    assert.equal(new Set(methodsToApi.map((e) => boxes.get(e.source).x)).size, 1)
    const bus = paths.get(methodsToApi[0]).bus
    assert.equal(bus.owner, 'api')
    for (const edge of methodsToApi) {
      const path = paths.get(edge)
      assert.equal(path.bus, bus)
      const y = boxes.get(edge.source).y,
        target = boxes.get('api').y
      for (const [, value] of path.trace[0].matchAll(/-?[\d.]+ (-?[\d.]+)/g))
        assert.ok(+value >= Math.min(y, target) && +value <= Math.max(y, target), path.trace[0])
    }
  }
})

test('Шина ведёт пять веток в один вход API и не склеивает обратную связь', () => {
  const box = (id, x, y) => [id, { id, x, y, w: 76, h: 40 }]
  const boxes = new Map([box('shell', 0, 0), box('api', 495, -35), box('log', 735, 35)])
  const edges = [{ source: 'shell', target: 'api', label: 'HTTP' }]
  for (const y of [-195, -65, 65, 195]) {
    const caller = 'view' + y
    boxes.set(...box(caller, 220, y))
    edges.push({ source: caller, target: 'api', label: 'HTTP' })
  }
  const back = { source: 'api', target: 'shell', label: 'Ответ' }
  const external = { source: 'api', target: 'log', label: 'HTTP' }
  const all = [...edges, back, external]
  const frames = [{ x: -100, y: -360, width: 457, height: 640, header: 70 }]
  const plans = nestedRoutes(all, boxes, frames)
  const { bus } = plans.get(edges[0])
  assert.ok(bus.incoming)
  assert.equal(bus.owner, 'api')
  assert.deepEqual(bus.edges, edges)
  assert.equal(plans.get(back).bus, undefined)
  assert.equal(plans.get(external).bus, undefined)
  // У обратной связи свой выход из API, на 20 пикселей ниже общего входа.
  assert.match(bus.stem, /L414 -55$/)
  assert.doesNotMatch(plans.get(back).arm[0], /^M414 -55 /)
  const x = Number(bus.spine.match(/^M([\d.]+)/)[1])
  assert.ok(x > 367 && x < 414)
  for (const edge of edges) {
    const item = plans.get(edge)
    assert.equal(item.bus, bus)
    assert.match(item.trace[0], /L414 -55$/)
    assert.doesNotMatch(item.arm[0], /L414 -55$/)
  }
  const next = nestedRoutes(edges.slice(1), boxes, frames)
  assert.equal(next.get(edges[1]).bus.edges.length, 4)
  const outgoing = edges
    .slice(1)
    .map((e) => ({ source: 'shell', target: e.source, label: 'Вызов' }))
  const out = nestedRoutes(outgoing, boxes, frames).get(outgoing[0]).bus
  assert.equal(out.incoming, false)
  assert.equal(out.owner, 'shell')
  assert.equal(out.edges.length, 4)
})

test('Между раскрытыми интерфейсом и API одна шина, у каждого конца только его вызовы', () => {
  const frames = [
    { key: '', scope: '@context', depth: 0, x: 0, y: 0, width: 940, height: 720 },
    { key: 'web', scope: '', depth: 1, x: 30, y: 120, width: 300, height: 450 },
    { key: 'api', scope: '', depth: 1, x: 410, y: 80, width: 500, height: 620 },
    { key: 'file', scope: 'api', depth: 2, x: 440, y: 240, width: 320, height: 420 },
  ].map((f) => ({ ...f, name: f.key, header: 60 }))
  const box = (id, frameKey, x, y) => [id, { id, frameKey, x, y, w: 78, h: 42 }]
  const boxes = new Map([
    box('projects', 'web', 220, 250),
    box('outcomes', 'web', 220, 370),
    box('demo', 'web', 220, 490),
    box('sprints', 'api', 525, 180),
    box('get', 'file', 550, 370),
    box('create', 'file', 550, 490),
  ])
  const http = (source, target) => ({ source, target, label: 'HTTP' })
  const edges = [
    http('outcomes', 'get'),
    http('demo', 'create'),
    http('outcomes', 'sprints'),
    http('projects', 'get'),
    http('demo', 'sprints'),
  ]
  const other = [
    http('sprints', 'demo'),
    { ...http('projects', 'create'), label: 'Импорт' },
    { ...http('projects', 'sprints'), estimated: true },
    { ...http('sprints', 'create'), both: true },
  ]
  const routes = nestedRoutes([...edges, ...other], boxes, frames)
  const { bus } = routes.get(edges[0])
  assert.deepEqual(bus.edges, edges)
  assert.equal(bus.ends.length, 6)
  assert.equal(bus.ends.filter((end) => end.incoming).length, 3)
  assert.ok(edges.every((e) => routes.get(e).bus === bus))
  assert.ok(other.every((e) => routes.get(e).bus !== bus))
  const x = Number(bus.spine.match(/^M([\d.]+)/)[1])
  assert.ok(x > 330 && x < 410)
  for (const end of bus.ends) {
    const links = edges.filter((e) => (end.incoming ? e.target : e.source) === end.owner)
    assert.deepEqual(end.edges, links)
    assert.deepEqual(
      end.traces,
      links.map((e) => routes.get(e).trace[0]),
    )
    assert.equal(end.points.at(-1).x, x)
    assert.equal(end.points.length, 2)
    assert.ok(!end.path.includes('NaN'))
  }
  assert.equal(new Set(bus.ends.map((end) => end.y)).size, bus.ends.length)
  const singles = [edges[0], edges[1]]
  const separate = nestedRoutes(singles, boxes, frames)
  assert.ok(singles.every((e) => !separate.get(e).bus))
})

test('Подсветка одного HTTP-запроса не разворачивает соседний импорт компонента', () => {
  const node = (id, kind = 'component') => ({ id, name: id, kind })
  const link = (from, to, type = 'IMPORTS') => ({
    id: from + '-' + to,
    from,
    to,
    type,
    count: 1,
    refs: [],
  })
  const view = {
    level: 'C3',
    nodes: [node('shell'), node('outcomes'), node('demo')],
    links: [link('shell', 'outcomes'), link('shell', 'demo'), link('outcomes', 'demo')],
    canvas: {
      person: node('person', 'person'),
      links: [link('person', 'shell', 'ENTRY'), link('outcomes', 'api', 'HTTP_REQUEST')],
      levels: [
        { ...node('system'), level: 'C2', nodes: [node('web', 'client'), node('api', 'service')] },
        { ...node('web'), level: 'C3' },
      ],
    },
  }
  const ids = (selection, highlight) =>
    buildSequence({ ...view, highlight }, selection).model.links.map((l) => l.id)
  assert.ok(ids('outcomes').includes('outcomes-demo'))
  const route = ids('outcomes', 'outcomes-api')
  assert.ok(route.includes('outcomes-api'))
  assert.deepEqual(route, ids(''))
})

test('Обзор C2 учитывает размер окна и отбрасывает старую позицию за краем холста', () => {
  const host = { clientWidth: 550, clientHeight: 869 }
  const frame = { x: 0, y: 0, w: 604, h: 620 }
  const card = { x: 422, y: 346, w: 156, h: 112 }
  const layout = { frames: [frame], nodes: [card] }
  const legacy = { x: 434.41, y: 137.96, zoom: 0.273322 }
  assert.equal(restoreViewport(layout, legacy, host), undefined)

  const manual = { x: -210, y: 0, zoom: 1 }
  assert.deepEqual(restoreViewport(layout, manual, host), manual)
  const wide = { x: 140, y: 80, zoom: 1, width: 1250, height: 1029 }
  assert.deepEqual(restoreViewport(layout, wide, host), manual)
})

test('На узком холсте база раскрывается вокруг карточки, даже у правого края', () => {
  const host = { clientWidth: 365, clientHeight: 659 }
  const card = { id: 'database', x: 422, y: 346, w: 156, h: 112 }
  const before = { frames: [], nodes: [card] }
  const frame = { ...card, catalog: true, w: 404, h: 400 }
  const after = { activeFrame: frame, frames: [frame], nodes: [] }
  const viewport = { x: 93, y: 220, zoom: 0.3 }
  const next = branchViewport(before, after, viewport, host, true)
  assert.ok(Math.abs(next.x + (frame.x + frame.w / 2) * next.zoom - 243) < 0.5)
  assert.ok(Math.abs(next.y + (frame.y + frame.h / 2) * next.zoom - 340.6) < 0.5)
  assert.ok(next.x + (frame.x + frame.w) * next.zoom <= host.clientWidth)

  const partial = { ...viewport, x: 225 }
  const edge = branchViewport(before, after, partial, host)
  assert.ok(edge.x + frame.x * edge.zoom > host.clientWidth / 2)
})

test('База раскрывается на месте карточки C2 и сворачивается без смены масштаба', async (t) => {
  const { view, request } = await project(t, rustCatalog)
  const overview = buildSequence(view).model
  const card = overview.nodes.find((n) => n.kind === 'database')
  const database = await request({ scope: card.id })
  const opened = buildSequence(database).model
  const host = { clientWidth: 1200, clientHeight: 900 }

  for (const automatic of [true, false]) {
    const zoom = automatic ? 0.65 : 0.9
    const initial = {
      x: 700 - (card.x + card.w / 2) * zoom,
      y: 460 - (card.y + card.h / 2) * zoom,
      zoom,
    }
    const next = branchViewport(overview, opened, initial, host, automatic)
    const frame = opened.activeFrame
    assert.equal(next.zoom, zoom)
    assert.ok(Math.abs(next.x + (frame.x + frame.w / 2) * zoom - 700) < 0.5)
    assert.ok(Math.abs(next.y + (frame.y + frame.h / 2) * zoom - 460) < 0.5)

    const back = branchViewport(opened, overview, next, host, automatic)
    assert.ok(Math.abs(back.x - initial.x) < 0.5)
    assert.ok(Math.abs(back.y - initial.y) < 0.5)
  }
})

test('IndexedDB остаётся под клиентом слева от раскрытого файла сервера', async (t) => {
  const { p, request } = await project(t, {
    ...catalog,
    'frontend/src/store.js': [
      "const db = indexedDB.open('history', 1)",
      "db.result.createObjectStore('records', { keyPath: 'id' })",
    ].join('\n'),
  })
  const file = p.hierarchy.files.find((f) => f.file.endsWith('catalog.py'))
  const expanded = [file.unit, file.part, file.id]
  const scope = p.hierarchy.tables[0].database
  const before = buildSequence(await request({ expanded })).model
  const after = buildSequence(await request({ scope, expanded })).model

  const center = (n) => n.x + n.w / 2
  for (const model of [before, after]) {
    const client = model.nodes.find((n) => n.kind === 'client')
    const code = model.frames.find((f) => f.id === file.id)
    const elements = [...model.frames, ...model.nodes]
    const archive = elements.find((n) => n.id === scope)
    const member = model.nodes.find((n) => n.frameKey === file.id)
    assert.ok(member.sectionPath.endsWith(' › ' + code.name))
    assert.equal(client.sectionPath, model.frames[0].name)
    assert.equal(center(archive), center(client))
    assert.ok(archive.y > client.y + client.h)
    assert.ok(archive.x + archive.w < code.x)
  }
  const connection = after.nodes.find((n) => n.body && n.frameKey === scope)
  const database = after.frames.find((f) => f.id === scope)
  assert.equal(connection.sectionPath, after.frames[0].name + ' › ' + database.name)
  assert.ok(after.edges.some((e) => e.target === connection.id))
})

test('Связь сервисов обходит раскрытую между ними базу', () => {
  const from = { x: 0, y: 200, w: 60, h: 40 }
  const to = { ...from, x: 900 }
  const db = { depth: 1, x: 150, y: 0, width: 600, height: 400, header: 70 }
  const tracks = []
  routeNested(from, to, [from, to], [db], tracks)
  assert.ok(tracks[0].some((point) => point.y < db.y || point.y > db.y + db.height))
})

test('Двенадцать ключей сходятся в один вход независимо от связи из другой области', () => {
  const table = (id) => ({ id, name: id, kind: 'table', columns: [] })
  const peers = Array.from({ length: 12 }, (_, i) => table('item' + i))
  const nodes = [...peers, table('users')]
  const links = [...peers, table('accounts')].map((n) => ({
    id: n.id + '-user',
    from: n.id,
    to: 'users',
    type: 'FOREIGN_KEY',
    action: 'Внешний ключ',
    count: 1,
  }))
  const db = { id: 'db', name: 'DB', kind: 'database', level: 'C3' }
  const area = { id: 'group', name: 'Users', kind: 'area', level: 'C4' }
  const parent = { ...db, nodes: [area, table('accounts')] }
  const view = {
    level: 'C4',
    nodes,
    links: links.slice(0, -1),
    canvas: { levels: [parent, area], links: links.slice(-1) },
  }
  for (const narrow of ['small', false]) {
    const model = buildSequence(view, '', false, narrow).model
    assert.equal(sectionRoutes(model.allEdges, model).length, 13)
    const local = sectionRoutes(model.allEdges, model, { filter: true })
    assert.equal(local.length, 12)
    const focused = sectionRoutes(model.allEdges, model, { filter: true, focus: 'users' })
    assert.equal(focused.length, 13)

    const boxes = new Map()
    for (const n of model.nodes) {
      const x = n.x + n.w / 2
      const y = n.y + n.h / 2
      boxes.set(n.id, { ...n, x, y, w: n.w / 2, h: n.h / 2 })
    }
    const routes = nestedRoutes(model.allEdges, boxes, model.frames)
    const bus = routes.get(local[0]).bus
    assert.equal(bus.owner, 'users')
    assert.ok(local.every((edge) => routes.get(edge).bus === bus))
    assert.equal(bus.edges.length, 12)
  }
})

function methodGraph(names) {
  const nodes = names.map((id) => ({ id, name: id, kind: 'method' }))
  const links = nodes.flatMap((source, index) =>
    nodes.slice(index + 1).map((target) => ({
      id: source.id + target.id,
      from: source.id,
      to: target.id,
      type: 'CALLS',
      count: 1,
    })),
  )
  const file = { id: 'actions', kind: 'file', name: 'actions.js', level: 'C4' }
  const root = { id: 'app', kind: 'system', name: 'App', level: 'C2', nodes: [file] }
  const canvas = { levels: [root, file], links: [] }
  return { level: 'C4', nodes, links, canvas }
}

test('Фокус метода возвращает скрытый вызов и сохраняет замечания к другим связям', () => {
  const model = buildSequence(methodGraph(['start', 'read', 'save', 'end'])).model
  assert.equal(model.allEdges.length, 6)
  const extra = model.allEdges.find((e) => !model.edges.includes(e))
  assert.equal(sectionRoutes(model.allEdges, model, { focus: 'start' }), model.allEdges)
  const selected = { filter: true, focus: extra.source }
  assert.ok(sectionRoutes(model.allEdges, model, selected).includes(extra))

  const other = model.edges.find((e) => e.source !== 'start' && e.target !== 'start')
  const conflict = { issues: [{ status: 'conflict' }] }
  const audit = { mark: (e) => (e === other ? conflict : undefined) }
  const filtered = { filter: true, focus: 'start', audit }
  assert.ok(sectionRoutes(model.allEdges, model, filtered).includes(other))
})

test('На плотной схеме выбор метода не скрывает связи до открытия списка объявлений', () => {
  const view = methodGraph(['start', 'read', 'load', 'save', 'write', 'end'])
  view.nodes.push({ id: 'alone', name: 'alone', kind: 'method' })
  for (const narrow of [false, true, 'small']) {
    const { model } = buildSequence(view, 'load', true, narrow)
    const { allEdges } = model
    assert.equal(allEdges.length, 15)
    assert.equal(sectionRoutes(allEdges, model, { focus: 'load' }), allEdges)
    assert.equal(sectionRoutes(allEdges, model, { focus: 'alone' }), allEdges)
    const routes = sectionRoutes(allEdges, model, { filter: true, focus: 'load' })
    assert.equal(routes.length, 5)
    assert.ok(routes.every((e) => e.source === 'load' || e.target === 'load'))
    assert.deepEqual(sectionRoutes(allEdges, model, { filter: true, focus: 'alone' }), [])
  }
})

test('Явный фильтр раздела оставляет связи между ветками и скрывает внутренние вызовы соседей', () => {
  const activeFrame = { key: 'web', depth: 1 }
  const frames = [
    { key: '' },
    activeFrame,
    { key: 'page', scope: 'web' },
    { key: 'file', scope: 'page' },
    { key: 'api', scope: '' },
  ]
  const nodes = [
    { id: 'form', frameKey: 'web' },
    { id: 'save', frameKey: 'page' },
    { id: 'validate', frameKey: 'file' },
    { id: 'post', frameKey: 'api' },
    { id: 'insert', frameKey: 'api' },
  ]
  const edge = (source, target) => ({ source, target, items: [{ type: 'CALLS' }] })
  const edges = [
    edge('form', 'validate'),
    edge('save', 'post'),
    edge('validate', 'save'),
    edge('post', 'insert'),
  ]
  const layout = { activeFrame, frames, nodes, edges, focusRoutes: true }
  assert.equal(sectionRoutes(edges, layout), edges)
  assert.deepEqual(sectionRoutes(edges, layout, { filter: true }), edges.slice(0, 2))
  assert.deepEqual(sectionRoutes(edges, layout, { filter: true, focus: 'post' }), [edges[1], edges[3]])
  edges[3].items[0].planned = true
  assert.deepEqual(sectionRoutes(edges, layout, { filter: true, focus: 'form' }), [edges[0], edges[3]])
})

test('Окно фокуса вмещает оба конца стрелок и не уменьшает блок ради далёкого соседа', () => {
  const host = { clientWidth: 720, clientHeight: 700 }
  const activeFrame = { kind: 'file', x: 250, y: 50, w: 400, h: 320 }
  const nodes = ['caller', 'fn', 'callee', 'other'].map((id, i) => ({
    id,
    x: i * 350,
    y: 180,
    w: 150,
    h: 80,
  }))
  const allEdges = [
    { source: 'caller', target: 'fn' },
    { source: 'fn', target: 'callee' },
  ]
  const model = { nodes, activeFrame, allEdges }
  const { x, y, zoom } = focusViewport(model, host, 'fn')
  for (const box of [activeFrame, ...nodes.slice(0, 3)]) {
    assert.ok(x + box.x * zoom >= 16)
    assert.ok(x + (box.x + box.w) * zoom <= host.clientWidth - 16)
    assert.ok(y + box.y * zoom >= 50)
    assert.ok(y + (box.y + box.h) * zoom <= host.clientHeight - 100)
  }
  const split = focusViewport(model, { ...host, clientWidth: 521 }, 'fn')
  assert.equal(split.zoom, 0.6)
  assert.ok(split.x >= 5 && split.x + 850 * split.zoom <= 516)
  assert.equal(focusViewport(model, host, 'other'), undefined)
  nodes[0].x = -2000
  assert.equal(focusViewport(model, host, 'fn'), undefined)
})

test('В большой группе последняя таблица остаётся над кнопками масштаба', () => {
  const host = { clientWidth: 365, clientHeight: 297 }
  const card = { id: 'group', x: 220, y: 120, w: 120, h: 90 }
  const before = { frames: [], nodes: [card] }
  const frame = { ...card, key: card.id, catalog: true, w: 800, h: 700 }
  const table = { id: 'users', frameKey: card.id, x: 240, y: 710, w: 120, h: 90 }
  const after = { activeFrame: frame, frames: [frame], nodes: [table] }
  const viewport = { x: 0, y: 0, zoom: 1.1 }
  const next = branchViewport(before, after, viewport, host, false, table.id)

  assert.equal(next.zoom, viewport.zoom)
  assert.ok(next.x + frame.x * next.zoom >= 0)
  assert.ok(next.x + (frame.x + frame.w) * next.zoom >= host.clientWidth)
  assert.ok(next.y + table.y * next.zoom >= 0)
  assert.ok(next.y + (table.y + table.h) * next.zoom <= host.clientHeight - 54)
})

test('Раскрытие на месте сохраняет центр на экране, ручной масштаб и соседние блоки', () => {
  const n = (id, kind = 'component') => ({ id, name: id, kind })
  const items = [n('shell'), n('demo'), n('projects'), n('reports'), n('outcomes')]
  const entry = (to) => ({ from: 'user', to, type: 'ENTRY', count: 1, refs: [] })
  const levels = [
    { ...n('system', 'system'), level: 'C2', nodes: [n('web', 'client'), n('api', 'service')] },
    { ...n('web', 'client'), level: 'C3', nodes: items, topology: [entry('shell')] },
  ]
  const canvas = { levels, links: [entry('shell')], person: n('user', 'person') }
  const web = buildSequence({ level: 'C3', nodes: items, links: [], canvas }, '', false, true).model
  const files = [n('main.js', 'file'), n('data.js', 'file'), n('api.js', 'file')]
  const child = { ...n('shell'), level: 'C4', nodes: files }
  const expanded = { ...canvas, levels: [...levels, child], links: [entry('main.js')] }
  const shell = buildSequence(
    { level: 'C4', nodes: files, links: [], canvas: expanded },
    '',
    false,
    true,
  ).model
  const block = web.nodes.find((n) => n.id === 'shell')
  const frame = shell.activeFrame
  assert.equal(frame.y + frame.h / 2, block.y + block.h / 2)
  for (const peer of items.slice(1))
    assert.ok(shell.nodes.find((n) => n.id === peer.id).x > frame.x + frame.w)
  const host = { clientWidth: 1240, clientHeight: 840 }
  const v = { x: 312, y: 38, zoom: 0.87 }
  const next = branchViewport(web, shell, v, host)
  const center = (p, n) => [p.x + (n.x + n.w / 2) * p.zoom, p.y + (n.y + n.h / 2) * p.zoom]
  assert.deepEqual(center(next, frame), center(v, block))
  assert.equal(next.zoom, v.zoom)
  const restored = branchViewport(shell, web, next, host)
  assert.deepEqual(center(restored, block), center(v, block))
  assert.equal(branchViewport(web, web, v, host), undefined)
  assert.equal(branchViewport(web, shell, { ...v, x: -2000 }, host), undefined)
  const edge = branchViewport(web, shell, { ...v, x: -60, y: -200 }, host)
  assert.ok(edge.x + frame.x * edge.zoom >= 12)
  assert.ok(edge.y + frame.y * edge.zoom >= 60)
})

test('Контур объясняет условие фильтра и отделяет пробелы от изменения логики', () => {
  const before =
    'const below = items.filter((n) => n !== root && resource({kind:attachments.get(n.id)}))'
  const after =
    'const below = items.filter((n) => n !== root && resource({ kind: attachments.get(n.id) }))'
  const compare = (a, b) =>
    changeMeaning({ before: [a], after: [b], removed: 1, added: 1, language: 'JavaScript' })
  const brief = compare(before, after)
  assert.equal(brief.formatting, true)
  assert.match(brief.effect, /below.*items.*root.*resource.*kind.*attachments.*n.id/)
  const updated = compare(
    before,
    "const below = items.filter((n) => n !== root && n.kind === 'cache')",
  )
  assert.ok(!updated.formatting)
  assert.match(updated.text, /Раньше.*resource.*Теперь.*cache/)
  assert.ok(!compare('return "a b"', 'return "ab"').formatting)
  assert.ok(!compare('return x', 'return\nx').formatting)
  assert.ok(!compare('const x = 2n', 'const x=3n').formatting)
  const wrapped = compare('if (age >= 18 && active)', 'if (\n  age >= 18 &&\n  active\n)')
  assert.equal(wrapped.formatting, true)
  assert.match(wrapped.effect, /age.*18.*active/)
  assert.match(compare('if (age >= 18) {', 'if (age >= 21) {').text, /Раньше.*18.*Теперь.*21/)
  assert.deepEqual(compare('•••', after), {})
  const css = changeMeaning({
    before: [],
    after: ['.card strong {', '  hyphens: none;', '}'],
    language: 'CSS',
    added: 3,
    removed: 0,
  })
  assert.match(css.effect, /дефис/)
  assert.match(css.text, /\.card strong/)
  const multiline = changeMeaning({
    before: [],
    after: ['const list = rows.filter(row =>', '  row.count >= 5 && !row.hidden', ')'],
    added: 3,
    removed: 0,
    language: 'TypeScript',
  })
  assert.match(multiline.text, /count.*5.*hidden/)
  const start = 'const chosen = users.filter('
  const rest = ['  u => u.active && !u.blocked', ')', 'const other = rows.filter(extra)']
  assert.match(lineMeaning(start, 'JavaScript', rest), /chosen.*users.*active.*blocked/)
  assert.doesNotMatch(lineMeaning(start, 'JavaScript', rest), /other|extra/)
  assert.match(lineMeaning('if (ready) send()', 'JavaScript'), /ready.*send\(\)/)
})

test('Пояснение CLI относится только к уникальной строке следующего сохранения в том же файле', async (t) => {
  const file = 'frontend/src/main.js'
  const initial = 'export const original = 1\n'
  const { p, request } = await project(t, { [file]: initial })
  const anchor = 'export const list = items.filter(item => item.active)'
  const note = {
    file,
    anchor,
    why: 'В выборку попадали архивные записи.',
    goal: 'Показывать только актуальные записи.',
  }
  await request({ action: 'agent-note', note })
  const save = async (text) => {
    await writeFile(join(p.root, file), text)
    p.at = 0
    const { version, changes } = await request({ action: 'changes' })
    return changes.filter((c) => c.version === version)
  }
  const rows = await save('// заголовок\n' + initial + anchor + '\n')
  assert.equal(rows.length, 2)
  assert.equal(rows[0].line, 3)
  assert.ok(!rows[1].note)
  assert.equal(rows[0].note.why, note.why)
  assert.equal((await request({ action: 'note', id: rows[0].id })).goal, note.goal)
  const atLine = await request({ action: 'code', file, line: 3 })
  assert.equal(atLine.change.note.goal, note.goal)
  assert.match(atLine.change.meaning.text, /item.active/)
  assert.equal((await request({ action: 'code', file, line: 1 })).change, undefined)
  const notes = await request({ action: 'file-notes', file })
  assert.equal(notes.find((n) => n.line === 3).why, note.why)
  await assert.rejects(request({ action: 'agent-note', note }), /новую строку/)
  await save(initial)
  await request({ action: 'agent-note', note })
  const [twice] = await save(initial + anchor + '\n' + anchor + '\n')
  assert.ok(!twice.note)
  assert.deepEqual(await request({ action: 'file-notes', file }), [])
  await save(initial)
  await request({ action: 'agent-note', note })
  await save(initial + '// другое сохранение\n')
  const [late] = await save(initial + anchor + '\n')
  assert.ok(!late.note)
})

test('При сохранении смысловая правка видна раньше отступов, строка фильтра сохраняет пояснение', async (t) => {
  const file = 'frontend/src/main.js'
  const css = 'frontend/src/map.css'
  const source = 'const below = items.filter(n => n !== root && resource({kind:types.get(n.id)}))'
  const { p, request } = await project(t, { [file]: source, [css]: '.card { color: black; }\n' })
  await writeFile(
    join(p.root, file),
    source.replace('{kind:types.get(n.id)}', '{ kind: types.get(n.id) }'),
  )
  await writeFile(
    join(p.root, css),
    '.card { color: black; }\n.card strong {\n  hyphens: none;\n}\n',
  )
  p.at = 0
  const { changes } = await request({ action: 'changes' })
  assert.deepEqual(
    changes.map((c) => c.file),
    [css, file],
  )
  assert.match(changes[0].meaning.effect, /дефис/)
  assert.equal(changes[1].meaning.formatting, true)
  assert.deepEqual(changes[1].hints, [])
  const { change } = await request({ action: 'code', file, line: 1 })
  assert.match(change.meaning.text, /пробелы внутри строки/)
  assert.match(change.meaning.effect, /below.*исключается root.*resource.*kind.*types.*n.id/)
})

test('Привязывает вызов к подтверждённому внешнему сервису на C1 и C2, когда обе строки в одном клиенте', async (t) => {
  const { p, request } = await project(t, {
    'server/main.js': [
      'const server = createServer(handler)',
      'async function handler() {',
      '  await client.connect(transport)',
      '}',
    ].join('\n'),
  })
  const body = { action: 'refresh', builder: 'architect', scope: '@context' }
  function run(schema, prompt) {
    const data = JSON.parse(prompt.split('\n').at(-1))
    if (schema.properties.queries) {
      return {
        observations: [],
        queries: data.history.length ? [] : [{ tool: 'read', key: '0', line: 1 }],
      }
    }
    const [id] = data.units[0]
    return {
      summary: 'Доступ к задачам',
      actor: '',
      action: '',
      entries: [],
      units: [
        { id, name: 'Адаптер', kind: 'service', ref: '0:1', purpose: 'Обращается к трекеру' },
        { id: 100000, name: 'Трекер', kind: 'external', ref: '0:3', purpose: 'Хранит задачи' },
      ],
      supportParts: [],
      components: [],
      http: [],
      issues: [],
      links: [{ from: '0:3', to: 'unit:100000', action: 'Получает задачи' }],
    }
  }
  const context = await request(body, run)
  assert.equal(context.links.length, 1)
  assert.equal(context.links[0].toName, 'Трекер')
  const [edge] = p.accepted.overview.links
  assert.deepEqual([edge.fromName, edge.toName], ['Адаптер', 'Трекер'])
  assert.deepEqual(edge.refs[0].source, { file: 'server/main.js', line: 3 })
  const signature = p.accepted.signature
  for (const to of ['unit:123456', 'unit:0']) {
    await assert.rejects(
      request(body, (...args) => {
        const answer = run(...args)
        if (answer.links) answer.links[0].to = to
        return answer
      }),
      /две строки|за пределами/,
    )
    assert.equal(p.accepted.signature, signature)
  }
})

test('Два упоминания пути SQLite не смешивают её с хранилищем без адреса', async (t) => {
  const { p } = await project(t, {
    'backend/activity.js': [
      "const path = join(root, 'activity.sqlite')",
      "const label = join(root, 'activity.sqlite')",
      "db.exec('INSERT INTO log VALUES (1)')",
    ].join('\n'),
    'backend/store.js': [
      "import sqlite from 'node:sqlite'",
      "db.exec('INSERT INTO orders VALUES (1)')",
    ].join('\n'),
  })
  const stores = p.hierarchy.units.filter((n) => n.kind === 'database')
  assert.equal(stores.length, 2)
  assert.equal(stores.find((n) => !n.uncertain).source.file, 'backend/activity.js')
  assert.equal(stores.find((n) => n.uncertain).source.file, 'backend/store.js')
  const names = ['SQLite · Рабочие данные', 'SQLite · Активность']
  const view = {
    level: 'C2',
    trail: [],
    nodes: stores.map((node, i) => ({ ...node, name: names[i] })),
    links: [],
  }
  assert.deepEqual(
    buildSequence(view, '', true)
      .model.nodes.map((n) => n.name)
      .sort(),
    names.sort(),
  )
})

test('C1 сразу показывает всю границу системы даже при большом числе интеграций', async (t) => {
  const services = Array.from({ length: 15 }, (_, i) => 'api' + i + '.example.org')
  const { request } = await project(t, {
    'web/main.js': services.map((name) => "fetch('https://" + name + "/items')").join('\n'),
  })
  const context = await request({ scope: '@context' })
  for (const all of [false, true]) {
    const { model, focused } = buildSequence(context, '', all)
    const external = model.nodes.filter((node) => node.kind === 'external')
    assert.equal(focused, false)
    assert.deepEqual(external.map((n) => n.name).sort(), [...services].sort())
    for (const node of external) {
      assert.ok(model.edges.some((e) => e.source === '@system' && e.target === node.id))
    }
  }
})
