import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import processes from '../../bridge/extension/processes.js'
import { record, testManifest } from './recordings.mjs'

export function eligible(suites, choice) {
  return suites.filter((suite) => {
    if (suite.engine === 'debug' || suite.level === 'E2E') return false
    if (choice === '@integration') return suite.level === 'Интеграционный'
    return choice === '@all' || suite.file === choice
  })
}

function stopGroup(child, signal = 'SIGTERM') {
  if (!child.pid || child.exitCode !== null) return
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-child.pid, signal)
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}

function failurePoint(run, output) {
  const frames = run?.frames || []
  const found = frames.findLastIndex(({ file, line }) => {
    const position = output.includes(file + ':' + line + ':')
    const python = output.includes(file + '", line ' + line + ',')
    const dotnet = output.includes(file + ':line ' + line + '\n')
    return position || python || dotnet
  })
  const exact = found >= 0
  const index = exact ? found : frames.length - 1
  const step = frames[index]
  if (!step) return
  return { exact, index, run: run.id, unit: step.unit, file: step.file, line: step.line }
}

export function hasSkips(output) {
  const summary = /(?:skipped|пропущено)\s*:?\s*[1-9]\d*\b/i
  const count = /\b[1-9]\d* (?:skipped|ignored|pending)\b/i
  const empty = /no tests? (?:matches|found|ran)|^# tests 0$/im
  const zeroOnly = /running 0 tests/.test(output) && !/running [1-9]\d* test/.test(output)
  return summary.test(output) || count.test(output) || empty.test(output) || zeroOnly
}

function runSuite(project, suite, watch) {
  const { version, files } = testManifest(project.index)
  const file = join(project.root, suite.file)
  if (realpathSync(file) !== file) throw Error('Обновите список тестов')
  const run = { id: randomUUID(), version }
  const receive = (frame) => record(project, { ...run, frames: [frame] })
  const endpoint = project.terminal?.server.address()
  const detached = process.platform !== 'win32'
  const scripted = ['python', 'ruby'].includes(suite.engine)
  const child = scripted
    ? processes.traceProcess(project.root, suite, files, receive, undefined, detached)
    : processes.traceNode(project.root, suite, files, receive, { ...run, endpoint, detached })
  record(project, {
    ...run,
    kind: 'test',
    origin: 'watch',
    start: suite.file,
    language: suite.language,
    framework: suite.framework,
  })
  let forceStop
  watch.stop = () => {
    if (forceStop) return
    stopGroup(child)
    forceStop = setTimeout(() => stopGroup(child, 'SIGKILL'), 3000)
  }
  // В браузер передаём только позицию в проекте, без вывода теста.
  let output = ''
  for (const pipe of [child.stdout, child.stderr]) {
    pipe.on('data', (chunk) => {
      output = (output + chunk).slice(-16000)
    })
  }
  return new Promise((resolve) => {
    const timer = setTimeout(watch.stop, 300000)
    let launchError = false
    child.once('error', () => {
      launchError = true
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      clearTimeout(forceStop)
      let status = code === 0 ? 'passed' : 'failed'
      if (launchError || code === null || forceStop) status = 'stopped'
      const skipped = status === 'passed' && hasSkips(output)
      record(project, { ...run, status: skipped ? 'complete' : status })
      const trace = project.runs.find((item) => item.id === run.id)
      const point = status === 'failed' && failurePoint(trace, output)
      resolve({ status, point, skipped })
    })
  })
}

export function schedule(project, reason = 'Правки', now = Date.now()) {
  const watch = project.watch
  if (!watch || watch.due <= now) return
  watch.reason = reason
  const delayLimit = (watch.started ?? now) + watch.interval * 1000
  watch.due = reason === 'Правки' ? Math.min(now + 3000, delayLimit) : now
  watch.state = { status: 'pending' }
}

export function configureWatch(project, { action, choice, interval }) {
  if (action === 'stop') {
    const watch = project.watch
    if (watch) watch.cancelled = true
    watch?.stop?.()
    delete project.watch
    return { enabled: false }
  }
  if (action !== 'start' || ![15, 30, 60].includes(interval)) {
    throw Error('Выберите интервал проверки')
  }
  if (project.watch) throw Error('Наблюдение уже включено')
  if (!eligible(testManifest(project.index).suites, choice).length) {
    throw Error('Нет подходящих тестов для фонового запуска')
  }
  project.watch = { choice, interval }
  schedule(project, 'Включение')
  return { enabled: true }
}

async function runBatch(project, watch, launch) {
  const { index } = project
  const suites = eligible(testManifest(index).suites, watch.choice)
  const state = (watch.state = { status: 'running', total: suites.length, passed: 0 })
  state.skipped = []
  watch.started = Date.now()
  delete watch.due
  try {
    if (!suites.length) throw Error('Тесты недоступны')
    for (const suite of suites) {
      state.file = suite.file
      const result = await launch(project, suite, watch)
      if (watch.cancelled || watch.due) return
      if (result.status !== 'passed') {
        Object.assign(state, result)
        return
      }
      if (result.skipped) state.skipped.push(suite.file)
      else state.passed++
    }
    state.status = state.skipped.length ? 'partial' : 'passed'
  } catch {
    state.status = 'stopped'
  } finally {
    delete watch.stop
    state.finished = Date.now()
  }
}

export function sourceChanged(before, after) {
  const files = new Set([...before.entries.keys(), ...after.entries.keys()])
  for (const file of files) {
    const previous = before.entries.get(file)
    const current = after.entries.get(file)
    if (previous?.text === current?.text) continue
    const { language } = current || previous
    if (!/^(Markdown|Text|JSON|XML|YAML|TOML|Другие|Без расширения)/.test(language)) return true
    if (/(package\.json|pubspec\.yaml|Cargo\.toml|\.csproj|pyproject\.toml)$/.test(file)) return true
  }
  return false
}

export function tick(project, launch = runSuite) {
  const watch = project.watch
  if (!watch?.due || watch.due > Date.now() || project.batch) return
  if (project.runs?.some((run) => run.status === 'running')) return
  project.batch = runBatch(project, watch, launch).finally(() => {
    delete project.batch
  })
  return project.batch
}

export function watchStatus(project) {
  if (!project.watch) return null
  const { choice, interval, reason, state, due } = project.watch
  return { choice, interval, reason, due, ...state }
}
