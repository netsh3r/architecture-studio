import assert from 'node:assert/strict'
import test from 'node:test'

test('Обработчик события включает в уведомление сумму после скидки', async () => {
  const notifications = await import('../scenario/notify.mjs')
  const handlers = { OrderCreated: notifications.receive }
  const event = { type: 'OrderCreated', id: 42, total: 1200 }
  event.total -= 150

  const handle = handlers[event.type]
  const { notification } = handle(event)

  assert.equal(notification.orderId, event.id)
  assert.equal(notification.text, 'Заказ №42 принят на сумму 1050 ₽')
})
