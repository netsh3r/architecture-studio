import React, { useEffect, useState } from 'react'
import { ExternalLink, StepBack, StepForward } from 'lucide-react'
import { Canvas } from '../Canvas.jsx'
import { Changes } from './Runner.jsx'
import { request } from '../store.jsx'
import { useSourceFile } from '../Workspace.jsx'

const originLabels = { terminal: 'Терминал', watch: 'Автотесты' }
const statusText = {
  running: 'Идёт запись',
  passed: 'Пройден',
  failed: 'Не прошёл',
  stopped: 'Прерван',
  finished: 'Отладка завершена',
  complete: 'Записано',
}

function useFrames(run) {
  const [frames, append] = useState([])
  const [error, fail] = useState('')
  useEffect(() => {
    if (frames.length >= run.count) return
    const controller = new AbortController()
    request('/recording', { id: run.id, offset: frames.length }, controller.signal)
      .then((data) => append((current) => current.concat(data.frames)))
      .catch((reason) => {
        if (!controller.signal.aborted) fail(reason.message)
      })
    return () => controller.abort()
  }, [run.id, run.count, frames.length])
  return { frames, error }
}

function scenarioLabel(path) {
  const parts = path.split('/')
  const file = parts.pop()
  return parts.length ? file + ' · ' + parts.join('/') : file
}

function SuitePicker({ suites = [], terminal, report, back }) {
  const [file, choose] = useState('')
  const [level, filter] = useState('')
  const levels = [...new Set(suites.map((item) => item.level).filter(Boolean))]
  const visible = level ? suites.filter((item) => item.level === level) : suites
  const suite = visible.find((item) => item.file === file) ?? visible[0]
  const debug = suite?.engine === 'debug'

  function openSuite() {
    request('/open', { file: suite.file }).catch((error) => report(error.message))
  }

  return (
    <section className="suitePicker">
      <div>
        <h2>Тесты проекта</h2>
        {suite ? (
          <>
            {levels.length > 0 && (
              <>
                <label htmlFor="suiteLevel">Тип проверки</label>
                <select id="suiteLevel" value={level} onChange={(event) => filter(event.target.value)}>
                  <option value="">Все тесты · {suites.length}</option>
                  {levels.map((type) => {
                    const title = type === 'E2E' ? 'Сквозные (E2E)' : 'Интеграционные'
                    const count = suites.filter((item) => item.level === type).length
                    return (
                      <option key={type} value={type}>
                        {title} · {count}
                      </option>
                    )
                  })}
                </select>
              </>
            )}
            <label htmlFor="suiteFile">Тестовые файлы · {visible.length}</label>
            <select id="suiteFile" value={suite.file} onChange={(event) => choose(event.target.value)}>
              {visible.map((item) => (
                <option key={item.file} value={item.file}>
                  {scenarioLabel(item.file)}
                </option>
              ))}
            </select>
            <p>
              <strong>
                {[suite.language, suite.framework, suite.level].filter(Boolean).join(' · ')}
              </strong>
              {debug ? ' · Требуется поддержка Debug Test в VS Code' : ' · Прямая запись'}
            </p>
            {suite.level === 'E2E' && suite.engine === 'flutter' && (
              <p>Для запуска на Android понадобится тестовое устройство или эмулятор.</p>
            )}
          </>
        ) : (
          <p>Тестовые файлы не распознаны. Откройте в VS Code тест с поддержкой Debug Test.</p>
        )}
        {debug || !suite ? (
          <p>В палитре команд VS Code выберите «Контур: Записать тестовый поток».</p>
        ) : (
          <p>
            Запустите файл кнопкой Run Test в группе «Контур · Тесты» в VS Code
            {terminal && ' или командой в новой вкладке zsh'}. Запись появится автоматически.
          </p>
        )}
        <div>
          {suite && (
            <button className="primary" onClick={openSuite}>
              <ExternalLink /> Открыть в VS Code
            </button>
          )}
          {back && <button onClick={back}>К записи</button>}
        </div>
      </div>
    </section>
  )
}

function frameLanguages(files = [], step) {
  const languages = new Map()
  for (const location of [step?.caller, step]) {
    if (!location) continue
    const entry = files.find((item) => item.file === location.file)
    if (entry?.language) languages.set(location.unit, entry.language)
  }
  return languages
}

