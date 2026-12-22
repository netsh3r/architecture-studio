import React, { useEffect, useMemo, useState } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { codeFrame, reviewPlan, walkFrame } from '../diagram/walk.mjs'
import { edgeKey } from '../shared/graph.mjs'
import { Canvas, Tool } from './Canvas.jsx'
import { Review } from './Review.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { useSourceFile } from './Workspace.jsx'
import { TrialButton } from './flow/Trial.jsx'
import '../styles/assembly.css'

const levels = ['Контейнеры', 'Компоненты', 'Код']

export function useAssembly(model, live, initial) {
  const [job, start] = useState(initial)
  const [setup, configure] = useState(false)
  function finish() {
    start(null)
  }
  return { job, start, finish, setup, configure, model, live }
}

export function Assembly({ player }) {
  const { job, live, finish } = player
  const current = !job.version || job.version === live?.version
  if (job.play && live?.version && current) {
    return <Walk player={player} />
  }
  function stop() {
    job.controller?.abort()
    finish()
  }
  return (
    <SheetDialog title="Анализ архитектуры" className="analysisTour" close={stop}>
      <div className="inspectionSplit">
        <div className="inspectionMap">
          <p>Собираю данные для схемы</p>
        </div>
        <section className="inspectionLog" role="status">
          <h2>{job.title || 'Сверяю версию исходников'}</h2>
          <p>{job.detail}</p>
          {job.files && (
            <>
              <p>
                Codex готовит одно предложение по выбранным фрагментам. Схема появится после ответа.
              </p>
              {job.files.map((file) => (
                <p key={file}>{file}</p>
              ))}
            </>
          )}
          {!current && (
            <p>Жду обновления индекса. Если код снова изменился, запустите анализ заново.</p>
          )}
          <button onClick={stop}>Остановить</button>
        </section>
      </div>
    </SheetDialog>
  )
}

export function Speed({ speed, setSpeed }) {
  function tempo(event) {
    localStorage.buildSpeed = event.target.value
    setSpeed(Number(event.target.value))
  }
  return (
    <select aria-label="Скорость сборки" value={speed} onChange={tempo}>
      {[0.5, 1, 1.5, 2, 4].map((rate) => (
        <option key={rate} value={rate}>
          {rate}×
        </option>
      ))}
    </select>
  )
}

