export async function encryptOrder(fields) {
  const jwk = await (await fetch('/demo/key')).json()
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, [
    'encrypt',
  ])
  const bytes = await crypto.subtle.encrypt(
    { name: 'RSA-OAEP' },
    key,
    new TextEncoder().encode(JSON.stringify(fields)),
  )
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

export async function submitOrder(fields, client, test = false) {
  const box = await encryptOrder(fields)
  const response = await fetch('/demo/order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ box, client, test }),
  })
  const data = await response.json()
  if (data.error) throw Error(data.error)
  const steps = [
    { node: client, fn: 'submitOrder', title: 'Ввод заказа', before: {}, after: fields },
    {
      node: client,
      fn: 'encryptOrder',
      title: 'Шифрование RSA-OAEP',
      before: fields,
      after: { base64: box },
    },
    ...data.steps,
  ]
  if (data.job) {
    const delivery = await (await fetch('/demo/result/' + data.job)).json()
    steps.push({
      node: 'orders',
      fn: 'respond',
      title: 'Ответ и публикация',
      paths: [
        ['orders', client],
        ['orders', 'events'],
      ],
      before: data.event,
      after: { HTTP: data.answer, AMQP: delivery.broker },
      issue: delivery.error,
    })
    if (delivery.received)
      steps.push({
        node: 'notify',
        from: 'events',
        fn: 'receive',
        title: 'Получение из RabbitMQ',
        before: delivery.received,
        after: delivery.notification,
      })
  }
  steps.push({
    node: client,
    fn: 'submitOrder',
    from: data.job ? null : 'orders',
    title: 'Ответ клиенту · ' + response.status,
    before: {},
    after: data.answer,
    issue: !response.ok ? 'Заказ отклонён' : '',
  })
  return steps
}
