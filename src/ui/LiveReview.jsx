import React, { useEffect, useMemo, useState } from 'react'
import { inspectionGraph } from '../diagram/inspection.mjs'
import { Canvas } from './Canvas.jsx'
import { Review } from './Review.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { request } from './store.jsx'
import '../styles/inspection.css'

const levels = { C2: 'Контейнеры', C3: 'Компоненты', C4: 'Код' }

export function LiveReview({
  SourceLine,
  model,
  report,
  files,
  engine,
  effort,
  saved,
  remember,
  close,
}) {
  const [run] = useState(() => crypto.randomUUID())
  const [items, update] = useState(saved || [])
  const [level, select] = useState('C2')
  const [focus, setFocus] = useState({})
  const [selected, highlight] = useState('')
  const [citation, cite] = useState(null)
  const [limit, until] = useState(files.length)
  const [error, fail] = useState('')
  const total = saved?.length ?? files.length
  const done = items.length >= total
  const paused = !done && items.length >= limit
  const pausing = limit < total
  const running = !done && !paused && !error
  const batch = files.slice(items.length, items.length + 3)
  const { graph, references, choices, anchor, citations } = useMemo(
    () => inspectionGraph(model, items, level, focus[level]),
    [model, items, level, focus],
  )

  useEffect(() => {
    if (!running) return
    const controller = new AbortController()
    const { version, focus } = report
    const body = { version, focus, run, engine, effort, files: batch }
    request('/inspect', body, controller.signal)
      .then(({ readings }) => {
        if (controller.signal.aborted) return
        const next = [...items, ...readings]
        update(next)
        remember(next)
      })
      .catch((reason) => {
        if (!controller.signal.aborted) fail(reason.message)
      })
    return () => controller.abort()
  }, [running, items.length])

  function locate(id) {
    const file = references.get(id)
    highlight(id)
    cite(citations.get(id))
    const index = items.findIndex((item) => item.file === file)
    document.getElementById('reading-' + index)?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <SheetDialog title="Разбор с Codex" className="liveReview" close={close}>
      <div className="row inspectionProgress">
        <strong>
          Разобрано {items.length} из {total}
        </strong>
        <progress value={items.length} max={total} aria-label="Разобрано файлов" />
        {error && <button onClick={() => fail('')}>Повторить шаг</button>}
        {paused && (
          <>
            <button onClick={() => until(items.length + 3)}>Шаг</button>
            <button onClick={() => until(total)}>Продолжить</button>
          </>
        )}
        {running && items.length + 3 < total && (
          <button onClick={() => until(pausing ? total : items.length + 3)}>
            {pausing ? 'Отменить паузу' : 'Пауза после шага'}
          </button>
        )}
      </div>
      <div className="inspectionLevels" role="group" aria-label="Уровень архитектуры">
        {Object.entries(levels).map(([id, name]) => (
          <button key={id} aria-pressed={id === level} onClick={() => select(id)}>
            {id} <span>{name}</span>
          </button>
        ))}
      </div>
      <div className="inspectionChoice">
        <select
          aria-label="Блок и соседние вызовы"
          value={anchor?.id || ''}
          disabled={!choices.length}
          onChange={(event) => {
            const value = event.target.value === 'auto' ? undefined : event.target.value
            setFocus({ ...focus, [level]: value })
          }}
        >
          <option value="">Вся схема · {choices.length}</option>
          {level === 'C4' && !done && <option value="auto">Следить за разбором</option>}
          {choices.map((node) => (
            <option key={node.id} value={node.id}>
              {node.name} · {node.tech}
            </option>
          ))}
        </select>
        <small>
          Блоки {graph.nodes.length} из {choices.length} · Связи {graph.edges.length}
        </small>
      </div>
      <div className="inspectionSplit">
        <div className="inspectionMap">
          <Review.Provider value={null}>
            {graph.nodes.length ? (
              <Canvas
                m={graph}
                epoch={level + items.length + (anchor?.id || '')}
                locked
                plainLinks
                pick={locate}
                sel={selected}
              />
            ) : (
              <p>{items.length ? 'Пока нет блоков этого уровня' : 'Ждём первый ответ Codex'}</p>
            )}
          </Review.Provider>
        </div>
        <section className="inspectionLog" aria-label="Выводы по файлам">
          {error && <p role="alert">{error}</p>}
          {running && (
            <div role="status">
              <strong>Codex анализирует фрагменты</strong>
              {batch.map((file) => (
                <div key={file} title={file}>
                  {file.split('/').at(-1)}
                </div>
              ))}
            </div>
          )}
          {paused && <strong role="status">На паузе</strong>}
          {done && <strong role="status">{saved ? 'Последний разбор' : 'Разбор завершён'}</strong>}
          <p>Связи из индекса. Роли на C3 и пояснения предлагает ИИ. Схема проекта не меняется.</p>
          {items
            .map((item, index) => (
              <article
                id={'reading-' + index}
                key={item.file}
                data-active={references.get(selected) === item.file}
              >
                <strong>{item.component}</strong>
                <p>{item.detail}</p>
                <SourceLine file={item.file} line={item.line} />
                {citation?.file === item.file && citation.line !== item.line && (
                  <SourceLine key={citation.line} {...citation} />
                )}
              </article>
            ))
            .reverse()}
        </section>
      </div>
    </SheetDialog>
  )
}
