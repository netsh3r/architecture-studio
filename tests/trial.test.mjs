import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scan } from '../src/server/repository.mjs'
import { simulate } from '../src/server/trial.mjs'
import { reviewPlan, walkFrame } from '../src/diagram/walk.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'kontur-trial-'))
  t.after(() => rm(root, { recursive: true }))
  const source = `function main(allow, user) {
  if (!allow) return 0
  return load(user.id)
}

function load(id) {
  if (id > 0) return 2
  return 3
}

const run = (active) => active && load(1)
`
  await writeFile(join(root, 'app.js'), source)
  const index = await scan(await realpath(root))
  const fn = (name) => index.functions.find((item) => item.name === name)
  const tryPath = (name, input) =>
    simulate(index, { entry: fn(name).id, version: index.version, input })
  return { index, fn, tryPath }
}

test('Проба выбирает только достижимые вызовы и передаёт поля объекта', async (t) => {
  const { fn, tryPath } = await fixture(t)
  const denied = await tryPath('main', { allow: false })
  assert.ok(!denied.steps.some((step) => step.target))
  const allowed = await tryPath('main', { allow: true, user: { id: 5 } })
  const entry = allowed.steps.find((step) => step.id === fn('load').id)
  assert.equal(entry.values.id, 5)
  assert.ok(allowed.steps.some((step) => step.title.includes('return 2')))
  assert.ok(!(await tryPath('run', { active: false })).steps.some((step) => step.target))
  assert.ok((await tryPath('run', { active: true })).steps.some((step) => step.target))
})

test('Проба останавливается при нехватке данных или смене версии', async (t) => {
  const { index, tryPath } = await fixture(t)
  const missing = await tryPath('main', {})
  assert.match(missing.stop, /Не хватает данных/)
  await assert.rejects(tryPath('main', []), /объект JSON/)
  await assert.rejects(simulate(index, { version: 'old' }), /Код изменился/)
})

test('Маршрут связывает контейнер, компонент и строку вызова', async (t) => {
  const { index, fn } = await fixture(t)
  const { model, functions } = index
  const plan = reviewPlan(model, functions)
  const frame = (level) => walkFrame(model, index, plan, 0, level)
  assert.equal(frame('C2').selected, fn('main').unit)
  assert.deepEqual(frame('C3').files, ['app.js'])
  assert.equal(frame('C4').ref.line, 3)
  assert.equal(frame('C4').graph.edges[0].target, fn('load').id)
  const final = walkFrame(model, index, plan, plan.length, 'C2')
  assert.equal(final.graph.nodes.length, model.nodes.length)
})
