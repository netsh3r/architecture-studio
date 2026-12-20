const v = require('vscode')
const path = require('node:path')
const { automaticTrace, testDebugger } = require('./automatic')

function protectedFile(file) {
  return v.debug.breakpoints.some((point) => point.location?.uri.fsPath === file)
}

function registerDebugTests(root, send, snapshot, prepareTests) {
  let pending
  let active

  function reset() {
    clearTimeout(pending?.timer)
    pending = undefined
  }

  async function debugFile(file, manifest) {
    const document = v.window.activeTextEditor?.document
    if (!document || document.uri.fsPath !== file) return
    if (!manifest.plan?.length) {
      return v.window.showWarningMessage('Откройте исходный файл теста из подключённого проекта.')
    }
    if (pending || active || v.debug.activeDebugSession) {
      return v.window.showWarningMessage('Дождитесь завершения активной отладки.')
    }
    const name = path.relative(root, file)
    const suite = manifest.suites.find((item) => item.file === name)
    const timer = setTimeout(() => {
      reset()
      v.window.showWarningMessage(
        'Проверьте, доступна ли команда Debug Test для этого файла в Testing.',
      )
    }, 30000)
    const request = { manifest, name, suite, timer, language: document.languageId, launching: true }
    pending = request
    try {
      await v.commands.executeCommand('testing.debugCurrentFile')
      request.launching = false
    } catch (error) {
      reset()
      v.window.showErrorMessage(error.message)
    }
  }

  async function currentTest(session, file) {
    if (active || !testDebugger(session.configuration)) return
    if (v.debug.breakpoints.length || v.window.activeTextEditor?.document.isDirty) return
    if (!file?.startsWith(root + path.sep)) return
    const name = path.relative(root, file)
    const manifest = await prepareTests(name).catch(() => null)
    const suite = manifest?.suites.find((item) => item.file === name)
    if (!suite || !manifest.plan?.length) return
    if (['python', 'debugpy'].includes(session.type) && suite.language !== 'Python') return
    if (session.type === 'go' && suite.language !== 'Go') return
    return { manifest, name, suite, language: suite.language }
  }

  async function createDebugAdapterTracker(session) {
    if (session.workspaceFolder?.uri.fsPath !== root) return
    const testSession = /test|тест|spec|pytest|junit/i.test(session.name + ' ' + session.type)
    if (pending && !pending.launching && !testSession) return
    const file = v.window.activeTextEditor?.document.uri.fsPath
    const target = pending ?? (await currentTest(session, file))
    if (!target || active || file !== path.join(root, target.name)) return
    const { manifest, name, suite, language } = target
    if (target === pending) reset()
    active = session.id
    const event = { id: active, version: manifest.version, kind: 'test' }
    const start = {
      ...event,
      start: name,
      language: suite?.language ?? language,
      framework: suite?.framework ?? 'VS Code',
    }
    send({ run: start })
    const observe = automaticTrace({
      session,
      root,
      plan: manifest.plan,
      snapshot,
      protectedFile,
      receive: (frame) => send({ run: { ...event, frames: [frame] } }),
    })
    return {
      onDidSendMessage: observe,
      onWillStopSession() {
        active = undefined
        send({ run: { ...event, status: 'finished' } })
      },
    }
  }

  const tracker = v.debug.registerDebugAdapterTrackerFactory('*', { createDebugAdapterTracker })
  return {
    debugFile,
    owns: (session) => active && active === session?.id,
    dispose() {
      reset()
      tracker.dispose()
    },
  }
}

module.exports = { registerDebugTests }
