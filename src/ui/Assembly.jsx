import React, { useEffect, useMemo, useState } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { codeFrame, fileStep, readingFrame, reviewPlan, walkFrame } from '../diagram/walk.mjs'
import { edgeKey } from '../shared/graph.mjs'
import { Canvas, Tool } from './Canvas.jsx'
import { Review } from './Review.jsx'
import { Coverage, Findings, ScanLayout } from './Scan.jsx'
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
  const [held, hold] = useState(null)
  const [detail, open] = useState(job.initialFile ?? null)
  const [stepwise, setStepwise] = useState(!!job.stepwise)
  const [paused, pause] = useState(false)
  const [speed, setSpeed] = useState(Number(localStorage.buildSpeed) || 1)
  const current = !job.version || job.version === live?.version
  const ready = !!job.enterProject || (job.play && live?.version && current)
  const results = job.results || []
  const index = held ?? results.length - 1
  const hasNext = index + 1 < results.length
  const advance = ready && (!paused || detail !== null)
  const initialFile = detail ?? held
  useEffect(() => {
    if (advance) job.enterProject?.(initialFile, stepwise && !paused)
  }, [advance, job.enterProject, initialFile, stepwise, paused])
  useEffect(() => {
    if (paused || !stepwise || !hasNext || ready) return
    const timer = setTimeout(() => hold(index + 1), 3400 / speed)
    return () => clearTimeout(timer)
  }, [paused, stepwise, index, hasNext, ready, speed])
  if (advance && !job.enterProject) {
    return <Walk player={player} initialFile={initialFile} playing={stepwise && !paused} />
  }
  const paths = job.inventory?.paths || job.files || []
  const record = results[index]
  const graph = readingFrame(record)
  function pin(position) {
    pause(true)
    hold(position)
  }
  function togglePause() {
    if (!paused) return pin(index)
    pause(false)
    if (!stepwise) hold(null)
  }
  function pace(rate) {
    setSpeed(rate)
    hold(index)
    setStepwise(true)
  }
  const inspect = (path) => {
    const position = results.findIndex((row) => row.file === path)
    if (position >= 0) pin(position)
  }
  const tree = {
    project: job.project,
    paths,
    results,
    active: record?.file,
    inspect,
    onSearch: () => record && pin(index),
  }
  const stage = (
    <div className="inspectionMap">
      <Review.Provider value={null}>
        {graph ? (
          <Canvas m={graph} epoch={index} locked plainLinks pick={inspect} sel={record.file} />
        ) : (
          <p>{job.title || 'Сверяю версию исходников'}</p>
        )}
      </Review.Provider>
    </div>
  )
  function stop() {
    job.controller?.abort()
    finish()
  }
  return (
    <ScanLayout title="Анализ" tree={tree} stage={stage} close={stop}>
      <section className="inspectionLog tourLog" aria-label="Ход анализа">
        {record && (
          <div className="tourControls">
            <strong>C4 · {index + 1}</strong>
            <Tool
              icon={SkipBack}
              label="Предыдущий файл"
              disabled={!index}
              onClick={() => pin(index - 1)}
            />
            <button aria-label={paused ? 'Продолжить' : 'Пауза'} onClick={togglePause}>
              {paused ? <Play /> : <Pause />}
            </button>
            <Tool
              icon={SkipForward}
              label="Следующий файл"
              disabled={index >= results.length - 1}
              onClick={() => pin(index + 1)}
            />
            <Speed speed={speed} setSpeed={pace} />
          </div>
        )}
        <h2>{paused ? 'Показ на паузе' : job.title}</h2>
        {record && !ready && (
          <button
            type="button"
            aria-pressed={stepwise}
            onClick={() => {
              hold(stepwise ? null : (held ?? 0))
              pause(false)
              setStepwise(!stepwise)
            }}
          >
            {stepwise ? 'К текущему файлу' : 'Показывать по одному файлу'}
          </button>
        )}
        <strong>{record?.file || job.detail}</strong>
        <Findings record={record} />
        {ready && held !== null && (
          <button className="primary" onClick={() => open(held)}>
            Показать связи файла
          </button>
        )}
        {held !== null && (
          <small>{ready ? 'Чтение завершено' : 'Проверка продолжается в фоне'}</small>
        )}
        {record && (
          <p>
            Сначала проверяю файлы и пути импортов. Затем сопоставляю вызовы с компонентами C3 и
            процессами C2 по всему проекту.
          </p>
        )}
        <Coverage inventory={job.inventory} results={results} />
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
    </ScanLayout>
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

function Walk({ player, initialFile, playing }) {
  const { job, live, finish } = player
  const model = job.model || player.model
  const route = useMemo(() => reviewPlan(model, live.functions), [model, live.functions])
  const results = useMemo(() => {
    if (job.results) return job.results
    const status = job.readings ? 'ai' : 'cached'
    return (job.readings || live.files).map(({ file }) => ({ file, status }))
  }, [job.results, job.readings, live.files])
  const [manual, focus] = useState(null)
  const plan = useMemo(() => (manual ? [...route, manual] : route), [route, manual])
  const [position, seek] = useState(0)
  const [picked, select] = useState(null)
  const [drill, openMethod] = useState(null)
  const log = React.useRef()
  React.useLayoutEffect(() => {
    log.current.scrollTop = 0
  }, [position, picked, manual])
  const [paused, pause] = useState(false)
  const [speed, setSpeed] = useState(Number(localStorage.buildSpeed) || 1)
  const index = Math.floor(position / 3)
  const step = plan[index]
  const level = 'C' + (2 + (position % 3))
  const fileOnly = manual && !manual.fn
  const selectedFile = manual && results[manual.ordinal]
  const frame = useMemo(() => {
    // У документа или пропущенного файла нет собственного контейнера и графа вызовов.
    if (fileOnly) {
      const graph = readingFrame(selectedFile)
      return {
        graph: graph || { nodes: [], edges: [] },
        selected: manual.file,
        title: manual.title,
        detail: manual.reason,
      }
    }
    if (level === 'C4' && drill && paused) {
      const location = { file: drill.file, line: drill.line }
      return { ...codeFrame(model, live.functions, { fn: drill, ref: location }), fn: drill }
    }
    return walkFrame(model, live, plan, index, level)
  }, [model, live.functions, plan, index, level, drill, paused, fileOnly, selectedFile, manual])
  const shown = paused && picked?.position === position ? picked : frame
  const method = shown?.module ? null : shown?.fn || step?.fn
  const ref = shown?.ref || step?.ref
  const active = ref?.file || step?.file
  const record = job.results?.find((row) => row.file === active)
  const source = useSourceFile(ref?.file, live.version)
  const excerpt = source.split('\n')[ref?.line - 1]
  const review = React.useContext(Review)
  const badge = (step?.edge || step?.unit) && review?.mark(step.edge || step.unit)
  const status = badge?.own || badge?.current
  const reading = job.readings?.find((item) => item.file === ref?.file)
  const atEnd = !step?.fn || level === 'C4'
  const next = atEnd ? (index + 1) * 3 : position + 1
  const byFile = !!manual
  const nextFile = byFile && results[manual.ordinal + 1]
  const counter = byFile
    ? 'Файл ' + (manual.ordinal + 1) + ' / ' + results.length
    : 'Шаг ' + Math.min(index + 1, route.length) + ' / ' + route.length
  useEffect(() => {
    if (paused || !step) return
    const timer = setTimeout(() => advance(true), 3400 / speed)
    return () => clearTimeout(timer)
  }, [step, paused, next, speed, nextFile])
  function move(value) {
    if (value < route.length * 3 || value >= plan.length * 3) focus(null)
    pause(true)
    select(null)
    openMethod(null)
    seek(value >= plan.length * 3 ? route.length * 3 : Math.max(0, value))
  }
  function inspectFile(file, playing = false) {
    const item = fileStep(model, live.functions, file)
    const ordinal = results.findIndex((row) => row.file === file)
    focus({ ...item, file, ordinal })
    pause(!playing)
    select(null)
    openMethod(null)
    seek(route.length * 3 + 2)
  }

  React.useLayoutEffect(() => {
    if (initialFile !== null) inspectFile(results[initialFile].file, playing)
  }, [])

  function advance(playing) {
    if (nextFile) return inspectFile(nextFile.file, playing)
    const destination = byFile ? plan.length * 3 : next
    move(destination)
    if (playing) pause(false)
  }

  const destination = shown?.destination
  const canJump = destination && results.some((item) => item.file === destination.file)
  function jumpToDefinition() {
    inspectFile(destination.file)
    openMethod(destination)
  }

  function back() {
    if (byFile) return inspectFile(results[manual.ordinal - 1].file)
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
    if (fileOnly) return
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
  const stage = (
    <div className="tourStage">
      <div className="inspectionLevels" role="group" aria-label="Уровень архитектуры">
        {levels.map((name, offset) => (
          <button
            key={name}
            aria-pressed={position % 3 === offset}
            disabled={fileOnly ? offset !== 2 : offset > 0 && !step?.fn}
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
              epoch={position + ':' + active}
              locked
              plainLinks
              sel={shown.selected}
              pick={inspect}
            />
          ) : (
            <p>{selectedFile?.reason || 'Нет доступных блоков этого уровня'}</p>
          )}
        </Review.Provider>
      </div>
    </div>
  )
  const tree = {
    project: job.project || model.title,
    paths: job.inventory?.paths || results.map((item) => item.file),
    results,
    active,
    inspect: inspectFile,
    onSearch: () => pause(true),
  }
  return (
    <ScanLayout title={mode} tree={tree} stage={stage} close={finish}>
      <section ref={log} className="inspectionLog tourLog" aria-label="Ход анализа">
        <div className="tourControls">
          <strong>{counter}</strong>
          <Tool
            icon={SkipBack}
            label="Предыдущий шаг"
            disabled={byFile ? !manual.ordinal : !position}
            onClick={back}
          />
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
            onClick={() => advance(false)}
          />
          <Speed speed={speed} setSpeed={setSpeed} />
        </div>
        {!!job.results?.length && (
          <div className="inspectionLevels" role="group" aria-label="Порядок разбора">
            <button aria-pressed={!byFile} onClick={() => move(0)}>
              По связям
            </button>
            <button aria-pressed={byFile} onClick={() => inspectFile(results[0].file)}>
              По файлам
            </button>
          </div>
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
              {ref.file} · <span className="scanLine">Строка {ref.line}</span>
            </strong>
            <pre>{excerpt?.trim() || 'Строка недоступна'}</pre>
          </>
        )}
        {!ref && active && <strong>{active}</strong>}
        {canJump && (
          <button className="scanTarget" onClick={jumpToDefinition}>
            Перейти к {destination.name}
            <small>
              {destination.file} · Строка {destination.line}
            </small>
          </button>
        )}
        <Findings record={record} inspect={inspectFile} pause={pause} />
        <Coverage inventory={job.inventory} results={results} />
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
        {step && <button onClick={() => move(plan.length * 3)}>Вся схема</button>}
        {job.preview && <button onClick={job.preview}>К предпросмотру изменений</button>}
        {!job.readings && <button onClick={chooseFiles}>Выбрать файлы для Codex</button>}
        <h3>Связи и точки входа · {route.length}</h3>
        {route.map((item, i) => (
          <button key={i} aria-current={index === i ? 'step' : 'false'} onClick={() => move(i * 3)}>
            {item.title}
            {item.edge?.label && ' · ' + item.edge.label}
          </button>
        ))}
      </section>
    </ScanLayout>
  )
}
