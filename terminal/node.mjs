import { once } from 'node:events'
import { url } from 'node:inspector'
import { createConnection } from 'node:net'
import { basename } from 'node:path'
import { createInterface } from 'node:readline'
import { isMainThread, Worker } from 'node:worker_threads'

function isTestProcess() {
  if (!isMainThread || !process.env.KONTUR_TEST_SOCKET || url()) return false
  if (process.execArgv.some((flag) => flag.includes('/prepare.mjs'))) return false
  if (process.execArgv.includes('--test')) return false
  const entry = basename(process.argv[1] ?? '')
  const vitestWorker = /\/vitest\/dist\/workers\/(vmForks|forks)\.js$/
  if (vitestWorker.test(process.argv[1])) return true
  const test = /\.(?:test|spec)\.[cm]?[jt]s$/.test(entry)
  if (test || process.env.NODE_TEST_CONTEXT || process.env.JEST_WORKER_ID) return true
  return /^(jest|_?mocha|processChild)(\.js)?$/.test(entry)
}

async function attach() {
  const socket = createConnection(process.env.KONTUR_TEST_SOCKET)
  let recorder
  function stop() {
    socket.destroy()
    recorder?.terminate()
  }
  socket.on('error', stop)
  socket.on('close', stop)
  socket.setTimeout(1500, stop)
  try {
    const input = createInterface({ input: socket })
    const editorRun = process.env.KONTUR_VSCODE_RUN
    socket.write(JSON.stringify({ cwd: process.cwd(), editorRun }) + '\n')
    const response = once(input, 'line')
    const disconnected = once(socket, 'close')
    const [line] = await Promise.race([response, disconnected])
    input.close()
    if (!line) return stop()
    const { root, files, tests } = JSON.parse(line)
    const sources = files.filter((name) => /\.[cm]?[jt]sx?$/.test(name))
    if (process.env.NODE_TEST_CONTEXT) delete process.env.KONTUR_TEST_SOCKET
    recorder = new Worker(new URL('./recorder.js', import.meta.url), {
      workerData: { root, files: sources, tests },
      execArgv: [],
    })
    recorder.on('error', stop)
    const [status] = await Promise.race([once(recorder, 'message'), once(recorder, 'exit')])
    if (status !== 'ready') return stop()
    socket.setTimeout(0)
    recorder.on('message', (frame) => socket.write(JSON.stringify(frame) + '\n'))
    process.once('exit', (code) => socket.write(JSON.stringify({ done: true, code }) + '\n'))
    recorder.unref()
    socket.unref()
  } catch {
    stop()
  }
}

if (isTestProcess()) await attach()
