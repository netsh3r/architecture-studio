import { connect } from 'amqplib'
import { receive } from './notify.mjs'
import { stopBefore } from '../src/server/pause.mjs'
export async function publish(event) {
  await Promise.resolve()
  stopBefore(9, { event })
  const received = await sendAndRead(event)
  return { broker: { confirmed: true, id: event.id }, ...receive(received) }
}
async function sendAndRead(event) {
  const broker = await connect('amqp://127.0.0.1:25672', { timeout: 3500 })
  let received
  broker.on('error', () => {})
  try {
    const channel = await broker.createConfirmChannel()
    const { queue } = await channel.assertQueue('', { exclusive: true, durable: false })
    channel.sendToQueue(queue, Buffer.from(JSON.stringify(event)), { contentType: 'application/json' })
    await channel.waitForConfirms()
    const message = await channel.get(queue)
    if (!message) throw Error('Сообщение отсутствует')
    received = JSON.parse(message.content.toString())
    channel.ack(message)
  } finally {
    await broker.close()
  }
  return received
}
