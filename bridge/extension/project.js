const { readLocals } = require('./locals')
const { realpath } = require('node:fs/promises')
const { registerTests } = require('./testing')
const { registerDebugTests } = require('./debug-tests')
const v = require('vscode'),
  http = require('node:http'),
  path = require('node:path')
const { createInterface } = require('node:readline'),
  { createHash, randomUUID } = require('node:crypto')
async function snapshot(item, root) {
  const { session, threadId, frameId } = item,
    { stackFrames } = await session.customRequest('stackTrace', { threadId, startFrame: 0, levels: 40 })
  const active = stackFrames.find((f) => f.id === frameId),
    source = active?.source?.path
  if (!source || !path.isAbsolute(source) || !source.startsWith(root + path.sep)) return null
  const values = await readLocals(session, frameId).catch(() => ({}))
  const index = stackFrames.indexOf(active)
  const caller = stackFrames[index + 1]
  const parent = caller?.source?.path
  const inside = parent?.startsWith(root + path.sep)
  return {
    file: path.relative(root, source),
    line: active.line,
    frame: {
      session: session.id,
      title: session.name,
      token: randomUUID(),
      name: active.name,
      thread: threadId,
      depth: stackFrames.length - index,
      caller: inside ? { file: path.relative(root, parent), line: caller.line } : undefined,
      values,
    },
  }
}

async function revealRecording(root, { file, line, text }) {
  if (v.debug.activeDebugSession || !Number.isSafeInteger(line) || line < 1) return
  const resolved = path.resolve(root, file)
  if (!resolved.startsWith(root + path.sep) || (await realpath(resolved)) !== resolved) return
  const document = await v.workspace.openTextDocument(v.Uri.file(resolved))
  if (document.isDirty || line > document.lineCount) return
  const row = document.lineAt(line - 1)
  if (row.text !== text.replace(/\r$/, '')) return
  await v.window.showTextDocument(document, {
    preview: true,
    preserveFocus: true,
    selection: row.range,
  })
}

