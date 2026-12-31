import { readFileSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { digest } from './repository.mjs'

const summaries = new Map()

export function parseSnapshot(text) {
  const map = JSON.parse(text)
  const lists = [map.units, map.components, map.files, map.links, map.analyses]
  const complete = lists.every(Array.isArray)
  if (map.schemaVersion !== 5 || !map.context || !map.overview || !complete)
    throw Error('Не удалось прочитать сохранённую архитектуру.')
  return map
}

export function analysisInfo(map) {
  const agent = map.architect
  const at = map.builtAt || agent?.at
  // На третьем этапе Codex принимает итоговое решение о составе схемы.
  const final = agent?.runs?.find((run) => run.phase === 3)
  return {
    at: Number.isFinite(Date.parse(at)) ? at : null,
    builder: agent || map.builder === 'architect' ? 'architect' : 'local',
    depth: map.depth,
    settings: agent?.settings,
    runtime: final && { engine: final.engine, effort: final.effort },
    files: map.files.length,
  }
}

export function readPreview(directory, revision) {
  try {
    const text = readFileSync(join(directory, 'architecture-preview.json'), 'utf8')
    const { baseRevision, ...map } = parseSnapshot(text)
    if (baseRevision === revision) return map
  } catch {
    return null
  }
}

async function snapshotSummary(path) {
  const { ino, mtimeMs, size } = await stat(path)
  const stamp = [ino, mtimeMs, size].join(':')
  const cached = summaries.get(path)
  if (cached?.stamp === stamp) return cached
  const text = await readFile(path, 'utf8')
  const analysis = analysisInfo(parseSnapshot(text))
  const summary = { stamp, savedAt: mtimeMs, revision: digest(text), analysis }
  summaries.set(path, summary)
  return summary
}

export async function listProjects(store) {
  const entries = await readdir(store, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const projects = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[a-f0-9]{20}$/.test(entry.name)) continue
    const directory = join(store, entry.name)
    try {
      const root = JSON.parse(await readFile(join(directory, 'root.json'), 'utf8'))
      if (digest(root) !== entry.name) continue
      const indexPath = join(directory, 'architecture-index.json')
      const { savedAt, analysis } = await snapshotSummary(indexPath)
      projects.push({ id: entry.name, root, name: basename(root), savedAt, analysis })
    } catch {
      // Незавершённый импорт не должен скрывать остальные проекты.
    }
  }
  const time = (item) => Date.parse(item.analysis.at) || item.savedAt
  return projects.sort((a, b) => time(b) - time(a))
}

export async function projectDetails(store, root) {
  const id = digest(root)
  const directory = join(store, id)
  const project = { id, root, name: basename(root), directory }
  const path = join(directory, 'architecture-index.json')
  try {
    const summary = await snapshotSummary(path)
    const model = await stat(join(directory, 'architecture.json')).catch(() => null)
    if (!model?.isFile()) return { ...project, damaged: true }
    project.analysis = summary.analysis
    project.savedAt = summary.savedAt
    const pending = readPreview(directory, summary.revision)
    if (pending) project.pending = analysisInfo(pending)
  } catch (error) {
    if (error.code === 'ENOENT') return project
    project.damaged = true
  }
  return project
}
