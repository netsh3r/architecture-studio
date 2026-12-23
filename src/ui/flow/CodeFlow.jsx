import React, { useMemo, useState } from 'react'
import { ExternalLink, StepBack, StepForward } from 'lucide-react'
import { Canvas } from '../Canvas.jsx'
import { codeRoutes, codeSteps } from '../../diagram/routes.mjs'
import { request } from '../store.jsx'
import { useSourceFile } from '../Workspace.jsx'

function CodeStep({ model, step, version, report }) {
  const { fn, line, to, reverse } = step
  const source = useSourceFile(fn.file, version).split('\n')[line - 1]?.trim()
  const result = source?.match(/^(?:(?:let|const|var|val|final)\s+)?([\w.]+)\s*:?=(?!=|>)/)?.[1]
  const name = (id) => model.nodes.find((node) => node.id === id)?.name ?? id
  const path = reverse ? [to, fn.unit] : [fn.unit, to]
  const location = to === fn.unit ? name(to) : path.map(name).join(' → ')
  const open = () =>
    request('/open', { file: fn.file, line }).catch((error) => report(error.message))
  return (
    <div className="deck liveDeck codeStep">
      <strong role="status">{location}</strong>
      <div className="traceBody">
        <section className="statement" tabIndex={0}>
          <button onClick={open} title="Открыть строку в VS Code">
            {fn.file} · {line} <ExternalLink />
          </button>
          <code className="currentLine">
            <em>{line}</em>
            <span>{source || fn.name}</span>
          </code>
        </section>
        <section className="operation" tabIndex={0}>
          <strong>{step.label}</strong>
          {fn.params && (
            <div>
              Параметры {fn.name} · <code>{fn.params}</code>
            </div>
          )}
          {result && (
            <div>
              Результат → <code>{result}</code>
            </div>
          )}
          <small>Анализ кода без запуска. Значения доступны в отладчике VS Code.</small>
        </section>
      </div>
    </div>
  )
}

function routeLabel(route) {
  if (route.module && !route.endpoint) return route.file
  return (route.endpoint || route.name) + ' · ' + route.file
}

export function CodeFlow({ model, live, report }) {
  const [selected, choose] = useState('')
  const [position, move] = useState(0)
  const routes = useMemo(() => codeRoutes(live.functions), [live.functions])
  const root = routes.find((route) => route.id === selected) ?? routes[0]
  const steps = useMemo(() => codeSteps(root, live.functions), [root, live.functions])
  const step = steps[position]
  if (!step) {
    return (
      <p className="loading">
        {!live.files
          ? 'Загружаю маршруты из локального индекса…'
          : 'Нет распознанных операций. Для живой трассировки откройте отладку VS Code.'}
      </p>
    )
  }
  const { fn, to } = step
  const active = {
    follow: true,
    ids: [fn.unit, to],
    paths: [step.reverse ? [to, fn.unit] : [fn.unit, to]],
    label: step.label,
    step: position,
    playing: true,
    speed: 5,
  }
  const last = position === steps.length - 1

  function selectRoute(event) {
    choose(event.target.value)
    move(0)
  }

  return (
    <section className="runner stepping">
      <div className="runform codeTools">
        <select aria-label="Маршрут по коду" value={root.id} onChange={selectRoute}>
          {routes.map((route) => (
            <option key={route.id} value={route.id}>
              {routeLabel(route)}
            </option>
          ))}
        </select>
        <span>
          {position + 1} / {steps.length}
        </span>
        <button aria-label="Предыдущий шаг" disabled={!position} onClick={() => move(position - 1)}>
          <StepBack />
        </button>
        <button className="primary stepNow" onClick={() => move(last ? 0 : position + 1)}>
          <StepForward /> {last ? 'Сначала' : 'Шаг'}
        </button>
      </div>
      <Canvas m={model} locked active={active} pick={() => {}} epoch={model} />
      <CodeStep model={model} step={step} version={live.version} report={report} />
    </section>
  )
}