function connectProject(state, testFile, background = false) {
  const folders = v.workspace.workspaceFolders,
    dir = folders?.length === 1 ? folders[0] : null
  if (!v.workspace.isTrusted || dir?.uri.scheme !== 'file')
    return v.window.showWarningMessage('Откройте один доверенный локальный проект.')
  state.stop?.()
  const root = dir.uri.fsPath,
    channel = randomUUID(),
    hooks = []
  let closed = false,
    current,
    sequence = 0
  const options = {
    hostname: '127.0.0.1',
    port: 4317,
    path: '/project-editor',
    method: 'POST',
    headers: { 'X-Kontur-Editor': '1', 'Content-Type': 'application/json' },
  }
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
  const send = (data) => {
    if (!closed)
      http
        .request({ ...options, agent }, (r) => r.resume())
        .on('error', () => {})
        .end(JSON.stringify({ ...data, root, channel }))
  }
  const stop = () => {
    if (closed) return
    closed = true
    if (state.stop === stop) state.stop = null
    state.active = null
    agent.destroy()
    req.destroy()
    for (const h of hooks) h.dispose()
  }
  state.stop = stop
  const req = http.request(options, async (stream) => {
    if (stream.statusCode !== 200) {
      stream.resume()
      stop()
      if (!background) v.window.showWarningMessage('Сначала откройте эту же папку в Контуре.')
      return
    }
    async function prepareTests(testFile) {
      const url = 'http://' + options.hostname + ':' + options.port + options.path
      const response = await fetch(url, {
        method: 'POST',
        headers: options.headers,
        body: JSON.stringify({ root, channel, prepareTests: true, testFile }),
        redirect: 'error',
      })
      const data = await response.json()
      if (!response.ok || closed) throw Error(data.error || 'Подключите проект заново.')
      return data
    }

    const automatic = registerDebugTests(root, send, snapshot, prepareTests)
    const tests = registerTests(root, send, prepareTests, automatic.debugFile)
    hooks.push(tests, automatic)
    let version
    if (!background) {
      v.window
        .showInformationMessage('Контур подключён. Тесты записываются автоматически.', 'Отключить')
        .then((answer) => {
          if (answer && !closed) {
            state.paused = true
            stop()
          }
        })
    }
    async function changed(item) {
      if (automatic.owns(item?.session)) return
      const n = ++sequence,
        prior = current
      current = null
      if (item?.frameId == null) {
        if (!v.debug.activeDebugSession) send({ notice: 'Ожидание запуска отладки' })
        else if (prior) send({ notice: 'Выполняется программа' })
        return
      }
      try {
        const data = await snapshot(item, root)
        if (n !== sequence || closed) return
        if (!data) return send({ notice: 'Остановка вне проекта' })
        current = { item, token: data.frame.token }
        send(data)
      } catch {
        if (n === sequence) send({ notice: 'Кадр недоступен. Проверьте отладчик VS Code.' })
      }
    }
    const focus = (editor) => {
      const file = editor?.document.uri.fsPath
      if (!current && file?.startsWith(root + path.sep))
        send({ file: path.relative(root, file), line: editor.selection.active.line + 1 })
    }
    hooks.push(
      v.debug.onDidChangeActiveStackItem(changed),
      v.debug.onDidTerminateDebugSession((session) => {
        send({ run: { id: session.id, version, status: 'finished' } })
        changed(v.debug.activeStackItem)
      }),
      v.window.onDidChangeActiveTextEditor(focus),
      v.window.onDidChangeTextEditorSelection((e) => focus(e.textEditor)),
    )
    focus(v.window.activeTextEditor)
    changed(v.debug.activeStackItem)
    try {
      for await (const line of createInterface({ input: stream })) {
        const { step, testing, reveal } = JSON.parse(line)
        if (reveal) {
          await revealRecording(root, reveal).catch(() => {})
          continue
        }
        if (testing) {
          const first = !version
          version = testing.version
          tests.update(testing)
          state.active = tests.active
          const selected = v.window.activeTextEditor?.document.uri.fsPath
          if (first && testFile && testFile === selected) {
            void tests.active()
          }
          continue
        }
        const item = v.debug.activeStackItem
        if (
          !current ||
          step !== current.token ||
          current.item.session !== item?.session ||
          item.threadId !== current.item.threadId ||
          item.frameId !== current.item.frameId
        ) {
          send({ notice: 'Кадр изменился. Выберите строку в отладчике.' })
          continue
        }
        current = null
        await v.commands.executeCommand('workbench.action.debug.stepOver')
      }
    } catch {
    } finally {
      stop()
    }
  })
  req.on('error', () => {
    if (!closed && !background) {
      v.window.showWarningMessage('Откройте Контур и подключите проект снова.')
    }
    stop()
  })
  req.end(JSON.stringify({ root, channel, subscribe: true, automatic: background }))
}

function autoConnect(state) {
  let timer
  async function check() {
    try {
      if (state.paused || state.stop || state.disposed) return
      const folders = v.workspace.workspaceFolders
      if (!v.workspace.isTrusted || folders?.length !== 1) return
      const folder = folders[0].uri
      if (folder.scheme !== 'file') return
      const probe = createHash('sha256').update(folder.fsPath).digest('hex').slice(0, 20)
      const response = await fetch('http://127.0.0.1:4317/project-editor', {
        method: 'POST',
        headers: { 'X-Kontur-Editor': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe }),
        redirect: 'error',
        signal: AbortSignal.timeout(1200),
      })
      const { available } = await response.json()
      const current = v.workspace.workspaceFolders?.[0]?.uri.fsPath === folder.fsPath
      if (available && current && !state.stop && !state.paused && !state.disposed) {
        connectProject(state, undefined, true)
      }
    } catch {
    } finally {
      if (!state.disposed) timer = setTimeout(check, 3000)
    }
  }
  void check()
  return () => {
    state.disposed = true
    clearTimeout(timer)
    state.stop?.()
  }
}

module.exports = (ctx) => {
  const state = {}
  const dispose = autoConnect(state)
  ctx.subscriptions.push(
    v.commands.registerCommand('kontur.connectProject', () => {
      state.paused = false
      connectProject(state)
    }),
    v.commands.registerCommand('kontur.runTest', () => {
      state.paused = false
      if (state.active) return state.active()
      const file = v.window.activeTextEditor?.document.uri.fsPath
      connectProject(state, file)
    }),
    v.commands.registerCommand('kontur.disconnectProject', () => {
      state.paused = true
      state.stop?.()
    }),
    { dispose },
  )
}
