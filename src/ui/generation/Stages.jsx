import React from 'react'
import { Check, Network, RefreshCw } from 'lucide-react'
import { Step } from './Step.jsx'

function StageScope({ step }) {
  const { targets, routes } = step.scope
  if (!targets.length && !routes.length) return null
  const summary =
    targets.length === 1 && targets[0].tech
      ? targets[0].tech
      : 'Архитектура этапа · связей ' + routes.length
  return (
    <details className="stepScope">
      <summary>
        <Network /> {summary}
      </summary>
      {targets.map((node, index) => (
        <div key={index}>
          <strong>
            {node.name} {node.tech}
          </strong>
          <p>{node.description}</p>
        </div>
      ))}
      {routes.map((route, index) => (
        <div key={index}>
          <strong>
            {route.from} → {route.to}
          </strong>
          <p>{route.label}</p>
        </div>
      ))}
    </details>
  )
}

export function StageList({ state, close }) {
  const { data, select, step, work } = state
  if (!data) return null
  const activeIds = new Set(data.stages.map((stage) => stage.id))
  const done = new Set(
    data.accepted.map((entry) => entry.id).filter((id) => activeIds.has(id)),
  )
  return (
    <section className="stepsRail" aria-label="План реализации">
      <h2>
        Этапы{' '}
        <small>
          {done.size} из {data.stages.length}
        </small>
      </h2>
      <progress aria-label="Записано этапов" value={done.size} max={data.stages.length} />
      {data.stages.map((item, index) => {
        const active = step.id === item.id
        return (
          <button
            key={item.id}
            aria-current={active ? 'step' : undefined}
            disabled={!!work}
            onClick={() => {
              select(item.id)
              close()
            }}
          >
            <b>{done.has(item.id) ? <Check aria-label="Записано" /> : index + 1}</b>
            <span>
              {item.name}
              {item.owner && <small>{item.owner.name}</small>}
            </span>
          </button>
        )
      })}
    </section>
  )
}

export function StagePanel({ browser, tabs, Preview }) {
  const state = browser.stages
  const { data, step, error, perform, work } = state
  const index = data?.stages.indexOf(step)
  const moved = data?.draft && data.draft.id !== state.next?.id
  return (
    <section className="source projectPane steps">
      <div className="bar">{tabs}</div>
      <div className="stepScroll">
        {error && (
          <div className="stepProblem" role="alert">
            {error}
            <button onClick={() => perform('status')}>
              <RefreshCw /> Обновить план
            </button>
          </div>
        )}
        {!data && !error && <p role="status">Читаю архитектуру…</p>}
        {moved && (
          <div className="stepProblem" role="alert">
            План изменился. Черновик «{data.draft.name}» больше не соответствует очереди.
            <button disabled={!!work} onClick={() => perform('discard')}>
              Отбросить черновик
            </button>
          </div>
        )}
        {step && (
          <article key={step.id}>
            <div className="stepJump">
              <select
                aria-label="Открыть этап"
                value={step.id}
                disabled={!!work}
                onChange={(e) => state.select(e.target.value)}
              >
                {data.stages.map((item, i) => (
                  <option key={item.id} value={item.id}>
                    {i + 1}. {item.name} {item.owner?.name}
                  </option>
                ))}
              </select>
              <small>
                {index + 1} из {data.stages.length}
              </small>
            </div>
            {step.owner && <small>{step.owner.name}</small>}
            <h2>{step.name}</h2>
            <p>{step.goal}</p>
            <StageScope step={step} />
            <Step state={state} Preview={Preview} />
          </article>
        )}
      </div>
    </section>
  )
}
