import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hierarchyRequest } from '../src/server/projects.mjs'
import { readJourneys } from '../src/server/journeys.mjs'
import {
  boardLayout,
  compactJourney,
  divergence,
  emptyJourney,
  matchesJourney,
  sourceSpans,
  stepComponents,
} from '../src/ui/journeyModel.mjs'

const path = 'frontend/src/index.ts'
const code =
  "export function read(){ return apiJson('/items') }\nconst password = 'hidden-value'\nexport const retry = read"
const settings = { engine: 'test', effort: 'low' }
async function project(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'journeys-')))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const root = join(folder, 'src')
  await mkdir(join(root, 'frontend', 'src'), { recursive: true })
  await mkdir(join(root, 'backend'))
  await writeFile(join(root, path), code)
  await writeFile(join(root, '.env'), 'never-share')
  await writeFile(
    join(root, 'backend', 'main.py'),
    "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef items(): return []",
  )
  const p = { root, file: join(folder, 'architecture.json') }
  const request = (body, run, signal = new AbortController().signal, progress) =>
    hierarchyRequest(p, { snapshot: 'accepted', ...body }, signal, run, progress)
  await request({ action: 'refresh', builder: 'local' })
  const book = await request({ action: 'journeys' })
  const base = { revision: book.revision, version: book.version, signature: book.signature }
  const file = p.accepted.files.findIndex((f) => f.file === path)
  const part = book.components.find((c) => c.files.includes(path))
  assert.ok(part)
  return { request, book, base, file, part, p, folder }
}

function answer(file) {
  return {
    journeys: [
      {
        title: 'Открыть список',
        actor: 'Читатель',
        description: 'Запросить список доступных задач',
        steps: [
          {
            title: 'Перейти к списку',
            question: 'Запросить ещё раз?',
            when: '',
            detail: 'Клиент запрашивает задачи',
            refs: [file + ':1'],
            uncertain: false,
          },
          {
            title: 'Повторить',
            question: '',
            when: 'Да',
            detail: 'Повторный запрос',
            refs: [file + ':3'],
            uncertain: false,
          },
          {
            title: 'Отменить',
            question: '',
            when: 'Нет',
            detail: 'Переход требует проверки',
            refs: [file + ':2', '9999:7'],
            uncertain: false,
          },
        ],
        paths: [
          { name: 'Повтор', order: [1, 2, 1], outcome: 'Список получен' },
          { name: 'Отмена', order: [1, 3], outcome: 'Запрос отменён' },
        ],
      },
    ],
  }
}
function analyst(file, modify = () => {}) {
  let calls = 0
  return async (schema, prompt, signal, options) => {
    assert.doesNotMatch(prompt, /hidden-value|never-share/)
    assert.equal(options.engine, settings.engine)
    const data = JSON.parse(prompt.split('\n').at(-1))
    calls++
    if (calls === 1)
      return { observations: [], queries: [{ tool: 'read', key: String(file), line: 1 }] }
    assert.match(data.history[0][0].rows[0][1], /apiJson/)
    if (calls === 2) return { observations: [], queries: [] }
    assert.equal(calls, 3)
    options.onRuntime(settings)
    const result = answer(file)
    await modify(result.journeys[0], data)
    return result
  }
}
function manual(book, part) {
  const j = emptyJourney(book)
  Object.assign(j, { title: 'Выбрать задачу', description: 'Открыть задачи' })
  Object.assign(j.steps[0], {
    title: 'Клик',
    detail: 'Открывается список',
    refs: [{ file: path, line: 1 }],
    components: [part.id],
    uncertain: false,
  })
  j.paths[0].outcome = 'Список'
  return j
}

test('ИИ исследует код, отдаёт только проверенные адреса, оставляет варианты и исходную модель целыми до сохранения', async (t) => {
  const { request, book, base, file, part, p, folder } = await project(t)
  const original = await readFile(p.file, 'utf8')
  const progress = []
  const suggestion = await request(
    { ...base, action: 'journey-suggest', settings },
    analyst(file),
    undefined,
    (_, detail, e) => {
      if (e?.stage === 'journeys') progress.push(detail)
    },
  )
  assert.equal(progress.length, 3)
  assert.deepEqual(suggestion.runtime, settings)
  const [item] = suggestion.journeys
  assert.deepEqual(item.steps[0].refs, [{ file: path, line: 1 }])
  assert.deepEqual(item.steps[0].components, [part.id])
  assert.deepEqual(item.steps[2].refs, [])
  assert.equal(item.steps[2].uncertain, true)
  assert.deepEqual((await request({ action: 'journeys' })).items, [])
  const saved = await request({ ...base, action: 'journey-save', journeys: [item] })
  assert.notEqual(saved.revision, book.revision)
  const read = await hierarchyRequest(
    { root: p.root, file: p.file },
    { action: 'journeys', snapshot: 'accepted' },
  )
  assert.deepEqual(read.items, [item])
  assert.equal(read.items[0].steps[0].question, 'Запросить ещё раз?')
  assert.equal(read.items[0].steps[1].when, 'Да')
  assert.equal(await readFile(p.file, 'utf8'), original)
  assert.deepEqual(readJourneys(await readFile(join(folder, 'business-journeys.json'), 'utf8')), [
    item,
  ])
  const again = await request(
    {
      ...base,
      revision: saved.revision,
      action: 'journey-suggest',
      settings,
      id: item.id,
      request: 'Проверь отмену',
    },
    analyst(file, (j, data) => {
      assert.equal(data.current.title, item.title)
      assert.equal(data.request, 'Проверь отмену')
      j.title = 'Изменено'
    }),
  )
  assert.equal(again.journeys[0].id, item.id)
  assert.deepEqual((await request({ action: 'journeys' })).items, [item])
  const changed = await request({
    ...base,
    action: 'journey-save',
    id: item.id,
    revision: saved.revision,
    journeys: again.journeys,
  })
  assert.equal(changed.items.length, 1)
  assert.equal(changed.items[0].title, 'Изменено')
  await assert.rejects(request({ ...base, action: 'journey-delete', id: item.id }), /уже изменены/)
  const removed = await request({
    ...base,
    action: 'journey-delete',
    id: item.id,
    revision: changed.revision,
  })
  assert.deepEqual(removed.items, [])
})

