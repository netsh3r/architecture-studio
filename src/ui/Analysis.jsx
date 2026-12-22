import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { edgeKey } from '../shared/graph.mjs'
import { SheetDialog } from './SheetDialog.jsx'
import { LiveReview } from './LiveReview.jsx'
import { AutoTextarea, FileSummary } from './Controls.jsx'
import { request } from './store.jsx'

function Materials({ report, setReport, files, choose, fail }) {
  const [loading, wait] = useState(false)
  const pending = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])
  const { samples, available } = report
  const others = available.filter((file) => !samples.some((item) => item.file === file))
  async function addDocument(file) {
    const controller = new AbortController()
    pending.current = controller
    wait(true)
    fail('')
    try {
      const sample = await request('/analysis-document', { file }, controller.signal)
      if (controller.signal.aborted) return
      if (!sample.lines.length) throw Error('Нет подходящих строк для анализа.')
      setReport({ ...report, samples: [sample, ...samples] })
      choose((current) => [...new Set([...current, file])])
    } catch (error) {
      if (!controller.signal.aborted) fail(error.message)
    } finally {
      wait(false)
    }
  }
  const labels = { document: 'Документ', code: 'Код', config: 'Настройки', database: 'Таблицы' }
  return (
    <details className="materials">
      <summary>Проверить фрагменты · выбрано файлов {files.length}</summary>
      <button type="button" onClick={() => choose([])}>
        Снять выбор
      </button>
      <button type="button" onClick={() => choose(samples.map(({ file }) => file))}>
        Выбрать все
      </button>
      {!!others.length && (
        <select
          aria-label="Добавить документ"
          value=""
          disabled={loading}
          onChange={(event) => addDocument(event.target.value)}
        >
          <option value="" disabled>
            Добавить документ из проекта…
          </option>
          {others.map((file) => (
            <option key={file}>{file}</option>
          ))}
        </select>
      )}
      {samples.map(({ file, kind, lines }) => {
        const checked = files.includes(file)
        return (
          <div key={kind + file}>
            <input
              type="checkbox"
              aria-label={'Передать файл ' + file}
              checked={checked}
              onChange={() => choose(checked ? files.filter((f) => f !== file) : [...files, file])}
            />
            <details>
              <FileSummary file={file} meta={labels[kind]} />
              <pre>{lines.map(([i, text]) => i + '  ' + text).join('\n')}</pre>
            </details>
          </div>
        )
      })}
    </details>
  )
}

