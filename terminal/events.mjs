import { readdirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { createInterface } from 'node:readline'

function caller(frame, { mirror, folder, files, dartPackage }) {
  if (frame.caller?.file) {
    return { file: relative(mirror, frame.caller.file), line: frame.caller.line }
  }
  const match = frame.parent?.match(/(?:\(|^)(?:file:\/\/)?([^()]+\.(?:rs|dart)):(\d+):\d+\)?$/)
  if (!match) return
  let file = decodeURI(match[1])
  const directory = relative(mirror, folder)
  if (file.startsWith('package:')) {
    if (!file.startsWith('package:' + dartPackage + '/')) return
    file = join(directory, 'lib', file.slice(file.indexOf('/') + 1))
  } else if (isAbsolute(file)) {
    file = relative(mirror, file)
  } else {
    file = join(directory, file)
  }
  if (files.includes(file)) return { file, line: Number(match[2]) }
}

function rustFrame(row) {
  const [file, line, name, thread, parent, fields] = row.split('\t')
  const values = Object.create(null)
  for (const pair of fields.split(',')) {
    const [key, value] = pair.split('=')
    if (key && value) values[key] = value
  }
  return { file, line: Number(line), name, thread, parent, values }
}

export function collect(directory, socket, context) {
  const positions = new Map()
  let count = 0
  function send(row) {
    if (socket.destroyed || count > 1200) return
    try {
      const step = context.engine === 'cargo' ? rustFrame(row) : JSON.parse(row)
      step.caller = caller(step, context)
      delete step.parent
      socket.write(JSON.stringify(step) + '\n')
      count++
    } catch {}
  }

  function flush() {
    if (context.engine === 'flutter' || count > 1200 || socket.destroyed) return
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !/^events(?:\.\d+)?$/.test(entry.name)) continue
      const file = join(directory, entry.name)
      const offset = positions.get(file) ?? 0
      const size = statSync(file, { throwIfNoEntry: false })?.size
      if (!size || size <= offset || size > 8388608) continue
      const data = readFileSync(file, 'utf8').slice(offset)
      const end = data.lastIndexOf('\n')
      if (end < 0) continue
      positions.set(file, offset + end + 1)
      for (const row of data.slice(0, end).split('\n')) send(row)
    }
  }

  function flutter(input) {
    createInterface({ input }).on('line', (row) => {
      const event = row.match(/KONTUR_TRACE_([A-Za-z0-9+/=]+)/)
      if (event) send(Buffer.from(event[1], 'base64').toString())
      else process.stdout.write(row + '\n')
    })
  }
  return { flush, flutter, count: () => count }
}
