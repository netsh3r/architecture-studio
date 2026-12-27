import { statSync, unwatchFile, watch, watchFile } from 'node:fs'
import { basename, dirname } from 'node:path'

const channels = new Map()

export function architectureChanged(file) {
  const channel = channels.get(file)
  if (!channel || channel.timer) return
  channel.timer = setTimeout(() => {
    channel.timer = null
    for (const client of channel.clients) {
      if (!client.destroyed) client.write('data: changed\n\n')
    }
  }, 25)
}

function modelStamp(file) {
  try {
    const stat = statSync(file, { bigint: true })
    return [stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join('/')
  } catch {
    return null
  }
}

function observeModel(file) {
  let stamp = modelStamp(file)
  // Запись соседнего журнала и отложенные события папки не означают изменения схемы.
  function notify() {
    const current = modelStamp(file)
    if (stamp === current) return
    stamp = current
    architectureChanged(file)
  }
  let observer
  let closed = false

  // macOS может сообщить об отказе уже после успешного открытия папки.
  function fallback() {
    observer?.close()
    if (closed) return
    watchFile(file, { interval: 500, persistent: false }, notify)
  }

  // При атомарной записи прежний файл заменяется. Следим за его именем в папке.
  try {
    observer = watch(dirname(file), { persistent: false }, (_, name) => {
      if (!name || name === basename(file)) notify()
    })
    observer.once('error', fallback)
  } catch {
    fallback()
  }
  return () => {
    closed = true
    observer?.close()
    unwatchFile(file, notify)
  }
}

export function streamArchitecture(file, res) {
  if (res.destroyed) return
  let channel = channels.get(file)
  if (!channel) {
    channel = { clients: new Set(), stop: observeModel(file) }
    channels.set(file, channel)
  }
  channel.clients.add(res)
  res.once('close', () => {
    channel.clients.delete(res)
    if (channel.clients.size) return
    clearTimeout(channel.timer)
    channel.stop()
    channels.delete(file)
  })
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
  })
  // Сверяемся и после переподключения, когда часть событий могла быть пропущена.
  res.write('retry: 1000\ndata: sync\n\n')
}
