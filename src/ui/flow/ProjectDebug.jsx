import React, { useEffect, useState } from 'react'
import { ExternalLink, StepForward } from 'lucide-react'
import { request } from '../store.jsx'
import { Canvas } from '../Canvas.jsx'
import { Changes, Runner } from './Runner.jsx'
import { CodeFlow } from './CodeFlow.jsx'
import { Recording } from './Recording.jsx'
import { TrialButton } from './Trial.jsx'
import { useSourceFile } from '../Workspace.jsx'

export function ProjectDebug({ model, live, run, report, proof }) {
  const { online, frame, notice } = live.editor || {}
  const latest = live.editor?.runs?.[0]
  const initialMode = latest ? 'recording' : 'code'
  const [mode, selectMode] = useState(frame ? 'debug' : initialMode)
  const debugging = mode === 'debug'
  const showFrame = debugging && frame
  const [pending, setPending] = useState(false)
  const files = live.files || []
  const entry = files.find((item) => item.file === frame?.file)
  const previous = files.find((item) => item.file === frame?.previous)
  const text = useSourceFile(frame?.file, live.version)
  const block = model.nodes.find((node) => node.id === entry?.unit)
  const highlight = block
    ? {
        ids: [block.id],
        paths: previous ? [[previous.unit, block.id]] : [],
        step: frame.token,
        playing: true,
        speed: 5,
      }
    : null

  async function step() {
    if (!frame || pending || frame.waiting) return
    setPending(true)
    try {
      await request('/step', { token: frame.token })
    } catch (error) {
      report(error.message)
      setPending(false)
    }
  }

  useEffect(() => {
    if (frame?.token) selectMode('debug')
  }, [frame?.token])

  useEffect(() => {
    if (latest?.kind === 'test') selectMode('recording')
  }, [latest?.id])

  useEffect(() => {
    if (proof) selectMode('recording')
  }, [proof])

  useEffect(() => {
    if (mode !== 'map') run.play(false)
  }, [mode, run.play])

  useEffect(() => setPending(false), [frame?.token])
  useEffect(() => {
    if (!debugging) return
    function onKey(event) {
      if (event.key !== 'F10' || event.repeat || document.querySelector('dialog[open]')) return
      event.preventDefault()
      step()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  function openEditor() {
    const target = showFrame ? { file: frame.file, line: frame.line } : { folder: true }
    request('/open', target).catch((error) => report(error.message))
  }

  return (
    <section className="workspace">
      <div className="modes projectModes">
        <button aria-pressed={mode === 'code'} onClick={() => selectMode('code')}>
          По коду
        </button>
        <button aria-pressed={mode === 'recording'} onClick={() => selectMode('recording')}>
          Записи
        </button>
        <button aria-pressed={mode === 'map'} onClick={() => selectMode('map')}>
          Обход схемы
        </button>
        <TrialButton model={model} live={live} />
        <button aria-pressed={debugging} onClick={() => selectMode('debug')}>
          {online ? 'VS Code подключён' : 'Отладка VS Code'}
        </button>
        <i />
        <button onClick={openEditor} aria-label="Открыть в VS Code" title="Открыть в VS Code">
          <ExternalLink /> Открыть в VS Code
        </button>
      </div>
      {mode === 'code' && <CodeFlow key={live.version} model={model} live={live} report={report} />}
      {mode === 'recording' && (
        <Recording key={latest?.id} model={model} live={live} proof={proof} report={report} />
      )}
      {mode === 'map' && <Runner m={model} r={run} live={live} debug={{}} report={report} />}
      {debugging && (
        <section className="runner stepping">
          <div className="runform stepTools">
            <span className="caseName">{frame?.name || notice || 'Ожидание отладчика'}</span>
            <i />
            <button
              className="primary stepNow"
              disabled={!frame || pending || frame.waiting}
              onClick={step}
            >
              <StepForward /> Шаг
            </button>
          </div>
          <Canvas m={model} locked active={highlight} pick={() => {}} epoch={model} />
          {frame ? (
            <div className="deck liveDeck">
              <strong role="status">
                {block?.name || frame.file} · строка {frame.line}
              </strong>
              <div className="traceBody">
                <section className="statement" tabIndex={0}>
                  <button onClick={openEditor}>{frame.file}</button>
                  <code className="currentLine">
                    <em>{frame.line}</em>
                    <span>{text.split('\n')[frame.line - 1]}</span>
                  </code>
                </section>
                <Changes step={{ before: frame.before, after: frame.values }} />
              </div>
            </div>
          ) : (
            <div className="deck connectGuide">
              <h2>{online ? 'Поставьте точку остановки' : 'Подключите проект в VS Code'}</h2>
              <p>
                {online
                  ? 'Запустите приложение или тест в отладчике VS Code. На паузе здесь появятся строка и локальные переменные.'
                  : 'Откройте эту папку в VS Code. В палитре команд выберите «Контур: Подключить проект». Потребуется отладчик для языка проекта.'}
              </p>
            </div>
          )}
        </section>
      )}
    </section>
  )
}
