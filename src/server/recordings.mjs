import locals from '../../bridge/extension/locals.js'
import { discoverTests } from './suites.mjs'

export function testManifest(index) {
  const suites = (index.suites ??= discoverTests(index))
  const files = index.files.filter((item) => item.unit).map((item) => item.file)
  const direct = suites.filter((suite) => suite.engine !== 'debug')
  const tests = direct.map((suite) => suite.file)
  return { files, tests, suites, version: index.version }
}

function point(index, location) {
  if (!Number.isSafeInteger(location?.line) || location.line < 1) return
  const entry = index.files.find((item) => item.file === location.file)
  if (entry?.unit) return { file: entry.file, line: location.line, unit: entry.unit }
}

function safeValues(values) {
  const result = Object.create(null)
  for (const [name, value] of Object.entries(values ?? {}).slice(0, 32)) {
    if (name.length > 120 || !locals.canDisplay({ name })) continue
    if (typeof value === 'string') result[name] = value.slice(0, 160)
    else if (value === null || ['number', 'boolean'].includes(typeof value)) result[name] = value
  }
  return result
}

function appendFrame(index, run, frame) {
  if (frame.truncated || run.frames.length >= 1200) {
    run.truncated = true
    return
  }
  const at = point(index, frame)
  if (!at) return
  const caller = point(index, frame.caller)
  const name = String(frame.name || at.file).slice(0, 120)
  const scope = JSON.stringify([
    frame.thread,
    frame.depth,
    at.file,
    frame.start,
    name,
    caller?.file,
    caller?.line,
  ])
  const previous = run.positions.get(scope)
  const values = safeValues(frame.values)
  run.positions.set(scope, run.frames.length)
  run.frames.push({ ...at, name, caller, values, previous })
}

export function record(project, event) {
  const { id, version } = event
  if (!id || version !== project.index.version) return
  project.runs ??= []
  let run = project.runs.find((item) => item.id === id)
  if (!run && event.start) {
    run = {
      id,
      kind: event.kind,
      origin: event.origin,
      language: event.language,
      framework: event.framework,
      name: String(event.start).slice(-140),
      status: 'running',
      frames: [],
      positions: new Map(),
    }
    project.runs.unshift(run)
    project.runs.splice(5)
  }
  if (run?.status !== 'running') return
  for (const frame of event.frames ?? []) {
    const index = run.frames.length
    appendFrame(project.index, run, frame)
    const step = run.frames[index]
    if (!step?.caller) continue
    project.observed ??= new Map()
    const key = JSON.stringify([step.caller, step.file, step.name])
    const known = project.observed.has(key)
    if (project.observed.get(key)?.run === id) continue
    if (known || project.observed.size < 500) {
      project.observed.set(key, {
        from: step.caller,
        to: point(project.index, step),
        kind: run.kind,
        run: id,
        index,
      })
    }
  }
  if (['passed', 'failed', 'stopped', 'finished', 'complete'].includes(event.status)) {
    run.status = event.status
  }
  return run.frames.at(-1)
}

export function overview(project) {
  const runs = project.runs?.map(({ positions, frames, ...info }) => ({
    ...info,
    count: frames.length,
  }))
  return { runs, observed: Array.from(project.observed?.values() ?? []) }
}

export function readFrames(project, { id, offset }) {
  const run = project.runs?.find((item) => item.id === id)
  if (!run) throw Error('Запись больше недоступна')
  return { frames: run.frames.slice(offset, offset + 160) }
}
