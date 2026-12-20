import React from 'react'

const labels = {
  minimal: 'Минимальная',
  low: 'Низкая',
  medium: 'Средняя',
  high: 'Высокая',
  xhigh: 'Очень высокая',
  max: 'Максимальная',
  ultra: 'Ультра',
}

export function ModelPicker({ catalog, engine, effort, select }) {
  const model = catalog.find((item) => item.id === engine)
  return (
    <div className="fields">
      <label>
        Модель Codex
        <select value={model?.id || ''} onChange={(e) => select(e.target.value, '')}>
          <option value="">По умолчанию</option>
          {catalog.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Глубина рассуждения
        <select disabled={!model} value={effort} onChange={(e) => select(engine, e.target.value)}>
          <option value="">Автоматически</option>
          {model?.levels.map((level) => (
            <option key={level} value={level}>
              {labels[level] || level}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
