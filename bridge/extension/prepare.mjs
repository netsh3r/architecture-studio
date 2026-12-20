import { once } from 'node:events'
import { Worker } from 'node:worker_threads'

process.send('files')
const [files] = await once(process, 'message')
process.execArgv.splice(0, 2)
const recorder = new Worker(new URL('./recorder.js', import.meta.url), {
  workerData: files,
  execArgv: [],
})
const ready = once(recorder, 'message')
const stopped = once(recorder, 'exit').then(() => {
  throw Error('Наблюдатель завершился до запуска теста')
})
await Promise.race([ready, stopped])
recorder.on('message', (frame) => process.send?.(frame))
recorder.unref()
