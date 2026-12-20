import { workerData, parentPort } from 'node:worker_threads'
export function stopBefore(point, locals) {
  const control = workerData?.control
  if (!control || (Atomics.load(control, 0) === 2 && !Atomics.load(control, point))) return
  Atomics.store(control, 0, 0)
  parentPort.postMessage({ point, locals })
  if (Atomics.wait(control, 0, 0, 180000) === 'timed-out') throw Error('Отладка остановлена')
}
