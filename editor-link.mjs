import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { codeIndex } from './index-code.mjs'
const peers = new Set()
let current = null,
  shown = null
const root = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '')
const push = (res, item) => res.write(JSON.stringify(item) + '\n')
export function subscribe(body, res) {
  if (body.root !== root) throw Error('Другая рабочая папка')
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
  res.flushHeaders()
  peers.add(res)
  res.on('close', () => {
    peers.delete(res)
    if (!peers.size) shown = null
  })
  if (current?.file && Date.now() - current.time < 180000) push(res, current)
}
export function editorState() {
  return { online: peers.size > 0, token: shown?.token, status: shown?.status }
}
export function confirmLine(body) {
  if (body.token === current?.token)
    shown = { token: body.token, status: body.status === 'shown' ? 'shown' : 'changed' }
}
export function follow({ trace, sequence, id, line, text }) {
  if (typeof trace !== 'string' || trace.length > 80 || !Number.isSafeInteger(sequence))
    throw Error('Неизвестный шаг')
  if ((!id && trace !== current?.trace) || (trace === current?.trace && sequence <= current.sequence))
    return editorState()
  const message = { trace, sequence, token: randomUUID(), time: Date.now() }
  if (id) {
    const fn = codeIndex().functions.find((f) => f.id === id)
    if (
      !fn ||
      !Number.isInteger(line) ||
      typeof text !== 'string' ||
      fn.source.split('\n')[line - fn.line]?.trim() !== text
    )
      throw Error('Исходник изменился')
    Object.assign(message, { file: 'scenario/' + fn.unit + '.mjs', line, text })
  }
  current = message
  shown = null
  for (const peer of peers) push(peer, message)
  return { online: peers.size > 0, token: message.token }
}
