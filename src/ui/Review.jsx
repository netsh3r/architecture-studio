import React, { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CircleHelp,
  Plus,
  SquareDashed,
  Waves,
  ShieldCheck,
} from 'lucide-react'
import { ArrowLeft, ChevronRight, ExternalLink, ListFilter, RotateCw, X } from 'lucide-react'
import { projectId, request } from './store.jsx'
import { assignedFunctions } from '../diagram/c4.mjs'
import { edgeKey } from '../shared/graph.mjs'
import '../styles/review.css'

export const Review = React.createContext(null)
const labels = {
  conflict: ['Расхождения', AlertTriangle],
  new: ['Обнаружено', Plus],
  unknown: ['Не определено', CircleHelp],
  planned: ['Без подтверждения', SquareDashed],
  inferred: ['Предположения', Waves],
  allowed: ['Исключения', ShieldCheck],
  confirmed: ['Утверждено вручную', ShieldCheck],
  code: ['Из кода', Check],
}
const order = Object.keys(labels)
const deviation = (row) => ['conflict', 'new', 'unknown', 'planned'].includes(row.status)

export function useAudit(live, studio, enabled = true) {
  const [data, update] = useState()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!enabled || !projectId || !live.version || !studio.version || studio.dirty) return
    const controller = new AbortController()
    fail('')
    request('/audit', {}, controller.signal)
      .then(update)
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message)
      })
    return () => controller.abort()
  }, [enabled, live.version, studio.version, studio.dirty, attempt])
  async function save(action, item, extra) {
    if (busy || studio.dirty || !data) return
    wait(true)
    fail('')
    try {
      update(await request('/audit', { token: data.token, action, key: item?.key, ...extra }))
      return true
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  const functions = useMemo(
    () => assignedFunctions(live.functions, data?.moves),
    [live.functions, data?.moves],
  )
  return { data, functions, error, busy, save, reload: () => retry(attempt + 1) }
}

function reviewIndex(rows, unit) {
  const index = new Map()
  function add(id, row) {
    if (!id) return
    if (!index.has(id)) index.set(id, new Set())
    index.get(id).add(row)
  }
  for (const row of rows) {
    add(row.unit, row)
    add(row.peer?.unit, row)
    if (row.unit === unit) add(row.part, row)
    if (row.peer && row.peer.unit === unit) add(row.peer.part, row)
    add(row.group, row)
    add(row.destination, row)
    if (row.level !== 3 || row.unit === unit) {
      for (const ref of row.refs) add(ref, row)
    }
  }
  return index
}

function keepControlKeys(event) {
  // React Flow перехватывает пробел на документе даже при фокусе в панели редактора.
  if (event.key === ' ' && event.target.closest('summary, button')) event.stopPropagation()
}

export function ReviewScope({ audit, enabled, unit, part, children, host, className }) {
  const [filter, change] = useState('')
  const [panel, show] = useState(null)
  const [selected, select] = useState('')
  const rows = audit.data?.rows || []
  const index = useMemo(() => reviewIndex(rows, unit), [rows, unit])
  useEffect(() => {
    change('')
    show(null)
    select('')
  }, [unit, part, enabled])
  const matches = (row) => (filter === 'issues' ? deviation(row) : !filter || row.status === filter)
  function lookup(id) {
    if (typeof id === 'string') return index.get(id)
    const pair = JSON.stringify([id.source, id.target])
    return index.get(edgeKey(id)) || index.get(pair)
  }
  function mark(id) {
    const list = [...(lookup(id) || [])]
    if (!list.length) return
    const issues = list.filter(deviation)
    issues.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
    const own = list.find((r) => r.refs[0] === id || (typeof id !== 'string' && r.link))
    const current = issues[0] || own || list[0]
    const dim = !!filter && !list.some(matches)
    return { current, issues, dim, list, own }
  }
  function inspect(id, row) {
    show({ id })
    select(row?.key || '')
  }
  const value = {
    ...audit,
    mark,
    filter,
    change,
    matches,
    panel,
    show,
    inspect,
    selected,
    select,
    rows,
    unit,
    part,
    lookup,
  }
  return (
    <Review.Provider value={enabled ? value : null}>
      <div ref={host} className={className} onKeyDown={keepControlKeys}>
        {children}
      </div>
    </Review.Provider>
  )
}

export function ReviewSurface({ children }) {
  if (!useContext(Review)) return children
  return (
    <>
      <ReviewBar />
      <div className="reviewStage">{children}</div>
    </>
  )
}

export function Mark({ id, inline }) {
  const audit = useContext(Review)
  const badge = audit?.mark(id)
  if (!badge) return null
  const { current, issues, dim, own } = badge
  const [title, Icon] = labels[current.status]
  const status = own && own !== current ? labels[own.status][0] + ' · ' : ''
  const hint = status + title + (issues.length ? ' · Всего отклонений ' + issues.length : '')
  return (
    <span
      className={'reviewMark nodrag nopan' + (inline ? ' inline' : '')}
      data-state={current.status}
      data-alert={issues.length > 0 || undefined}
      data-dim={dim || undefined}
      title={hint}
      onClick={(event) => {
        event.stopPropagation()
        audit.inspect(id, issues.length > 1 ? null : current)
      }}
    >
      <Icon aria-hidden />
      {issues.length > 0 && !own?.link && <b>{issues.length}</b>}
      <span className="srOnly">{hint}</span>
    </span>
  )
}

export function ReviewBar() {
  const audit = useContext(Review)
  if (!audit) return null
  const { data, error, rows, unit, part, lookup, filter, change, inspect, panel } = audit
  const scope = unit ? [...(lookup(part || unit) || [])] : rows
  let level = unit ? 3 : 2
  if (part) level = 4
  const visible = scope.filter((row) => row.level === level || deviation(row))
  const groups = Map.groupBy(visible, (row) => row.status)
  function toggle(key) {
    change(key === filter ? '' : key)
    if (key !== 'issues') inspect()
  }
  return (
    <>
      <div className="reviewBar" role="group" aria-label="Сверка архитектуры">
        {error ? (
          <button onClick={audit.reload}>
            <RotateCw /> {error} · Повторить
          </button>
        ) : !data ? (
          <small role="status">Проверяю архитектуру…</small>
        ) : (
          <>
            <button onClick={() => toggle('')} title="Открыть все результаты">
              Сверка {data.revision > 0 && '· v' + data.revision}
            </button>
            {order.map((key) => {
              const count = groups.get(key)?.length
              if (!count) return null
              const [text, Icon] = labels[key]
              return (
                <button
                  key={key}
                  data-state={key}
                  aria-pressed={filter === key}
                  onClick={() => toggle(key)}
                >
                  <Icon aria-hidden />
                  {text} <b>{count}</b>
                </button>
              )
            })}
            <i />
            <button aria-pressed={filter === 'issues'} onClick={() => toggle('issues')}>
              <ListFilter /> Только отклонения
            </button>
            <button className="approve" onClick={() => audit.show({ approve: true })}>
              <ShieldCheck /> Утвердить архитектуру
            </button>
          </>
        )}
      </div>
      {panel && data && <ReviewPanel scope={filter ? visible : scope} />}
    </>
  )
}

function ReviewList({ items }) {
  const audit = useContext(Review)
  const [query, search] = useState('')
  const [limit, more] = useState(60)
  const term = query.trim().toLowerCase()
  const found = items.filter((row) => audit.matches(row) && row.name.toLowerCase().includes(term))
  found.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
  return (
    <>
      <input
        type="search"
        aria-label="Поиск результатов"
        placeholder="Блок, связь или метод"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <small role="status">Найдено · {found.length}</small>
      {found.slice(0, limit).map((row) => {
        const [title, Icon] = labels[row.status]
        return (
          <button
            className="reviewRow"
            data-state={row.status}
            key={row.key}
            onClick={() => audit.select(row.key)}
          >
            <Icon aria-hidden />
            <span>
              <small>
                C{row.level} · {title}
              </small>
              {row.name}
            </span>
            <ChevronRight />
          </button>
        )
      })}
      {found.length > limit && <button onClick={() => more(limit + 60)}>Показать ещё</button>}
    </>
  )
}

function Assignment({ row }) {
  const { rows, busy, save } = useContext(Review)
  const [target, choose] = useState('create')
  const parts = rows.filter((item) => item.unit === row.unit && item.origin && !item.missing)
  function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    save('move', row, { target, file: form.get('file'), title: form.get('title') })
  }
  return (
    <form className="fields" onSubmit={submit}>
      <label>
        Файл
        <select name="file">
          {row.files.map((file) => (
            <option key={file}>{file}</option>
          ))}
        </select>
      </label>
      <label>
        Компонент
        <select value={target} onChange={(event) => choose(event.target.value)}>
          <option value="create">Создать компонент</option>
          <option value="auto">Определить автоматически</option>
          {parts.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {target === 'create' && (
        <input
          name="title"
          aria-label="Название компонента"
          placeholder="Название компонента"
          required
          maxLength={64}
        />
      )}
      <button className="primary" disabled={busy}>
        Применить назначение
      </button>
    </form>
  )
}

function Evidence({ proof }) {
  const [source, display] = useState()
  const [limit, more] = useState(12)
  async function read({ file, line }) {
    try {
      const { text } = await request('/source', { file })
      const first = Math.max(0, line - 3)
      const lines = text.split('\n').slice(first, line + 2)
      display({ file, line, lines, first })
    } catch (e) {
      display({ error: e.message })
    }
  }
  const places = [...new Map(proof.map((p) => [p.file + ':' + p.line, p])).values()]
  if (!places.length) return null
  return (
    <section className="proofList">
      <h3>Источники · {places.length}</h3>
      {source?.error && <p role="alert">{source.error}</p>}
      {source?.lines && (
        <div>
          <pre tabIndex={0} role="region" aria-label={source.file}>
            {source.lines.map((text, i) => (
              <span key={i} data-hit={source.first + i + 1 === source.line}>
                {source.first + i + 1} {text}
                {'\n'}
              </span>
            ))}
          </pre>
          <button
            onClick={() =>
              request('/open', { file: source.file, line: source.line }).catch((e) =>
                display({ error: e.message }),
              )
            }
          >
            <ExternalLink /> В VS Code · строка {source.line}
          </button>
        </div>
      )}
      {places.slice(0, limit).map((p) => (
        <button className="reviewRow" key={p.file + ':' + p.line} onClick={() => read(p)}>
          <span>
            <small>{p.role}</small>
            {p.file} · {p.line}
          </span>
        </button>
      ))}
      {places.length > limit && <button onClick={() => more(limit + 30)}>Ещё источники</button>}
    </section>
  )
}

function Finding({ row }) {
  const { data, save, busy } = useContext(Review)
  const [title, Icon] = labels[row.status]
  const confirmable = row.status === 'inferred'
  const acceptable = data.revision > 0 && ['new', 'conflict'].includes(row.status)
  const old = row.before?.files || []
  const files = row.missing ? [] : row.files || []
  let basis = row.unknown ? 'Не определено' : 'Из кода'
  if (row.inferred) basis = 'Предположение'
  if (row.planned) basis = 'В плане'
  if (row.missing) basis = 'Отсутствует в текущей схеме'
  const separate = row.decision || ['conflict', 'new'].includes(row.status)
  return (
    <>
      <h3 data-state={row.status}>
        <Icon /> C{row.level} · {title}
      </h3>
      <h2>{row.name}</h2>
      {separate && <small>{basis}</small>}
      {data.revision > 0 && (
        <small>
          {separate && ' · '}Сверка с v{data.revision}
        </small>
      )}
      <p>{row.reason === 'CALLS' ? 'Вызов в исходном коде' : row.reason}</p>
      {row.before && <small>Утверждено · {row.before.name}</small>}
      {old
        .filter((file) => !files.includes(file))
        .map((file) => (
          <p key={file}>Убыл · {file}</p>
        ))}
      {old.length > 0 &&
        files
          .filter((file) => !old.includes(file))
          .map((file) => <p key={file}>Добавлен · {file}</p>)}
      {row.decision === 'reject' && <p>Вы отметили ошибку распознавания.</p>}
      {row.decision === 'keep' && (
        <p>Проектное решение сохранено. Расхождение остаётся на схеме.</p>
      )}
      {row.decision === 'allow' && <p>Разрешено исключение для этой версии элемента.</p>}
      <fieldset disabled={busy} className="reviewDecisions">
        {row.decision && <button onClick={() => save('reset', row)}>Отменить решение</button>}
        {confirmable && (
          <button onClick={() => save('confirm', row)}>
            Подтвердить {row.files ? 'состав' : 'вывод'}
          </button>
        )}
        {acceptable && (
          <button className="primary" onClick={() => save('accept', row)}>
            Принять изменение
          </button>
        )}
        {acceptable && !row.decision && (
          <button onClick={() => save('keep', row)}>Оставить как спроектировано</button>
        )}
        {deviation(row) && <button onClick={() => save('allow', row)}>Разрешить исключение</button>}
        {!row.decision && !row.missing && (
          <button onClick={() => save('reject', row)}>Ошибка распознавания</button>
        )}
      </fieldset>
      {!!files.length && (
        <details>
          <summary>Изменить состав · {files.length}</summary>
          <Assignment row={row} />
        </details>
      )}
      <Evidence proof={row.proof} />
    </>
  )
}

function ReviewPanel({ scope }) {
  const audit = useContext(Review)
  const { panel, selected, show, select, busy, error, rows } = audit
  const items = panel.id ? [...(audit.lookup(panel.id) || [])] : scope
  const row = rows.find((item) => item.key === selected)
  const root = useRef()
  useEffect(() => {
    const previous = document.activeElement
    root.current.focus()
    return () => previous?.focus()
  }, [])
  async function approve() {
    if (await audit.save('approve')) show(null)
  }
  function closeOnEscape(event) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    show(null)
  }
  return (
    <section
      className="reviewPanel"
      ref={root}
      tabIndex={-1}
      aria-label="Инспектор проверки"
      onKeyDown={closeOnEscape}
    >
      <div className="row">
        {row && !panel.approve && (
          <button aria-label="Все результаты элемента" onClick={() => select('')}>
            <ArrowLeft />
          </button>
        )}
        <h2>{panel.approve ? 'Утвердить архитектуру?' : 'Проверка архитектуры'}</h2>
        <i />
        <button aria-label="Закрыть проверку" onClick={() => show(null)}>
          <X />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {panel.approve ? (
        <>
          <p>
            Сохранить текущий состав, связи и план C2–C4 как эталон всего проекта? При повторном
            анализе Контур покажет отличия от этой версии.
          </p>
          <p>
            Версия {audit.data.revision + 1} · Неопределённые обращения останутся в проверке.
            Исходные файлы не изменятся.
          </p>
          <button disabled={busy} className="primary" onClick={approve}>
            Утвердить версию
          </button>
        </>
      ) : row ? (
        <Finding key={row.key} row={row} />
      ) : (
        <ReviewList items={items} />
      )}
    </section>
  )
}
