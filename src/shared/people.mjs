function roleName(name) {
  return name.trim().toLowerCase()
}

export function architecturePeople(model) {
  const nodes = new Map(model.nodes.map((node) => [node.id, node]))
  const clients = model.nodes.filter((node) => ['client', 'mobile', 'native'].includes(node.kind))
  const delivery = nodes.has('orders') && clients.some((node) => node.id === 'web')
  const people =
    model.c4?.people ??
    (clients.length
      ? [
          {
            name: delivery ? 'Покупатель' : 'Пользователь',
            description: delivery
              ? 'Выбирает товары и следит за заказом.'
              : 'Работает через клиентские приложения.',
            action: delivery ? 'Оформляет заказ' : 'Использует систему',
            uses: clients.map((node) => node.id),
          },
        ]
      : [])
  const names = new Set(people.map(({ name }) => roleName(name)))
  const starts = (model.scenarios || []).filter(({ steps: [step] }) => {
    return step.source === '@initiator' && nodes.has(step.target)
  })

  return people.map((person, index) => {
    const role = roleName(person.name)
    const routes = starts.filter((item) => {
      const initiator = roleName(item.initiator)
      if (initiator === role) return true
      // Уточняем общую роль только в сценарии её собственного интерфейса.
      return (
        role === 'пользователь' &&
        initiator.startsWith('пользователь ') &&
        !names.has(initiator) &&
        person.uses.includes(item.steps[0].target)
      )
    })
    const byTarget = Map.groupBy(routes, ({ steps }) => steps[0].target)
    const roles = new Set(routes.map(({ initiator }) => roleName(initiator)))
    const uses = new Set([...byTarget.keys(), ...person.uses])
    return {
      ...person,
      id: '@person' + index,
      name: role === 'пользователь' && roles.size === 1 ? routes[0].initiator : person.name,
      entries: [...uses]
        .filter((id) => nodes.has(id))
        .map((id) => {
          const target = nodes.get(id)
          const scenarios = byTarget.get(id) || []
          return { target, scenarios }
        }),
    }
  })
}
