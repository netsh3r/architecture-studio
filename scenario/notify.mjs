import { stopBefore } from '../src/server/pause.mjs'
export function receive(received) {
  stopBefore(10, { received })
  const text = 'Заказ №' + received.id + ' принят на сумму ' + received.total + ' ₽'
  return {
    received,
    notification: {
      orderId: received.id,
      sourceEvent: received.type,
      text,
      status: 'Подготовлено',
    },
  }
}
