import { Worker } from 'node:worker_threads'
import { randomUUID } from 'node:crypto'
import { studioPath } from './paths.mjs'
const sessions = new Map()
export function debug(body, key) {
  let state = sessions.get(body.id)
  if (body.action === 'start') {
    if (sessions.size >= 8) throw Error('Закройте предыдущие сеансы отладки')
    const control = new Int32Array(new SharedArrayBuffer(11 * Int32Array.BYTES_PER_ELEMENT))
    const id = randomUUID()
    const worker = new Worker(studioPath('scenario/orders.mjs'), {
      workerData: { box: body.box, key, client: 'web', control },
      env: { ...process.env, KONTUR_DATABASE: ':memory:' },
    })
    state = { id, worker, control }
    sessions.set(id, state)
    const finish = (data) => {
      const done = state.pending
      state.pending = null
      done?.({ id, ...data })
    }
    worker.on('message', (data) => {
      if (data.point) finish({ ...data, answer: state.answer })
      else if (data.answer) state.answer = data.answer
      else state.delivery = data
    })
    worker.on('error', (e) => {
      state.problem = e.message
    })
    const timer = setTimeout(() => worker.terminate(), 10 * 60 * 1000)
    worker.on('exit', () => {
      sessions.delete(id)
      clearTimeout(timer)
      finish({ ended: true, answer: state.answer, delivery: state.delivery, problem: state.problem })
    })
  }
  if (state && body.action === 'stop') {
    state.worker.terminate()
    return { ended: true }
  }
  if (!state || state.pending || !['start', 'next', 'continue'].includes(body.action))
    throw Error('Сеанс завершён. Начните заново.')
  for (let n = 1; n < state.control.length; n++)
    Atomics.store(state.control, n, Array.isArray(body.points) && body.points.includes(n) ? 1 : 0)
  const result = new Promise((ok) => {
    state.pending = ok
  })
  if (body.action !== 'start') Atomics.store(state.control, 0, body.action === 'next' ? 1 : 2)
  if (body.action !== 'start') Atomics.notify(state.control, 0)
  return result
}
