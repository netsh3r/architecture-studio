import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { testDebugger } from '../bridge/extension/automatic.js'
import { scan } from '../src/server/repository.mjs'
import { watchTerminal } from '../src/server/terminal.mjs'

test('Обычная отладка и остановка на входе остаются под управлением пользователя', () => {
  const config = { type: 'debugpy', request: 'launch', name: 'Test assistant' }
  assert.equal(testDebugger(config), false)
  assert.equal(testDebugger({ ...config, module: 'pytest' }), true)
  assert.equal(testDebugger({ ...config, module: 'pytest', stopOnEntry: true }), false)
  assert.equal(testDebugger({ ...config, module: 'unittest', noDebug: true }), false)
  assert.equal(testDebugger({ type: 'go', request: 'launch', mode: 'test' }), true)
})

async function shell(env, command, cwd) {
  const child = spawn('/bin/zsh', ['-i'], { env, cwd, timeout: 45000 })
  let output = ''
  child.stdout.on('data', (data) => (output += data))
  child.stderr.resume()
  child.stdin.end(command + '\nprint "result=$? socket=[$KONTUR_TEST_SOCKET]"\nexit\n')
  const [code] = await once(child, 'close')
  assert.equal(code, 0)
  assert.match(output, /result=0 socket=\[\]/)
  return output
}

const macOnly = { skip: process.platform !== 'darwin' }
test('Cargo E2E передаёт вызов библиотеки и сумму без правок в проекте', macOnly, async (t) => {
  if (!process.env.PATH.split(':').some((dir) => existsSync(join(dir, 'cargo'))))
    return t.skip('Нет Cargo')
  const home = await mkdtemp('/private/tmp/kontur-cargo-')
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'shop')
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'tests'))
  const manifest = '[package]\nname = "shop"\nversion = "1.0.0"\nedition = "2021"\n'
  await writeFile(join(root, 'Cargo.toml'), manifest)
  const source = `pub fn total(price: i32) -> i32 {
    let amount = price * 2;
    amount
}`
  const file = 'tests/checkout_e2e.rs'
  const scenario = `#[test]
fn checkout() {
    let result = shop::total(21);
    assert_eq!(result, 42);
}`
  await writeFile(join(root, 'src/lib.rs'), source)
  await writeFile(join(root, file), scenario)
  const env = { HOME: home, ZDOTDIR: home, PATH: process.env.PATH, HISTFILE: '/dev/null' }
  execFileSync('/bin/zsh', ['terminal/install.zsh'], { env })
  const index = await scan(root)
  const project = { root, index }
  watchTerminal(project, async () => index, join(home, '.local/share/kontur/run'))
  t.after(() => project.terminal?.close())
  if (!project.terminal.server.listening) await once(project.terminal.server, 'listening')
  const output = await shell(env, 'cargo test --offline --test checkout_e2e', root)
  assert.match(output, /1 passed/)
  assert.equal(project.runs.length, 1)
  assert.equal(project.runs[0].status, 'passed')
  assert.ok(project.runs[0].frames.some((step) => step.values.amount === '42'))
  assert.ok(
    project.runs[0].frames.some((step) => step.caller?.file === file && step.file === 'src/lib.rs'),
  )
  assert.equal(await readFile(join(root, file), 'utf8'), scenario)
})

test('Обычный zsh записывает Node и Python без повторного запуска', macOnly, async (t) => {
  const home = await mkdtemp('/tmp/kontur-shell-')
  t.after(() => rm(home, { recursive: true, force: true }))
  const env = { HOME: home, ZDOTDIR: home, PATH: process.env.PATH, HISTFILE: '/dev/null' }
  execFileSync('/bin/zsh', ['terminal/install.zsh'], { env })
  const root = process.cwd()
  const index = await scan(root)
  const project = { root, index }
  const folder = join(home, '.local/share/kontur/run')
  watchTerminal(project, async () => index, folder)
  t.after(() => project.terminal?.close())
  const { server } = project.terminal
  try {
    if (!server.listening) await once(server, 'listening')
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Система запретила локальные сокеты')
    throw error
  }

  // Node 26 сменил формат по умолчанию. Проверяем ровно один запуск по строке TAP.
  const output = await shell(env, 'node --test --test-reporter=tap tests/notification.test.mjs')
  assert.equal(output.match(/ok 1 - /g)?.length, 1)
  assert.equal(project.runs.length, 1)
  const [first] = project.runs
  assert.equal(first.status, 'passed')
  await shell(env, 'python3 -m unittest discover -s bridge')
  assert.equal(project.runs.length, 2)
  assert.equal(project.runs[0].framework, 'unittest')
  for (const run of project.runs) {
    assert.equal(run.origin, 'terminal')
    const amounts = run.frames.map((frame) => frame.values['event.total'])
    assert.ok(amounts.includes(1200))
    assert.ok(amounts.includes(1050))
  }
  const calls = Array.from(project.observed.values())
  assert.ok(calls.some((call) => call.run === first.id && call.to.file === 'scenario/notify.mjs'))
  await shell({ ...env, KONTUR_AUTO: '0' }, 'node --test tests/notification.test.mjs')
  assert.equal(project.runs.length, 2)
})
