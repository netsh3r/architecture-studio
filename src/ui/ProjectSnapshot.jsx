import React from 'react'
import { ArrowLeft, ArrowRight, Check, RefreshCw } from 'lucide-react'
import { effortDescription } from './ModelPicker.jsx'

export function ProjectDate({ value }) {
  const date = new Date(value)
  const text = date.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return <time dateTime={date.toISOString()}>{text}</time>
}

function SnapshotFacts({ analysis, savedAt, levels }) {
  const ai = analysis.builder === 'architect'
  const model = analysis.runtime || analysis.settings
  const level = levels[analysis.depth - 1]
  return (
    <dl className="snapshotFacts">
      <dt>{analysis.at ? 'Анализ' : 'Сохранение'}</dt>
      <dd>
        <ProjectDate value={analysis.at || savedAt} />
      </dd>
      <dt>Агент</dt>
      <dd>{ai ? 'Codex' : 'Локально без ИИ'}</dd>
      {ai && (
        <>
          <dt>{!analysis.runtime && model ? 'Запрошена модель' : 'Модель'}</dt>
          <dd>{model?.engine || 'Не записана'}</dd>
          {model?.effort && (
            <>
              <dt>{analysis.runtime ? 'Глубина рассуждения' : 'Запрошена глубина'}</dt>
              <dd>{effortDescription(model.effort)}</dd>
            </>
          )}
        </>
      )}
      <dt>Пошаговый разбор</dt>
      <dd>{level ? 'C' + analysis.depth + ' · ' + level.label : 'Уровень не записан'}</dd>
    </dl>
  )
}

export function ProjectSnapshot({ project, levels, back, open, children }) {
  const { analysis, pending } = project
  const [updating, configure] = React.useState(false)
  const setup = updating || !analysis
  return (
    <section className="projectSnapshot">
      <button
        key={updating ? 'backToSnapshot' : 'backToLibrary'}
        autoFocus
        className="pickerBack"
        onClick={updating ? () => configure(false) : back}
      >
        <ArrowLeft />
        {updating ? 'К сохранённой архитектуре' : 'К выбору папки'}
      </button>
      <div>
        <h3>{project.name}</h3>
        <small>{project.root}</small>
      </div>
      {!setup && (
        <>
          <strong>
            <Check /> Архитектура сохранена
          </strong>
          <SnapshotFacts analysis={analysis} savedAt={project.savedAt} levels={levels} />
          {pending && (
            <details>
              <summary>Есть непринятые изменения</summary>
              <SnapshotFacts analysis={pending} levels={levels} />
              <small>Откройте схему и перейдите в «Изменения», чтобы сравнить версии.</small>
            </details>
          )}
        </>
      )}
      {project.damaged && (
        <p role="alert">Сохранённая схема повреждена. Постройте архитектуру заново.</p>
      )}
      {!analysis && !project.damaged && <small>Сохранённой архитектуры пока нет.</small>}
      {setup && children}
      {!updating && (
        <details>
          <summary>Служебная папка проекта</summary>
          <code>{project.directory}</code>
        </details>
      )}
      {setup ? (
        <button className="primary" onClick={() => open(true)}>
          {analysis ? 'Запустить повторный анализ' : 'Построить архитектуру'}
        </button>
      ) : (
        <div className="snapshotActions">
          <button onClick={() => configure(true)}>
            <RefreshCw /> Актуализировать
          </button>
          <button className="primary" onClick={() => open(false)}>
            Открыть архитектуру <ArrowRight />
          </button>
        </div>
      )}
    </section>
  )
}