test('Сохранение проверяет связи с компонентами, актуальность индекса и номера шагов', async (t) => {
  const { request, base, book, part, p } = await project(t)
  const item = manual(book, part)
  const save = (j) => request({ ...base, action: 'journey-save', journeys: [j] })
  const step = (fields) => ({ ...item, steps: [{ ...item.steps[0], ...fields }] })
  await assert.rejects(save(step({ components: [] })), /Компонент/)
  await assert.rejects(save(step({ components: ['missing'] })), /Компонент/)
  await assert.rejects(save(step({ refs: [{ file: path, line: 2 }] })), /Источник/)
  await assert.rejects(save(step({ refs: [{ file: '../outside', line: 1 }] })), /строки/)
  await assert.rejects(
    save({ ...item, paths: [{ ...item.paths[0], order: [1, 3] }] }),
    /отсутствующий/,
  )
  await assert.rejects(save({ ...item, steps: [...item.steps, ...item.steps] }), /хотя бы один/)
  await assert.rejects(save({ ...item, version: 'old' }), /изменился/)
  await writeFile(join(p.root, path), code + '\nexport const next = 1')
  await assert.rejects(save(item), /актуальные|изменились/)
  assert.deepEqual((await request({ action: 'journeys' })).items, [])
})

test('Не принимаем вымышленные ветки, отменённый анализ и результат, пришедший после изменения путей', async (t) => {
  const { request, base, book, part, file } = await project(t)
  const body = { ...base, action: 'journey-suggest', settings }
  await assert.rejects(
    request(
      body,
      analyst(file, (j) => {
        j.paths[1].order = [3]
      }),
    ),
    /подтвердить/,
  )
  await assert.rejects(
    request(
      body,
      analyst(file, (j) => {
        j.steps[0].refs = ['1000:1']
        j.steps[1].refs = []
      }),
    ),
    /проверяемых/,
  )
  const job = new AbortController()
  await assert.rejects(
    request(
      body,
      analyst(file, () => job.abort()),
      job.signal,
    ),
    { name: 'AbortError' },
  )
  const item = manual(book, part)
  await assert.rejects(
    request(
      body,
      analyst(file, async () => {
        await request({ ...base, action: 'journey-save', journeys: [item] })
      }),
    ),
    /За время анализа/,
  )
  assert.deepEqual((await request({ action: 'journeys' })).items, [item])
})

test('Общий шаг сохраняется при удалении из одной ветки, повторы и исходы остаются на местах', () => {
  const input = {
    ...answer(1).journeys[0],
    steps: [
      { title: 'Первый', components: ['a'], refs: [] },
      { title: 'Убрали' },
      { title: 'Финал', components: ['b'], refs: [] },
    ],
    paths: [
      { name: 'Раз', order: [1, 3, 1] },
      { name: 'Два', order: [3] },
    ],
  }
  const result = compactJourney(input)
  assert.deepEqual(
    result.paths.map((p) => p.order),
    [[1, 2, 1], [2]],
  )
  assert.equal(divergence([1, 2, 1], [1, 2, 3]), 2)
  assert.deepEqual([...stepComponents(result)], ['a', 'b'])
  assert.ok(matchesJourney(result, 'СПРИНТ финал', new Map([['b', { name: 'Карточка спринта' }]])))
  assert.deepEqual(sourceSpans([3, 1, 2, 5].map((line) => ({ file: path, line }))), [
    { file: path, line: 1, end: 3 },
    { file: path, line: 5, end: 5 },
  ])
  assert.throws(() => readJourneys('invalid'), /оставлен без изменений/)
})

test('На широком холсте видны все шестнадцать путей, на телефоне остаётся одна колонка', () => {
  const { cols, w, h, gap, x0 } = boardLayout(16, 1156, 800)
  assert.equal(cols, 4)
  assert.ok((h + gap) * 4 + gap <= 800 - 56)
  assert.ok(x0 + (w + gap) * 4 <= 1156)
  assert.equal(boardLayout(16, 365, 612).cols, 1)
  assert.ok(boardLayout(16, 365, 612).w <= 365)
})
