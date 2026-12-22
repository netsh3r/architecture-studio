import { randomUUID } from 'node:crypto'
import { lstatSync, statSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { createInterface } from 'node:readline'
import locals from '../../bridge/extension/locals.js'
import { record, testManifest } from './recordings.mjs'

const directory = join(homedir(), '.local', 'share', 'kontur', 'run')

export function watchTerminal(project, refresh, folder = directory) {
  if (project.terminal) {
    project.terminal.timer.refresh()
    return project.terminal.server.listening
  }
  const owner = lstatSync(folder, { throwIfNoEntry: false })
  if (!owner?.isDirectory() || owner.uid !== process.getuid() || owner.mode & 0o077) return false
  const { dev, ino } = statSync(project.root)
  const path = join(folder, dev + '-' + ino + '.sock')
  const old = lstatSync(path, { throwIfNoEntry: false })
  if (old && (!old.isSocket() || old.uid !== owner.uid)) return false
  if (old) unlinkSync(path)
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy())
    receiveTest(socket, project, refresh).catch(() => socket.destroy())
  })
  function close() {
    clearTimeout(timer)
    delete project.terminal
    server.close()
  }
  const timer = setTimeout(close, 90000).unref()
  server.once('error', close)
  server.listen(path).unref()
  project.terminal = { timer, server, close }
  return server.listening
}

function beginRun(index, frame) {
  const suite = index.suites.find((item) => item.file === frame.file)
  if (!suite) return
  return {
    id: randomUUID(),
    version: index.version,
    kind: 'test',
    origin: 'terminal',
    start: suite.file,
    language: suite.language,
    framework: suite.framework,
  }
}

async function receiveTest(socket, project, refresh) {
  socket.setTimeout(3000, () => socket.destroy())
  const lines = createInterface({ input: socket })
  let index
  let run
  let status = 'stopped'
  let managed = false
  try {
    for await (const line of lines) {
      if (line.length > 96000) break
      const message = JSON.parse(line)
      if (!index) {
        if (message.cwd !== project.root && !message.cwd?.startsWith(project.root + sep)) break
        index = await refresh(project, true)
        if (message.editorRun) {
          const item = project.runs?.find((entry) => entry.id === message.editorRun)
          const direct = index.suites.find((suite) => suite.file.slice(-140) === item?.name)
          const engines = ['vitest', 'dotnet', 'flutter', 'cargo']
          if (item?.status !== 'running' || !engines.includes(direct?.engine)) break
          managed = true
          run = { id: item.id, version: index.version }
        }
        const { files } = testManifest(index)
        const tests = index.suites.map((suite) => suite.file)
        const manifests = [...index.entries.keys()].filter((file) => /\.(csproj|slnx?)$/.test(file))
        const packages = [...index.entries.keys()].filter((file) => file.endsWith('/package.json'))
        const config = {
          root: project.root,
          files,
          tests,
          manifests,
          packages,
          sensitive: locals.sensitive.source,
        }
        socket.write(JSON.stringify(config) + '\n')
        socket.setTimeout(0)
        continue
      }
      if (index !== project.index) break
      if (message.done) {
        if (Number.isInteger(message.code)) {
          status = message.code === 0 ? 'passed' : 'failed'
        }
        if (message.code == null) status = 'complete'
        break
      }
      if (!run) {
        const start = beginRun(index, message)
        if (!start) continue
        if (start.framework === 'Vitest') status = 'complete'
        record(project, start)
        run = { id: start.id, version: start.version }
      }
      record(project, { ...run, frames: [message] })
    }
  } finally {
    if (run && !managed) record(project, { ...run, status })
    socket.destroy()
  }
}
