const { traceNode, traceProcess } = require('./processes')
const { randomUUID } = require('node:crypto')
const { realpath } = require('node:fs/promises')
const path = require('node:path')
const v = require('vscode')

async function execute(root, item, suite, files, run, recording, receive) {
  const file = path.resolve(root, item.id)
  if (!file.startsWith(root + path.sep) || (await realpath(file)) !== file) {
    throw Error('Файл теста перемещён. Обновите проект.')
  }
  const external = ['python', 'ruby'].includes(suite.engine)
  const settings = v.workspace.getConfiguration('python', item.uri)
  const interpreter = settings.get('defaultInterpreterPath') || ''
  const python = path.isAbsolute(interpreter) ? interpreter : undefined
  const child = external
    ? traceProcess(root, suite, files, receive, python)
    : traceNode(root, suite, files, receive, recording)
  const cancel = run.token.onCancellationRequested(() => child.kill())
  const output = (chunk) =>
    run.appendOutput(chunk.toString().replace(/\r?\n/g, '\r\n'), undefined, item)
  child.stdout.on('data', output)
  child.stderr.on('data', output)
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code === 0))
  }).finally(() => cancel.dispose())
}

async function runFile(root, item, manifest, run, send) {
  const suite = manifest.suites.find((entry) => entry.file === item.id)
  const event = { id: randomUUID(), version: manifest.version, kind: 'test' }
  const frames = []
  function flush() {
    if (frames.length) send({ run: { ...event, frames: frames.splice(0) } })
  }
  send({ run: { ...event, start: item.id, language: suite.language, framework: suite.framework } })
  run.started(item)
  const timer = setInterval(flush, 90)
  let status = 'failed'
  try {
    const recording = { id: event.id, endpoint: manifest.endpoint }
    const passed = await execute(root, item, suite, manifest.files, run, recording, (frame) => {
      frames.push(frame)
      if (frames.length >= 24) flush()
    })
    if (run.token.isCancellationRequested) {
      run.skipped(item)
      status = 'stopped'
    } else if (passed) {
      run.passed(item)
      status = 'passed'
    } else {
      run.failed(item, new v.TestMessage('Тест не прошёл. Подробности в выводе запуска.'))
    }
  } catch (error) {
    run.errored(item, new v.TestMessage(error.message))
  } finally {
    clearInterval(timer)
    flush()
    send({ run: { ...event, status } })
  }
}

function registerTests(root, send, prepareTests, debugFile) {
  const controller = v.tests.createTestController('kontur.node', 'Контур · Тесты')
  let manifest
  const profile = controller.createRunProfile(
    'Контур · Записать поток',
    v.TestRunProfileKind.Run,
    launch,
    true,
  )

  async function launch(request) {
    try {
      await runTests(request, await prepareTests())
    } catch (error) {
      v.window.showErrorMessage(error.message)
    }
  }

  async function runTests(request, current) {
    update(current)
    const run = controller.createTestRun(request)
    const items =
      request.include ??
      manifest.tests
        .filter(
          (file) => !manifest.suites.some((suite) => suite.file === file && suite.level === 'E2E'),
        )
        .map((file) => controller.items.get(file))
    try {
      for (const item of items) {
        if (run.token.isCancellationRequested) break
        if (!item || !current.tests.includes(item.id) || request.exclude?.includes(item)) continue
        await runFile(root, item, current, run, send)
      }
    } finally {
      run.end()
    }
  }

  function update(next) {
    if (manifest?.version === next.version) return
    manifest = next
    for (const [file] of controller.items) {
      if (!next.tests.includes(file)) controller.items.delete(file)
    }
    for (const file of next.tests) {
      if (controller.items.get(file)) continue
      const uri = v.Uri.file(path.join(root, file))
      const suite = next.suites.find((entry) => entry.file === file)
      const item = controller.createTestItem(file, file, uri)
      item.range = new v.Range(0, 0, 0, 0)
      item.description = [suite.language, suite.framework, suite.level].filter(Boolean).join(' · ')
      controller.items.add(item)
    }
  }

  async function active() {
    const file = v.window.activeTextEditor?.document.uri.fsPath
    const relative = file && path.relative(root, file)
    const current = await prepareTests(relative).catch((error) =>
      v.window.showErrorMessage(error.message),
    )
    if (!current) return
    update(current)
    const item = relative && controller.items.get(relative)
    if (!item) return debugFile(file, current)
    return runTests(new v.TestRunRequest([item], undefined, profile), current)
  }

  return {
    update,
    active,
    dispose: () => controller.dispose(),
  }
}

module.exports = { registerTests }
