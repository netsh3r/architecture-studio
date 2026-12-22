import { privateDecrypt } from 'node:crypto'
import { workerData, parentPort } from 'node:worker_threads'
import { findProduct, saveEvent } from './db.mjs'
import { publish } from './events.mjs'
import { stopBefore } from '../src/server/pause.mjs'
export function decryptOrder(box, key) {
  return JSON.parse(privateDecrypt({ key, oaepHash: 'sha256' }, Buffer.from(box, 'base64')).toString())
}
export function toDTO({ sku, qty }) {
  return { sku: String(sku).trim().toUpperCase(), qty: Number(qty) }
}
export function enrich(dto, product) {
  return { ...dto, ...product, total: product ? product.price * dto.qty : null }
}
export function checkOrder(order) {
  if (!order.price) return 'Нет такого товара'
  if (!Number.isSafeInteger(order.qty) || order.qty < 1) return 'Нужно целое количество от 1'
  return order.qty > order.stock ? 'В наличии только ' + order.stock + ' шт.' : ''
}
async function respond(steps, event, issue) {
  const pending =
    event &&
    publish(event).catch(() => ({
      broker: { confirmed: false },
      error: 'Доставка не подтверждена. Проверьте RabbitMQ в Docker.',
    }))
  const answer = issue
    ? { status: 422, reason: issue }
    : { status: 201, orderId: event.id, total: event.total }
  parentPort.postMessage({ steps, event, answer })
  if (pending) parentPort.postMessage(await pending)
}
export async function placeOrder({ client, box, key }) {
  stopBefore(1, { client, bytes: Buffer.byteLength(box, 'base64') })
  const fields = decryptOrder(box, key)
  stopBefore(2, { fields })
  const dto = toDTO(fields)
  const product = findProduct(dto)
  stopBefore(4, { dto, product })
  const order = enrich(dto, product)
  stopBefore(5, { order })
  const issue = checkOrder(order)
  const steps = [
    {
      node: 'orders',
      fn: 'decryptOrder',
      from: client,
      title: 'Расшифровка на сервере',
      before: { base64: box },
      after: fields,
    },
    { node: 'orders', fn: 'toDTO', title: 'Сборка OrderDTO', before: fields, after: dto },
    {
      node: 'db',
      fn: 'findProduct',
      from: 'orders',
      title: 'Запрос цены и остатка',
      before: { sku: dto.sku },
      after: product,
    },
    { node: 'orders', fn: 'enrich', from: 'db', title: 'Расчёт суммы', before: dto, after: order },
    {
      node: 'orders',
      fn: 'checkOrder',
      title: 'Проверка остатка',
      before: order,
      after: { valid: !issue, issue },
      issue,
    },
  ]
  if (issue) {
    stopBefore(6, { order, issue })
    return respond(steps, null, issue)
  }
  const event = saveEvent(order)
  steps.push({
    node: 'db',
    fn: 'saveEvent',
    from: 'orders',
    title: 'Запись события в SQLite',
    before: order,
    after: event,
  })
  stopBefore(8, { event })
  return respond(steps, event)
}
if (parentPort) await placeOrder(workerData)
