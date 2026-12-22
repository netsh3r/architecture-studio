import React, { useEffect, useMemo, useState } from 'react'
import { inspectionGraph } from '../diagram/inspection.mjs'
import { Canvas } from './Canvas.jsx'
import { Speed } from './Assembly.jsx'
import { Review } from './Review.jsx'
import { ScanLayout } from './Scan.jsx'
import { FileSummary } from './Controls.jsx'
import { request } from './store.jsx'
import '../styles/inspection.css'

const levels = { C2: 'Контейнеры', C3: 'Компоненты', C4: 'Код' }
const explanations = {
  C2: 'Операции из файлов связывают приложения и хранилища. На схеме только разобранная часть проекта.',
  C3: 'Codex предлагает роли файлов. Если соседний файл ещё не разобран, виден его контейнер.',
  C4: 'Вызовы взяты из индекса. Нажмите на стрелку, чтобы найти строку вызова в журнале.',
}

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
  const [following, follow] = useState(!saved)
  const [speed, setSpeed] = useState(Number(localStorage.buildSpeed) || 1)
  const log = React.useRef()
  const [focus, setFocus] = useState({})
  const [selected, highlight] = useState('')
  const [picked, pick] = useState('')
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

  useEffect(() => {
    if (!following || !items.length) return
    log.current.scrollTop = 0
    select('C2')
    setFocus({})
    highlight('')
    cite(null)
    const components = setTimeout(() => select('C3'), 2800 / speed)
    const code = setTimeout(() => select('C4'), 5600 / speed)
    return () => {
      clearTimeout(components)
      clearTimeout(code)
    }
  }, [items.length, following, speed])

  function pinLevel(id) {
    follow(false)
    select(id)
  }

  function locate(id) {
    if (id) follow(false)
    const file = references.get(id)
    if (file) pick(file)
    highlight(id)
    cite(citations.get(id))
    const index = items.findIndex((item) => item.file === file)
    document.getElementById('reading-' + index)?.scrollIntoView({ block: 'nearest' })
  }

  const controls = (
    <div className="row inspectionProgress">
      <strong>
        Разобрано {items.length} из {total}
      </strong>
      <progress value={items.length} max={total} aria-label="Разобрано файлов" />
      {!saved && following && <Speed speed={speed} setSpeed={setSpeed} />}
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
  )
  function inspectFile(path) {
    follow(false)
    pick(path)
    const node = choices.find((item) => references.get(item.id) === path)
    highlight(node?.id || '')
    setFocus({ ...focus, [level]: node?.id || '' })
    cite(null)
    const index = items.findIndex((item) => item.file === path)
    document.getElementById('reading-' + index)?.scrollIntoView({ block: 'nearest' })
  }
  const results = items.map(({ file }) => ({ file, status: 'ai' }))
  const tree = {
    project: model.title,
    paths: saved ? results.map((item) => item.file) : files,
    results,
    active: (!following && picked) || items.at(-1)?.file || batch[0],
    inspect: inspectFile,
  }
  const stage = (
    <div className="inspectionStage">
      <div className="inspectionLevels" role="group" aria-label="Уровень архитектуры">
        {Object.entries(levels).map(([id, name]) => (
          <button key={id} aria-pressed={id === level} onClick={() => pinLevel(id)}>
            {id} <span>{name}</span>
          </button>
        ))}
      </div>
      <div className="inspectionChoice">
        {!saved && (
          <button aria-pressed={following} onClick={() => follow(!following)}>
            Авто C2–C4
          </button>
        )}
        <select
          aria-label="Блок и соседние вызовы"
          value={anchor?.id || ''}
          disabled={!choices.length}
          onChange={(event) => {
            const auto = event.target.value === 'auto'
            follow(auto)
            const value = auto ? undefined : event.target.value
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
    </div>
  )
  return (
    <ScanLayout title="Разбор с Codex" tree={tree} stage={stage} close={close}>
      <div className="inspectionSide">
        {controls}
        <section ref={log} className="inspectionLog" aria-label="Выводы по файлам">
          {error && <p role="alert">{error}</p>}
          {running && (
            <div role="status">
              <strong>Codex анализирует фрагменты</strong>
              {batch.map((file) => {
                const { lines } = report.samples.find((sample) => sample.file === file)
                return (
                  <details key={file}>
                    <FileSummary file={file} meta={'Строк ' + lines.length} />
                    <pre>{lines.map(([n, text]) => n + '  ' + text).join('\n')}</pre>
                  </details>
                )
              })}
            </div>
          )}
          {paused && <strong role="status">На паузе</strong>}
          {done && <strong role="status">{saved ? 'Последний разбор' : 'Разбор завершён'}</strong>}
          <p>{explanations[level]}</p>
          <small>Сохранённая схема не меняется.</small>
          {items
            .map((item, index) => (
              <article
                id={'reading-' + index}
                key={item.file}
                data-active={tree.active === item.file}
              >
                <strong>{item.component}</strong>
                <p>{item.detail}</p>
                <SourceLine file={item.file} line={item.line} />
                {!!item.links.length && (
                  <details>
                    <summary>Операции из кода · {item.links.length}</summary>
                    {item.links.map(({ from, to, line, label }, i) => (
                      <div key={i}>
                        {from.name || from.file} → {to.name || to.file} · {label}
                        <SourceLine file={item.file} line={line} />
                      </div>
                    ))}
                  </details>
                )}
                {citation?.file === item.file && citation.line !== item.line && (
                  <SourceLine key={citation.line} {...citation} />
                )}
              </article>
            ))
            .reverse()}
        </section>
      </div>
    </ScanLayout>
  )
}
