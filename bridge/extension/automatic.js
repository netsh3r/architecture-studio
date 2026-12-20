const path = require('node:path')

function testDebugger(config) {
  if (config.request !== 'launch' || config.stopOnEntry || config.noDebug) return false
  if ([config.purpose].flat().includes('debug-test')) return true
  if (config.type === 'go') return config.mode === 'test'
  if (!['python', 'debugpy'].includes(config.type)) return false
  if (['unittest', 'pytest'].includes(config.module)) return true
  const program = String(config.program || '').replaceAll('\\', '/')
  return /\/(vscode_pytest\/run_pytest_script|unittestadapter\/execution)\.py$/.test(program)
}

async function install(session, root, entry, protectedFile) {
  const file = path.resolve(root, entry.file)
  if (!file.startsWith(root + path.sep) || protectedFile(file)) return
  const result = await session.customRequest('setBreakpoints', {
    source: { path: file, name: path.basename(file) },
    lines: entry.lines,
    breakpoints: entry.lines.map((line) => ({ line })),
  })
  const points = result.breakpoints.map((point, index) => ({
    line: entry.lines[index],
    ...point,
  }))
  return { file, points }
}

function ownsStop(stop, location, points) {
  if (stop.reason !== 'breakpoint' || !points) return false
  const ids = stop.hitBreakpointIds ?? []
  if (!ids.length) {
    return points.some((point) => point.line === location.line && point.verified !== false)
  }
  return ids.every((id) => points.some((point) => point.id === id))
}

function automaticTrace({ session, root, plan, snapshot, protectedFile, receive }) {
  let pending = Promise.resolve([])
  let captured = 0
  let sequence = 0

  function initialize() {
    const jobs = plan.map((entry) => {
      return install(session, root, entry, protectedFile).catch(() => null)
    })
    pending = Promise.all(jobs)
  }

  async function stopped(stop, ticket) {
    if (stop.reason !== 'breakpoint' || stop.threadId == null) return
    const threadId = stop.threadId
    const { stackFrames } = await session.customRequest('stackTrace', { threadId, levels: 1 })
    const file = stackFrames[0]?.source?.path
    if (!file || protectedFile(file)) return
    const targets = await pending
    const target = targets.find((entry) => entry?.file === file)
    if (!ownsStop(stop, stackFrames[0], target?.points)) return
    if (captured < 1200) {
      const item = { session, threadId, frameId: stackFrames[0].id }
      const data = await snapshot(item, root).catch(() => null)
      if (sequence !== ticket) return
      if (data) receive({ ...data.frame, file: data.file, line: data.line })
      else receive({ truncated: true })
      captured++
      if (captured === 1200) receive({ truncated: true })
    }
    if (sequence !== ticket || protectedFile(file)) return
    await session.customRequest('continue', { threadId, singleThread: !stop.allThreadsStopped })
  }

  return function observe({ event, body }) {
    if (event === 'initialized') initialize()
    if (event === 'continued' || event === 'terminated') sequence++
    if (event !== 'stopped') return
    const ticket = ++sequence
    return stopped(body, ticket).catch(() => receive({ truncated: true }))
  }
}

module.exports = { automaticTrace, ownsStop, testDebugger }