export function Recording({ live, proof, ...props }) {
  const runs = live.editor?.runs ?? []
  const [selected, choose] = useState(proof?.run)
  const [catalog, showCatalog] = useState(false)
  const latestId = runs[0]?.id
  const picker = {
    suites: live.suites,
    terminal: live.editor?.terminal,
    report: props.report,
  }
  useEffect(() => {
    choose(proof?.run)
    showCatalog(false)
  }, [proof, latestId])
  const run = runs.find((item) => item.id === selected) ?? runs[0]
  if (!run) {
    return <SuitePicker {...picker} />
  }

  function selectRun({ target }) {
    choose(target.value === 'catalog' ? run.id : target.value)
    showCatalog(target.value === 'catalog')
  }

  return (
    <Playback
      key={run.id}
      run={run}
      files={live.files}
      catalog={catalog && <SuitePicker {...picker} back={() => showCatalog(false)} />}
      version={live.version}
      online={live.editor.online}
      proof={proof}
      {...props}
    >
      <select aria-label="Запуск теста" value={run.id} onChange={selectRun}>
        {runs.map((item, index) => (
          <option value={item.id} key={item.id}>
            {runs.length - index} · {statusText[item.status]}
            {' · ' + (originLabels[item.origin] || 'VS Code')}
            {item.framework && ' · ' + item.language + ' · ' + item.framework}
            {' · ' + item.name}
          </option>
        ))}
        <option value="catalog">Все тесты проекта…</option>
      </select>
    </Playback>
  )
}

function Playback({ model, run, files, catalog, proof, version, report, online, children }) {
  const { frames, error } = useFrames(run)
  const [cursor, move] = useState(proof?.run === run.id ? proof.index : null)
  const last = frames.length - 1
  const index = Math.min(cursor ?? last, last)
  const step = frames[index]
  const source = step?.caller?.unit
  const edge = model.edges.find(
    (item) =>
      item.source === source && item.target === step?.unit && (item.proof || item.label === 'Вызов'),
  )
  const active = step && {
    ids: [source, step.unit].filter(Boolean),
    paths: edge ? [[source, step.unit]] : [],
    label: edge?.label,
    recorded: true,
    languages: frameLanguages(files, step),
    follow: true,
    step: index,
    playing: true,
    speed: 2,
  }
  const pending = run.status === 'running' || run.count > frames.length
  const empty = pending ? 'Жду кадры теста…' : 'В этом запуске нет доступных кадров проекта.'
  const atEnd = index === last

  useEffect(() => {
    if (proof?.run === run.id) move(proof.index)
  }, [proof, run.id])

  function seek(index) {
    move(index)
    if (!online) return
    request('/reveal', { id: run.id, index }).catch((error) => report(error.message))
  }

  if (catalog) return catalog

  return (
    <section className="runner stepping">
      <div className="runform codeTools recordingTools">
        {children}
        <span>
          {index + 1} / {run.count}
          {run.truncated && ' · часть записи'}
        </span>
        <button aria-label="Предыдущий шаг" disabled={index <= 0} onClick={() => seek(index - 1)}>
          <StepBack />
        </button>
        <button
          className="primary stepNow"
          disabled={!step}
          onClick={() => seek(atEnd ? 0 : index + 1)}
        >
          <StepForward /> {atEnd ? 'Сначала' : 'Шаг'}
        </button>
        <input
          type="range"
          aria-label="Шаг записи"
          min={1}
          max={Math.max(1, frames.length)}
          value={Math.max(1, index + 1)}
          onChange={(event) => move(Number(event.target.value) - 1)}
        />
      </div>
      <Canvas m={model} active={active} locked pick={() => {}} epoch={version} />
      {step ? (
        <Snapshot {...{ model, step, version, report }} previous={frames[step.previous]} />
      ) : (
        <div className="deck connectGuide">{error || empty}</div>
      )}
    </section>
  )
}

function Snapshot({ model, step, previous, version, report }) {
  const position = /\.(cs|rs|dart)$/.test(step.file) ? 'строка' : 'до строки'
  const lines = useSourceFile(step.file, version).split('\n')
  const source = lines[step.line - 1]
  const prior = previous && lines[previous.line - 1]
  const block = model.nodes.find((node) => node.id === step.unit)
  const diff = { before: previous?.values, after: step.values }
  const available = Object.keys(step.values).length || Object.keys(previous?.values ?? {}).length
  function open({ file, line }) {
    request('/open', { file, line }).catch((error) => report(error.message))
  }
  return (
    <div className="deck liveDeck codeStep">
      <strong role="status">
        {block?.name} · {step.name}
      </strong>
      <div className="traceBody">
        <section className="statement" tabIndex={0}>
          <button onClick={() => open(step)} title="Открыть в VS Code">
            {step.file} · {position} {step.line} <ExternalLink />
          </button>
          {prior && previous.line !== step.line && (
            <code className="previousLine">
              <em>{previous.line}</em>
              <span>{prior.trim()}</span>
            </code>
          )}
          <code className="currentLine">
            <em>{step.line}</em>
            <span>{source?.trim()}</span>
          </code>
          {step.caller && (
            <button onClick={() => open(step.caller)}>
              Вызов из {step.caller.file} · {step.caller.line}
            </button>
          )}
        </section>
        {available ? (
          <Changes step={diff} before={previous ? 'Стр. ' + previous.line : 'Ранее'} after="Сейчас" />
        ) : (
          <small>В этом кадре нет доступных локальных значений.</small>
        )}
      </div>
    </div>
  )
}
