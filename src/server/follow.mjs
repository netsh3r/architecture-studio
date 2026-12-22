import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const storage = join(homedir(), 'Library/Application Support/Code/User/workspaceStorage')

async function historyFolder(root) {
  for (const dir of await readdir(storage, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue
    const workspace = join(storage, dir.name)
    const history = join(workspace, 'local-dmitr.follow-codex/history-v1')
    if (!(await stat(history).catch(() => null))?.isDirectory()) continue
    try {
      const { folder } = JSON.parse(await readFile(join(workspace, 'workspace.json'), 'utf8'))
      if (folder && fileURLToPath(folder) === root) return history
    } catch {
      continue
    }
  }
}

export function matchingNotes(source, entries) {
  const notes = {}
  const lines = source.split(/\r?\n/).map((text, index) => ({ text: text.trim(), line: index + 1 }))
  const index = Map.groupBy(lines, (item) => item.text)
  for (const entry of entries) {
    const { title, what, why, goal } = entry
    if (!what) continue
    for (const row of entry.hunks.flat()) {
      if (!row.startsWith('+')) continue
      const hits = index.get(row.slice(1).trim())
      if (hits?.length !== 1 || hits[0].text.length < 6) continue
      const line = hits[0].line
      notes[line] ??= { title, what, why, goal }
    }
  }
  return notes
}

export async function followNotes(project, file) {
  const source = project.index.entries.get(file)?.text
  if (!source) return {}
  try {
    const dir = await historyFolder(project.root)
    if (!dir) return {}
    const files = await readdir(dir)
    const names = files.filter((name) => /^\d{15}-[a-f0-9]{64}\.json$/.test(name))
    names.sort().reverse()
    const entries = []
    for (let i = 0; i < Math.min(500, names.length); i += 24) {
      const items = await Promise.all(
        names.slice(i, i + 24).map(async (name) => {
          const text = await readFile(join(dir, name), 'utf8').catch(() => null)
          return text && JSON.parse(text)
        }),
      )
      entries.push(...items.filter((entry) => entry?.file === file))
      if (entries.length >= 12) break
    }
    return matchingNotes(source, entries)
  } catch {
    return {}
  }
}
