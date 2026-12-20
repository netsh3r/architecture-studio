const { Session } = require('node:inspector/promises')
const { SourceMap } = require('node:module')
const { parentPort, workerData } = require('node:worker_threads')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')
const { canDisplay } = require('./locals')

const inspector = new Session()
const sources = workerData.files ?? workerData
const root = workerData.root ?? process.cwd()
const files = new Map(sources.map((file) => [pathToFileURL(resolve(root, file)).href, file]))
const tests = new Set(workerData.tests)
let waitingForTest = tests.size > 0
const watched = new Set()
const maps = new Map()
const scripts = new Map()
const limit = 1200
let captured = 0
let points = 0

async function watchScript(scriptId, initialLine) {
  if (!scripts.has(scriptId) || watched.has(scriptId)) return
  watched.add(scriptId)
  const { locations } = await inspector.post('Debugger.getPossibleBreakpoints', {
    start: { scriptId, lineNumber: 0, columnNumber: 0 },
  })
  const lines = new Set([initialLine])
  for (const location of locations) {
    if (lines.has(location.lineNumber)) continue
    if (points >= 16000) {
      parentPort.postMessage({ truncated: true })
      return
    }
    lines.add(location.lineNumber)
    points++
    await inspector.post('Debugger.setBreakpoint', { location })
  }
}

async function fields(objectId) {
  const { result } = await inspector.post('Runtime.getProperties', {
    objectId,
    ownProperties: true,
    generatePreview: false,
  })
  return result
    .filter(({ name, value }) => {
      return value && name.length <= 80 && canDisplay({ name, type: value.type })
    })
    .slice(0, 32)
}

function scalar({ type, value }) {
  if (type === 'string') return value.slice(0, 160)
  if (type === 'boolean' || type === 'number' || value === null) return value
}

async function locals(frame) {
  const values = Object.create(null)
  let expanded = 0
  for (const scope of frame.scopeChain) {
    if (!['local', 'block', 'catch'].includes(scope.type)) continue
    for (const { name, value } of await fields(scope.object.objectId)) {
      if (Object.keys(values).length >= 32) return values
      const primitive = scalar(value)
      if (primitive !== undefined && !Object.hasOwn(values, name)) {
        values[name] = primitive
      } else if (value.className === 'Object' && !value.subtype && expanded < 4) {
        expanded++
        for (const field of await fields(value.objectId)) {
          const item = scalar(field.value)
          if (item !== undefined) values[name + '.' + field.name] = item
        }
      }
    }
  }
  return values
}

function position(frame) {
  const file = scripts.get(frame?.location.scriptId)
  if (!file) return
  const { scriptId, lineNumber, columnNumber } = frame.location
  const map = maps.get(scriptId)
  const original = map?.findEntry(lineNumber, columnNumber)
  const row = original?.originalLine ?? lineNumber
  return { file, line: row + 1 }
}

async function paused({ params }) {
  try {
    if (waitingForTest) {
      const current = params.data?.scriptId ?? params.callFrames[0]?.location.scriptId
      if (!tests.has(scripts.get(current))) return
      waitingForTest = false
      for (const scriptId of scripts.keys()) {
        await watchScript(scriptId).catch(() => parentPort.postMessage({ truncated: true }))
      }
    }
    if (params.reason === 'instrumentation') {
      await watchScript(params.data.scriptId)
      return
    }
    const [frame, caller] = params.callFrames
    const point = position(frame)
    if (!point || !params.hitBreakpoints?.length) return
    await watchScript(frame.location.scriptId, frame.location.lineNumber)
    parentPort.postMessage({
      ...point,
      caller: position(caller),
      name: frame.functionName || point.file,
      start: frame.functionLocation?.lineNumber,
      depth: params.callFrames.length,
      values: await locals(frame).catch(() => ({})),
    })
    captured++
    if (captured >= limit) {
      parentPort.postMessage({ truncated: true })
      await inspector.post('Debugger.disable')
    }
  } catch {
    parentPort.postMessage({ truncated: true })
  } finally {
    await inspector.post('Debugger.resume').catch(() => {})
  }
}

function rememberScript({ params }) {
  const file = files.get(params.url)
  if (!file) return
  scripts.set(params.scriptId, file)
  if (!params.sourceMapURL?.startsWith('data:application/json')) return
  if (params.sourceMapURL.length > 2000000) return
  try {
    const encoded = params.sourceMapURL.split('base64,')[1]
    const payload = JSON.parse(Buffer.from(encoded, 'base64').toString())
    if (payload.sources?.length === 1) {
      maps.set(params.scriptId, new SourceMap(payload))
    }
  } catch {
    parentPort.postMessage({ truncated: true })
  }
}

async function start() {
  parentPort.ref()
  inspector.connectToMainThread()
  inspector.on('Debugger.scriptParsed', rememberScript)
  inspector.on('Debugger.paused', paused)
  await inspector.post('Debugger.enable')
  for (const url of files.keys()) {
    await inspector.post('Debugger.setBreakpointByUrl', { url, lineNumber: 0 })
  }
  await inspector.post('Debugger.setInstrumentationBreakpoint', {
    instrumentation: 'beforeScriptExecution',
  })
  parentPort.postMessage('ready')
}

start()
