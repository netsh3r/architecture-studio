import React, { useEffect, useRef, useState } from 'react'
import { Play, Workflow, FlaskConical, Bug, Check, X, ExternalLink, ArrowRight } from 'lucide-react'
import { request } from '../store.jsx'
import { Runner, replayRow } from './Runner.jsx'
import { outcome } from './lab.mjs'
import { useStepper, useEditorStep, EditorSwitch } from './Stepper.jsx'
const modes = [
  ['Поток и отладка', Workflow],
  ['Тесты', FlaskConical],
]
const labels = {
  status: 'HTTP-статус',
  total: 'Сумма, ₽',
  reason: 'Причина отказа',
  saved: 'Событие в SQLite',
  published: 'Подтверждение RabbitMQ',
  received: 'Получено обработчиком',
}
const value = (v) =>
  v === undefined ? '—' : typeof v === 'boolean' ? (v ? 'Да' : 'Нет') : JSON.stringify(v)
const client = () => {
  const url = '/demo/web.mjs?' + Date.now()
  return import(url)
}
export function useLab(visible, r, live) {
  const [watch, observe] = useState(false),
    last = useRef(-1)
  const [mode, show] = useState(0),
    [cases, load] = useState([]),
    [index, select] = useState(0)
  const debug = useStepper(visible, r, live, mode)
  const [results, set] = useState({}),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    generation = useRef(0)
  useEffect(() => {
    if (!visible) return
    let closed = false,
      timer
    async function poll() {
      try {
        const next = await request('/demo/tests')
        if (!closed) {
          load((old) => (JSON.stringify(next) === JSON.stringify(old) ? old : next))
          fail('')
        }
      } catch (e) {
        if (!closed) fail(e.message)
      } finally {
        if (!closed) timer = setTimeout(poll, 1200)
      }
    }
    poll()
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [visible])
  useEffect(() => {
    generation.current++
    set({})
  }, [cases, live.functions, error])
  const at = cases[index] ? index : 0,
    item = cases[at],
    result = results[at]
  useEffect(() => {
    if (
      !watch ||
      !visible ||
      mode !== 1 ||
      busy ||
      error ||
      !cases.length ||
      last.current === generation.current
    )
      return
    const t = setTimeout(() => run(true), 550)
    return () => clearTimeout(t)
  }, [watch, visible, mode, busy, error, cases, live.functions])
  async function run(all) {
    if (busy) return
    wait(true)
    const version = generation.current,
      ids = all ? cases.map((_, i) => i) : [at]
    let first
    if (all) {
      last.current = version
      set({})
    }
    for (const i of ids) {
      const { sku, qty, expect } = cases[i]
      let out
      try {
        const steps = await (await client()).submitOrder({ sku, qty }, 'web', true)
        out = outcome(steps, expect)
      } catch (e) {
        out = { issue: e.message, pass: false }
      }
      if (generation.current !== version) break
      if (!out.pass) first ??= i
      set((old) => ({ ...old, [i]: out }))
    }
    wait(false)
    if (first !== undefined) select(first)
  }
  function change(n) {
    if (n !== mode) debug.stop()
    r.play(false)
    show(n)
  }
  function inspect() {
    r.review([], item)
    show(0)
    debug.command('start', item)
  }
  return {
    mode,
    change,
    cases,
    at,
    item,
    result,
    results,
    select,
    error,
    busy,
    run,
    watch,
    observe,
    debug,
    inspect,
  }
}
export function LabSide({ lab, close }) {
  return (
    <section className="timeline">
      <h2>
        Пройдено · {Object.values(lab.results).filter((o) => o.pass).length} из {lab.cases.length}
      </h2>
      {lab.cases.map((c, i) => (
        <button
          key={i}
          aria-current={lab.at === i ? 'step' : undefined}
          onClick={() => {
            lab.select(i)
            close()
          }}
        >
          {lab.results[i] ? (
            lab.results[i].pass ? (
              <Check aria-label="Пройден" />
            ) : (
              <X className="danger" aria-label="Сбой" />
            )
          ) : (
            <em>{i + 1}</em>
          )}
          {c.title}
        </button>
      ))}
    </section>
  )
}
function Tests({ lab: l, r, report }) {
  const { item: c, result: o } = l
  return (
    <section className="labPane">
      <div className="command">
        <button className="primary" disabled={l.busy} onClick={() => l.run(false)}>
          <Play />
          Проверить
        </button>
        <button disabled={l.busy} onClick={() => l.run(true)}>
          {l.busy ? 'Проверяю…' : 'Запустить все'}
        </button>
        <label
          className="watchTests"
          title="Запускать все сценарии после изменения тестов или кода, пока открыта вкладка тестов"
        >
          <input type="checkbox" checked={l.watch} onChange={(e) => l.observe(e.target.checked)} />
          При сохранении
        </label>
        <i />
        <button onClick={() => request('/open', { id: '$tests' }).catch((e) => report(e.message))}>
          <ExternalLink />
          Тесты в VS Code
        </button>
      </div>
      <div className="testBody">
        <small>
          Входные данные ·{' '}
          <code>
            {c.sku} × {c.qty}
          </code>
        </small>
        <h2>{c.title}</h2>
        <p role="status" className={o && !o.pass ? 'danger' : 'verdict'}>
          {l.busy
            ? 'Проверяю сценарии…'
            : o
              ? o.pass
                ? 'Проверки пройдены'
                : 'Есть расхождения'
              : 'Ожидает запуска'}
        </p>
        {o?.issue && <p className="danger">{o.issue}</p>}
        <table>
          <thead>
            <tr>
              <th>Проверка</th>
              <th>Ожидание</th>
              <th>Факт</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(c.expect).map(([k, v]) => (
              <tr key={k}>
                <th scope="row">{labels[k]}</th>
                <td>{value(v)}</td>
                <td className={o?.actual && v !== o.actual[k] ? 'danger' : 'verdict'}>
                  {o?.actual && (v === o.actual[k] ? '✓ ' : '✕ ')}
                  {value(o?.actual?.[k])}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="command">
          <button disabled={l.busy || !r.ready || r.busy} onClick={l.inspect}>
            <Bug />
            Отладить
          </button>
          {o?.steps && r.ready && (
            <button
              onClick={() => {
                r.review(o.steps, c)
                l.change(0)
              }}
            >
              Открыть шаги
              <ArrowRight />
            </button>
          )}
        </div>
        <small>
          У каждого теста своя база в памяти. Сообщения проходят через временную очередь RabbitMQ.
        </small>
      </div>
    </section>
  )
}
export function Lab({ lab: l, r, m, live, go, report }) {
  const row = l.mode || l.debug.stale ? null : l.debug.run?.frame || replayRow(r.step, live)
  const link = useEditorStep(row, live.editor)
  return (
    <section className="workspace">
      <div className="modes">
        {modes.map(([title, Icon], i) => (
          <button key={title} aria-pressed={l.mode === i} onClick={() => l.change(i)}>
            <Icon />
            {title}
          </button>
        ))}
        {!l.mode && <EditorSwitch link={link} />}
        {!!l.mode && l.item && (
          <select
            aria-label="Тестовый сценарий"
            value={l.at}
            onChange={(e) => l.select(+e.target.value)}
          >
            {l.cases.map((c, i) => (
              <option value={i} key={i}>
                {l.results[i] ? (l.results[i].pass ? '✓ ' : '✕ ') : ''}
                {c.title}
              </option>
            ))}
          </select>
        )}
      </div>
      {!l.mode ? (
        <Runner r={r} m={m} go={go} live={live} debug={l.debug} report={report} />
      ) : l.error || !l.item ? (
        <p className="hint" role="status">
          {l.error || 'Читаю сценарии…'}
        </p>
      ) : (
        <Tests lab={l} r={r} report={report} />
      )}
    </section>
  )
}
