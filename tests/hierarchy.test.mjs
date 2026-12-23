import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { hierarchyRequest, projectApi } from '../src/server/projects.mjs'
import { buildHierarchy, hierarchyView } from '../src/server/hierarchy.mjs'
import { groundedAnswer } from '../src/server/architecture-ai.mjs'
import { rulesFor } from '../src/server/rules.mjs'
import { latestRequest, neighborhood, overview } from '../src/ui/hierarchy.mjs'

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
  assert.equal(methods.trail.length, 4)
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
