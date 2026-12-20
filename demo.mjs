import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { debug } from './debug.mjs'
import { z } from 'zod'
const cases = z
  .array(
    z.strictObject({
      title: z.string().trim().min(1),
      sku: z.string(),
      qty: z.string(),
      expect: z.strictObject({
        status: z.number().int(),
        total: z.number().optional(),
        reason: z.string().optional(),
        saved: z.boolean().optional(),
        published: z.boolean().optional(),
        received: z.boolean().optional(),
      }),
    }),
  )
  .min(1)
import { mkdirSync, readFileSync } from 'node:fs'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jobs = new Map()
export async function demoRequest(url, body, res, send) {
  if (url === '/demo/tests') {
    const result = cases.safeParse(
      JSON.parse(readFileSync(new URL('./order-cases.json', import.meta.url), 'utf8')),
    )
    if (!result.success)
      throw Error('Проверьте order-cases.json · ' + result.error.issues[0].path.join('.'))
    return send(result.data)
  }
  if (url === '/demo/debug' && body) {
    if (body.action === 'start' && (typeof body.box !== 'string' || body.box.length !== 344))
      throw Error('Неверные данные заказа')
    return send(await debug(body, privateKey))
  }
  if (url === '/demo/key') return send(publicKey.export({ format: 'jwk' }))
  if (url.startsWith('/demo/web.mjs?'))
    return res
      .writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' })
      .end(readFileSync(new URL('./scenario/web.mjs', import.meta.url)))
  if (url.startsWith('/demo/result/')) {
    return send((await jobs.get(url.slice(13))) || { error: 'Квитанция недоступна' })
  }
  if (url !== '/demo/order' || !body) return send({ error: 'Нет такого маршрута' }, 404)
  if (
    !['web', 'mobile'].includes(body.client) ||
    typeof body.box !== 'string' ||
    body.box.length !== 344
  )
    return send({ error: 'Проверьте поля заказа' }, 400)
  mkdirSync(new URL('./.studio-data/', import.meta.url), { recursive: true, mode: 0o700 })
  const job = randomUUID()
  const worker = new Worker(new URL('./scenario/orders.mjs', import.meta.url), {
    ...(body.test === true ? { env: { ...process.env, KONTUR_DATABASE: ':memory:' } } : {}),
    workerData: { box: body.box, client: body.client, key: privateKey },
  })
  const { promise, resolve } = Promise.withResolvers()
  const timeout = setTimeout(() => worker.terminate(), 12000)
  worker.on('message', (data) => {
    if (!data.answer) return resolve(data)
    if (data.event) jobs.set(job, promise)
    send({ ...data, job: data.event ? job : null }, data.answer.status)
  })
  worker.on('error', (error) => console.error('Сценарий:', error.message))
  worker.once('exit', () => {
    clearTimeout(timeout)
    if (!res.headersSent)
      send({ error: 'Не удалось обработать заказ. Проверьте код сценария и повторите запуск.' }, 400)
    resolve({ error: 'Нет подтверждения от RabbitMQ' })
    setTimeout(() => jobs.delete(job), 60000).unref()
  })
}