function Walk({ player }) {
  const { job, live, finish } = player
  const model = job.model || player.model
  const plan = useMemo(() => reviewPlan(model, live.functions), [model, live.functions])
  const [position, seek] = useState(0)
  const [picked, select] = useState(null)
  const [drill, openMethod] = useState(null)
  const log = React.useRef()
  React.useLayoutEffect(() => {
    log.current.scrollTop = 0
  }, [position, picked])
  const [paused, pause] = useState(false)
  const [speed, setSpeed] = useState(Number(localStorage.buildSpeed) || 1)
  const index = Math.floor(position / 3)
  const step = plan[index]
  const level = 'C' + (2 + (position % 3))
  const frame = useMemo(() => {
    if (level === 'C4' && drill && paused) {
      const location = { file: drill.file, line: drill.line }
      return { ...codeFrame(model, live.functions, { fn: drill, ref: location }), fn: drill }
    }
    return walkFrame(model, live, plan, index, level)
  }, [model, live.functions, plan, index, level, drill, paused])
  const shown = paused && picked?.position === position ? picked : frame
  const method = shown?.module ? null : shown?.fn || step?.fn
  const ref = shown?.ref || step?.ref
  const source = useSourceFile(ref?.file, live.version)
  const excerpt = source.split('\n')[ref?.line - 1]
  const review = React.useContext(Review)
  const badge = step && review?.mark(step.edge || step.unit)
  const status = badge?.own || badge?.current
  const reading = job.readings?.find((item) => item.file === ref?.file)
  const atEnd = !step?.fn || level === 'C4'
  const next = atEnd ? (index + 1) * 3 : position + 1
  useEffect(() => {
    if (paused || !step) return
    const timer = setTimeout(() => seek(next), 3400 / speed)
    return () => clearTimeout(timer)
  }, [step, paused, next, speed])
  function move(value) {
    pause(true)
    select(null)
    openMethod(null)
    seek(Math.max(0, Math.min(value, plan.length * 3)))
  }
  function back() {
    const previous = plan[index - 1]
    const skip = position % 3 === 0 && !previous?.fn
    move(position - (skip ? 3 : 1))
  }
  function chooseFiles() {
    finish()
    player.configure(true)
  }

  function openCode(members, file) {
    const matches = file ? members.filter((fn) => fn.file === file) : members
    const caller = matches.find((fn) => !fn.module && fn.operations?.some((op) => op.next))
    const method = caller || matches.find((fn) => !fn.module) || matches[0]
    if (!method) return
    move(next)
    openMethod(method)
  }

  function inspect(id) {
    pause(true)
    if (level === 'C2') {
      const link = plan.findIndex((item) => item.edge && edgeKey(item.edge) === id)
      const unit = plan.findIndex((item) => item.unit === id || item.fn?.unit === id)
      const peer = plan.findIndex((item) => item.peer === id)
      const match = [link, unit, peer].find((offset) => offset >= 0)
      if (match >= 0) move(match * 3)
      return
    }
    if (level === 'C3') {
      const part = frame.graph.nodes.find((node) => node.id === id)
      if (part?.members?.some((fn) => fn.id === step.fn.id)) {
        move(next)
      } else if (part?.members) {
        openCode(part.members)
      }
      return
    }
    const link = frame.links.get(id)
    const fn = live.functions.find((item) => item.id === id)
    if (fn) {
      select({
        selected: id,
        position,
        fn,
        title: fn.name,
        detail: fn.endpoint || fn.name + '(' + (fn.params || '') + ')',
        ref: { file: fn.file, line: fn.line },
      })
    } else select(link ? { ...link, selected: id, position } : null)
  }
  const audit = level === 'C2' && review ? { ...review, inspect } : null

  const mode = job.readings ? 'Предложение Codex' : 'Локальный анализ'
  return (
    <SheetDialog title={mode + ' · ' + model.title} className="analysisTour" close={finish}>
      <div className="inspectionSplit">
        <div className="tourStage">
          <div className="inspectionLevels" role="group" aria-label="Уровень архитектуры">
            {levels.map((name, offset) => (
              <button
                key={name}
                aria-pressed={position % 3 === offset}
                disabled={offset > 0 && !step?.fn}
                onClick={() => move(index * 3 + offset)}
              >
                C{offset + 2} <span>{name}</span>
              </button>
            ))}
          </div>
          <div className="inspectionMap">
            <Review.Provider value={audit}>
              {frame?.graph.nodes.length ? (
                <Canvas
                  m={frame.graph}
                  epoch={position}
                  locked
                  plainLinks
                  sel={shown.selected}
                  pick={inspect}
                />
              ) : (
                <p>Нет доступных блоков этого уровня</p>
              )}
            </Review.Provider>
          </div>
        </div>
        <section ref={log} className="inspectionLog tourLog" aria-label="Ход анализа">
          <div className="tourControls">
            <strong>
              {Math.min(index + 1, plan.length)} / {plan.length}
            </strong>
            <Tool icon={SkipBack} label="Предыдущий шаг" disabled={!position} onClick={back} />
            <button
              disabled={!step}
              aria-label={paused ? 'Продолжить' : 'Пауза'}
              onClick={() => pause(!paused)}
            >
              {paused ? <Play /> : <Pause />}
            </button>
            <Tool
              icon={SkipForward}
              label="Следующий шаг"
              disabled={!step}
              onClick={() => move(next)}
            />
            <Speed speed={speed} setSpeed={setSpeed} />
          </div>
          {!job.readings && (
            <button className="primary" onClick={chooseFiles}>
              Выбрать файлы для Codex
            </button>
          )}
          <div role="status">
            <h2>
              {level} · {shown?.title || step?.title}
            </h2>
            <p>{shown?.detail || 'Компонент скрыт или не определён.'}</p>
            {job.reused && (
              <small>Файлы не изменились. Показываю связи из проверенного индекса.</small>
            )}
            {live.errors.map((error) => (
              <p className="danger" key={error}>
                {error}
              </p>
            ))}
            {level === 'C2' && status && (
              <small>{status.status === 'conflict' ? 'Расхождение с планом' : status.reason}</small>
            )}
            {reading && <p>Codex · {reading.detail}</p>}
          </div>
          {ref && (
            <>
              <strong>
                {ref.file} · {ref.line}
              </strong>
              <pre>{excerpt?.trim() || 'Строка недоступна'}</pre>
            </>
          )}
          {shown?.registration && (
            <p>
              Реализация {shown.registration.name} зарегистрирована в {shown.registration.file} ·{' '}
              {shown.registration.line}
            </p>
          )}
          {frame?.files && (
            <details onToggle={(event) => event.currentTarget.open && pause(true)}>
              <summary>Файлы компонента · {frame.files.length}</summary>
              {frame.files.map((file) => (
                <button key={file} onClick={() => openCode(frame.members, file)}>
                  {file}
                </button>
              ))}
            </details>
          )}
          {method && !method.module && (
            <TrialButton model={model} live={live} initial={method.id} onOpen={() => pause(true)} />
          )}
          {step && <button onClick={() => move(plan.length * 3)}>К итогу</button>}
          {job.preview && <button onClick={job.preview}>К предпросмотру изменений</button>}
          <h3>Маршрут по индексу · файлов {live.files.length}</h3>
          {plan.map((item, i) => (
            <button
              key={i}
              aria-current={index === i ? 'step' : 'false'}
              onClick={() => move(i * 3)}
            >
              {item.title}
              {item.edge?.label && ' · ' + item.edge.label}
            </button>
          ))}
        </section>
      </div>
    </SheetDialog>
  )
}