export function AnalysisSheet({
  model,
  engine,
  effort,
  evidence,
  picker,
  start,
  close,
  busy,
  failure,
  initialFocus,
}) {
  const [report, setReport] = useState(null)
  const [live, setLive] = useState('')
  const [recent, remember] = useState(null)
  const [files, choose] = useState([])
  const [error, fail] = useState('')
  const [question, setQuestion] = useState(initialFocus)
  const [filter, selectFocus] = useState({ focus: initialFocus })
  useEffect(() => {
    const controller = new AbortController()
    request('/analysis', filter, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        choose([...new Set(data.samples.map((item) => item.file))])
        setReport(data)
        request('/inspection', {}, controller.signal)
          .then((last) => remember(last?.version === data.version ? last.readings : null))
          .catch(() => {})
      })
      .catch((reason) => {
        if (!controller.signal.aborted) fail(reason.message)
      })
    return () => controller.abort()
  }, [filter])
  function prepare(event) {
    event.preventDefault()
    fail('')
    setReport(null)
    selectFocus({ focus: question.trim() })
  }
  const configs = report?.samples.filter((sample) => sample.kind === 'config')
  const environment = new Set()
  for (const { file, lines } of configs || []) {
    if (/dockerfile|compose.*ya?ml/i.test(file)) environment.add('Docker')
    const proxy = lines.some(([, text]) => /proxy_pass/.test(text))
    if (/nginx/i.test(file) || proxy) environment.add('nginx')
  }
  if (live && report) {
    return createPortal(
      <LiveReview
        SourceLine={SourceLine}
        model={model}
        report={report}
        files={files}
        engine={engine}
        effort={effort}
        saved={live === 'saved' ? recent : null}
        remember={remember}
        close={close}
      />,
      document.querySelector('.app'),
    )
  }
  return createPortal(
    <SheetDialog title="Анализ проекта" className="analysisSheet" close={close}>
      {recent && report && (
        <button type="button" onClick={() => setLive('saved')}>
          Последний разбор · {recent.length}
        </button>
      )}
      <form className="fields analysisFocus" onSubmit={prepare}>
        <label>
          Какой процесс разобрать
          <AutoTextarea
            rows={2}
            maxLength={4000}
            value={question}
            disabled={busy}
            onChange={(event) => setQuestion(event.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={busy || (!error && !failure && question.trim() === filter.focus)}
        >
          Подобрать фрагменты
        </button>
      </form>
      {!report && !error && <p role="status">Проверяю файлы и связи…</p>}
      {report && (
        <>
          <h3>1. Индекс проекта</h3>
          <p>
            Файлов {report.files} · Функций {report.functions} · Вызовов {report.calls}
            {!!report.errors && ' · Есть ошибки индексации'}
          </p>
          <h3>2. Инфраструктура</h3>
          <p>
            {environment.size > 0 && [...environment].join(' · ') + ' · '}
            Конфигураций в выборке {configs.length} · Таблиц в SQL {report.tables}
          </p>
          <h3>3. Карта и сценарии по коду и документам</h3>
          <p>Codex получит ваш запрос, обзор схемы, сводку индекса и выбранные фрагменты.</p>
          <Materials
            report={report}
            setReport={setReport}
            files={files}
            choose={choose}
            fail={fail}
          />
          {!files.length && <small>Для анализа выберите хотя бы один доступный фрагмент.</small>}
          {picker}
          <button
            type="button"
            className="primary"
            disabled={busy || !files.length || report.focus !== question.trim()}
            onClick={() => setLive('new')}
          >
            Разобрать вживую · запросов {Math.ceil(files.length / 3)}
          </button>
          <small>
            До трёх файлов за запрос. Codex получит выбранные строки, задачу и названия связанных
            операций.
          </small>
          <h3>4. Проверка связей</h3>
          <p>Пунктиром отмечены предположения. Для остальных связей найдена операция в коде.</p>
          <Verification model={model} evidence={evidence} />
          <button
            type="button"
            className="primary"
            disabled={busy || !files.length || report.focus !== question.trim()}
            onClick={() => start({ version: report.version, files, focus: report.focus })}
          >
            {busy ? 'Codex анализирует проект…' : 'Предложить архитектуру'}
          </button>
        </>
      )}
      {(error || failure) && <p role="alert">{error || failure}</p>}
    </SheetDialog>,
    document.body,
  )
}

export function SourceLine({ file, line }) {
  const [excerpt, show] = useState('')
  async function read(event) {
    if (!event.currentTarget.open || excerpt) return
    try {
      const { text } = await request('/source', { file })
      const value = text.split('\n')[line - 1]
      show(value?.trim() || 'Строка изменилась. Обновите анализ.')
    } catch (error) {
      show(error.message)
    }
  }
  return (
    <details className="sourceLine" onToggle={read}>
      <FileSummary file={file} meta={'Строка ' + line} />
      <pre>{excerpt || 'Читаю файл…'}</pre>
    </details>
  )
}

export function Verification({ model, evidence }) {
  if (!evidence) return null
  const names = new Map(model.nodes.map((node) => [node.id, node.name]))
  const known = model.edges.filter((edge) => evidence.has(edgeKey(edge)))
  const assumed = model.edges.filter((edge) => !evidence.has(edgeKey(edge)))
  const sourced = model.nodes.filter((node) => node.sources?.length)
  return (
    <div className="verification">
      {Object.entries({ Предположения: assumed, 'Найдены в коде': known }).map(([name, edges]) => (
        <details key={name}>
          <summary>
            {name} · {edges.length}
          </summary>
          {edges.map((edge) => {
            const key = edgeKey(edge)
            return (
              <section key={key}>
                <strong>
                  {names.get(edge.source)} → {names.get(edge.target)}
                </strong>
                <div>{edge.label || 'Без подписи'}</div>
                {evidence.has(key) && <SourceLine {...evidence.get(key)} />}
              </section>
            )
          })}
        </details>
      ))}
      {!!sourced.length && (
        <details>
          <summary>Блоки с документацией · {sourced.length}</summary>
          {sourced.map((node) => (
            <section key={node.id}>
              <strong>{node.name}</strong>
              {node.sources.map((ref) => (
                <SourceLine key={ref.file + ':' + ref.line} {...ref} />
              ))}
            </section>
          ))}
        </details>
      )}
    </div>
  )
}
