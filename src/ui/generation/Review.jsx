import React from 'react'
import { Check, CircleAlert, Save, Square } from 'lucide-react'
import { Lines } from './Lines.jsx'

export function Files({ state, plan, files, path, Preview }) {
  const { cursor, pin, work } = state
  const current = cursor?.path || path || plan.files[0].path
  const item = plan.files.find((entry) => entry.path === current)
  const file = files.find((entry) => entry.path === current)
  const rows = current === path ? work.rows : []
  const text = file?.text ?? rows.map((row) => row.code).join('\n')
  const notes = file?.notes || rows.map((row) => row.why)
  const reason = item?.reason.split('\n')[0]
  return (
    <section className="stepFiles">
      {plan.files.map((entry) => {
        const ready = files.find((entryFile) => entryFile.path === entry.path)
        const writing = entry.path === path
        const status = ready?.check || (writing ? 'Пишу код' : 'В очереди')
        return (
          <button
            key={entry.path}
            aria-pressed={current === entry.path}
            disabled={!writing && !ready}
            onClick={() => pin({ path: entry.path, line: 1 })}
          >
            <code>{entry.path}</code>
            <small>{status}</small>
          </button>
        )
      })}
      {text && <Lines {...{ state, path: current, text, notes, Preview }} />}
      {(!text || file) && <p>{file?.explanation || reason}</p>}
      <details>
        <summary>Почему эти файлы</summary>
        <p>{plan.rationale}</p>
      </details>
    </section>
  )
}

export function Report({ report }) {
  if (!report) return <p>Проверки ещё нет. Подготовьте этап заново.</p>
  const { passed, summary, issues } = report
  let title = passed ? 'Проверка пройдена' : 'Нужна доработка'
  if (report.retryable) title = 'Проверка не завершена'
  return (
    <div className="stageResult" role={passed ? 'status' : 'alert'}>
      <h3>
        {passed ? <Check /> : <CircleAlert />} {title}
      </h3>
      <p>{summary}</p>
      {issues.map((issue, index) => (
        <p key={index}>{issue}</p>
      ))}
    </div>
  )
}

export function Writing({ state, Preview }) {
  const { work, stop } = state
  const count = work.plan?.files.length
  let title = 'Определяю состав этапа…'
  const currentFile = work.plan?.files.findIndex((file) => file.path === work.path)
  if (count) title = 'Файл ' + (currentFile + 1) + ' из ' + count
  if (work.phase === 'verifying') title = 'Сверяю код с требованиями…'
  return (
    <section className="stepWriting">
      <div className="row">
        <strong role="status">{title}</strong>
        <button onClick={stop}>
          <Square /> Остановить
        </button>
      </div>
      <progress
        aria-label="Подготовлено файлов"
        value={count && work.files.length}
        max={count}
      />
      {work.plan && <Files {...work} state={state} Preview={Preview} />}
    </section>
  )
}

export function Draft({ state, draft, Preview }) {
  const { data, work, perform } = state
  const outdated = draft.version !== data.version
  return (
    <section className="stepDraft">
      <Report report={draft.report} />
      {draft.report?.retryable && !outdated && (
        <button disabled={!!work} onClick={() => perform('verify')}>
          {work?.action === 'verify' ? 'Проверяю…' : 'Повторить проверку'}
        </button>
      )}
      <small>Черновик. Файлы ещё не записаны.</small>
      <details>
        <summary>Требования {draft.document?.file}</summary>
        <p>{draft.brief}</p>
        {draft.document?.lines.map(([n, line]) => (
          <p key={n}>
            {n} · {line}
          </p>
        ))}
      </details>
      <Files plan={draft} files={draft.files} state={state} Preview={Preview} />
      <h3>Как проверить после записи</h3>
      <p>{draft.verify}</p>
      <small>
        Новые файлы появятся в kontur-generated. Существующие файлы останутся без изменений.
      </small>
      {outdated && (
        <p role="alert">Схема изменилась. Вернитесь к требованиям и повторите подготовку.</p>
      )}
      <div className="stepActions">
        <button
          className="primary"
          disabled={outdated || !!work || !draft.report?.passed}
          onClick={() => perform('apply')}
        >
          <Save /> {work?.action === 'apply' ? 'Запись…' : 'Записать этап'}
        </button>
        <button disabled={!!work} onClick={() => perform('discard')}>
          Отбросить черновик
        </button>
      </div>
    </section>
  )
}
