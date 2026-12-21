import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { edgeKey } from './graph.mjs'
import { SheetDialog } from './SheetDialog.jsx'
import { request } from './store.jsx'

function Materials({ report, setReport, files, choose, fail }) {
  const [loading, wait] = useState(false)
  const { samples, available } = report
  const others = available.filter((file) => !samples.some((item) => item.file === file))
  async function addDocument(file) {
    wait(true)
    fail('')
    try {
      const sample = await request('/analysis-document', { file })
      if (!sample.lines.length) throw Error('Нет подходящих строк для анализа.')
      setReport({ ...report, samples: [sample, ...samples] })
      choose([...files, file])
    } catch (error) {
      fail(error.message)
    } finally {
      wait(false)
    }
  }
  const labels = { document: 'Документ', code: 'Код', config: 'Настройки', database: 'Таблицы' }
  return (
    <details className="materials">
      <summary>Проверить фрагменты · выбрано файлов {files.length}</summary>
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
              <summary>
                {labels[kind]} · {file}
              </summary>
              <pre>{lines.map(([i, text]) => i + '  ' + text).join('\n')}</pre>
            </details>
          </div>
        )
      })}
    </details>
  )
}

export function AnalysisSheet({ model, evidence, picker, start, close, busy, failure }) {
  const [report, setReport] = useState(null)
  const [files, choose] = useState([])
  const [error, fail] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request('/analysis', {}, controller.signal)
      .then((data) => {
        choose([...new Set(data.samples.map((item) => item.file))])
        setReport(data)
      })
      .catch((reason) => {
        if (!controller.signal.aborted) fail(reason.message)
      })
    return () => controller.abort()
  }, [])
  const configs = report?.samples.filter((sample) => sample.kind === 'config')
  const environment = new Set()
  for (const { file, lines } of configs || []) {
    if (/dockerfile|compose.*ya?ml/i.test(file)) environment.add('Docker')
    const proxy = lines.some(([, text]) => /proxy_pass/.test(text))
    if (/nginx/i.test(file) || proxy) environment.add('nginx')
  }
  return createPortal(
    <SheetDialog title="Анализ проекта" className="analysisSheet" close={close}>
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
          <h3>3. Архитектура по документам и коду</h3>
          <p>Codex получит ваш запрос, текущую схему, сводку индекса и выбранные фрагменты.</p>
          <Materials report={report} setReport={setReport} files={files} choose={choose} fail={fail} />
          {!files.length && <small>Для анализа выберите хотя бы один доступный фрагмент.</small>}
          {picker}
          <h3>4. Проверка связей</h3>
          <p>Пунктиром отмечены предположения. Для остальных связей найдена операция в коде.</p>
          <Verification model={model} evidence={evidence} />
          <button
            type="button"
            className="primary"
            disabled={busy || !files.length}
            onClick={() => start({ version: report.version, files })}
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
      <summary>
        {file} · строка {line}
      </summary>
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
