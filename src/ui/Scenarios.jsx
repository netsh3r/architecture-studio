import React, { useState } from 'react'
import { ArrowRight, Route } from 'lucide-react'
import { SourceLine } from './Analysis.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { projectId } from './store.jsx'
import '../styles/scenarios.css'

function ScenarioEvidence({ evidence }) {
  if (!evidence) return <small>Без источника</small>
  if (projectId) return <SourceLine {...evidence} />
  return (
    <small>
      {evidence.file}:{evidence.line}
    </small>
  )
}

export function ScenarioRoute({ item, names }) {
  function name(id) {
    return id === '@initiator' ? item.initiator : names.get(id)
  }

  return (
    <article className="scenarioRoute" aria-label={item.name}>
      <section className="scenarioStart">
        <h3>Запуск · {name(item.steps[0].source)}</h3>
        <p>{item.trigger}</p>
      </section>
      <ol className="scenarioSteps" aria-label="Последовательность обращений">
        {item.steps.map((step, index) => (
          <li key={index}>
            <div className="scenarioDirection">
              <span>{name(step.source)}</span>
              {step.source !== step.target && (
                <>
                  <ArrowRight aria-hidden="true" />
                  <span className="srOnly">кому</span>
                  <span>{name(step.target)}</span>
                </>
              )}
            </div>
            <p>{step.action}</p>
            <ScenarioEvidence evidence={step.evidence} />
          </li>
        ))}
      </ol>
      <section className="scenarioOutcome">
        <h3>Результат</h3>
        <p>{item.outcome.result}</p>
        <ScenarioEvidence evidence={item.outcome.evidence} />
      </section>
      {item.exceptions.length > 0 && (
        <section className="scenarioExceptions">
          <h3>Другие исходы</h3>
          {item.exceptions.map((exception, index) => (
            <div key={index}>
              <strong>{exception.condition}</strong>
              <p>{exception.result}</p>
              <ScenarioEvidence evidence={exception.evidence} />
            </div>
          ))}
        </section>
      )}
    </article>
  )
}

function ScenarioReader({ model, items }) {
  const [picked, choose] = useState(items[0].id)
  const item = items.find(({ id }) => id === picked) || items[0]
  const names = new Map(model.nodes.map(({ id, name }) => [id, name]))
  return (
    <div className="scenarioReading" tabIndex={0} role="region" aria-label="Ход сценария">
      {items.length > 1 ? (
        <label className="scenarioChoice">
          Сценарий
          <select value={item.id} onChange={(event) => choose(event.target.value)}>
            {items.map(({ id, name }) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="scenarioName">{item.name}</p>
      )}
      <ScenarioRoute key={item.id} item={item} names={names} />
    </div>
  )
}

export function ScenariosButton({ model }) {
  const [open, show] = useState(false)
  const items = model.scenarios || []
  return (
    <>
      <button className="scenarioButton" aria-haspopup="dialog" onClick={() => show(true)}>
        <Route aria-hidden="true" />
        Сценарии
      </button>
      {open && (
        <SheetDialog title="Сценарии" className="scenarioSheet" close={() => show(false)}>
          {items.length ? (
            <ScenarioReader model={model} items={items} />
          ) : (
            <p>
              {projectId
                ? 'Чтобы построить сценарии, откройте «Схема» → «Анализ проекта».'
                : 'Попросите Codex на вкладке «Схема» описать путь от запуска до результата.'}
            </p>
          )}
        </SheetDialog>
      )}
    </>
  )
}
