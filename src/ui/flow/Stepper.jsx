import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  Play,
  Square,
  StepForward,
  RotateCcw,
  ExternalLink,
  Monitor,
  Unplug,
} from 'lucide-react'
import { request } from '../store.jsx'
import { debugFrame, debugRows } from './lab.mjs'
export function useEditorStep(row, editor) {
  const [enabled, toggle] = useState(() => localStorage.followEditor !== 'off'),
    [ack, set] = useState(null),
    state = useRef({ trace: crypto.randomUUID(), sequence: 0 })
  const id = enabled ? row?.fn.id : undefined,
    line = id ? row.line : undefined,
    text = id ? row.code : undefined
  useEffect(() => {
    localStorage.followEditor = enabled ? 'on' : 'off'
  }, [enabled])
  React.useLayoutEffect(() => {
    const s = state.current
    if (!id && !s.sequence) return
    const sequence = ++s.sequence
    set(null)
    request('/follow', { trace: s.trace, sequence, id, line, text })
      .then((a) => {
        if (sequence === s.sequence) set(a)
      })
      .catch(() => {
        if (sequence === s.sequence) set({ error: true })
      })
  }, [id, line, text])
  useEffect(
    () => () => {
      const s = state.current
      if (s.sequence) request('/follow', { trace: s.trace, sequence: ++s.sequence }).catch(() => {})
    },
    [],
  )
  const status = ack?.error
    ? 'changed'
    : ack?.token && ack.token === editor?.token
      ? editor.status
      : null
  return { enabled, toggle, online: editor?.online, status }
}
export function useStepper(visible, r, live, mode) {
  const [run, set] = useState(null),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    ticket = useRef(0),
    session = useRef(null)
  const [points, mark] = useState(() => JSON.parse(localStorage.orderBreaks || '[]'))
  const rows = run?.rows || debugRows(live.functions),
    stale = !!run && run.source !== live.functions
  function release(s) {
    if (s?.id && !s.ended) request('/demo/debug', { id: s.id, action: 'stop' }).catch(() => {})
  }
  function stop() {
    ticket.current++
    release(session.current)
    session.current = null
    set(null)
    wait(false)
    fail('')
  }
  useEffect(() => {
    if (!visible) stop()
    return () => {
      ticket.current++
      release(session.current)
      session.current = null
    }
  }, [visible])
  function toggle(n) {
    const next = points.includes(n) ? points.filter((p) => p !== n) : [...points, n]
    mark(next)
    localStorage.orderBreaks = JSON.stringify(next)
  }
  async function command(action = 'next', fields = r.fields, keyboard = false) {
    if (busy || r.busy || !r.ready) return
    const index = ++ticket.current,
      prev = action === 'start' || run?.ended ? null : run,
      input = prev?.input || { sku: fields.sku, qty: fields.qty }
    wait(true)
    fail('')
    r.play(false)
    try {
      let box = prev?.box
      const body = { action: prev ? action : 'start', id: prev?.id, points }
      if (!prev) {
        if (live.errors.length || rows.length !== 11)
          throw Error('Проверьте код сценария и точки остановки.')
        const path = '/demo/web.mjs?' + Date.now()
        box = body.box = await (await import(path)).encryptOrder(input)
      }
      if (index !== ticket.current) return
      const atBreakpoint =
        action === 'continue' && prev && !prev.frame.paused && points.includes(prev.point)
      const result = atBreakpoint
        ? { id: prev.id, point: prev.point, locals: prev.locals, answer: prev.answer }
        : await request('/demo/debug', body)
      if (index !== ticket.current) {
        release(result)
        return
      }
      session.current = result
      if (result.problem) throw Error(result.problem)
      const frame = debugFrame(rows, prev, result, body.action, input, box)
      set({
        ...result,
        frame,
        rows,
        source: prev?.source || live.functions,
        input,
        box,
        keyboard,
        index,
        visited: [...(prev?.visited || []), ...(frame.paused ? [] : [frame.point])],
      })
    } catch (e) {
      if (index === ticket.current) {
        stop()
        fail(e.message)
      }
    } finally {
      if (index === ticket.current) wait(false)
    }
  }
  useEffect(() => {
    if (!visible || mode || !r.demo || stale) return
    const step = (e) => {
      if (e.key === 'F10' && !e.repeat && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        if (!run?.ended) command('next', r.fields, true)
      }
    }
    addEventListener('keydown', step)
    return () => removeEventListener('keydown', step)
  })
  return { run, rows, busy: busy || r.busy, error, points, toggle, command, stop, stale }
}
export function EditorSwitch({ link }) {
  const { enabled, online, status, toggle } = link,
    Icon = !online ? Unplug : status === 'shown' && enabled ? Check : Monitor
  return (
    <button
      className="editorSwitch"
      title="Автоматически показывать шаг в VS Code"
      aria-pressed={enabled}
      onClick={() => toggle(!enabled)}
    >
      <Icon />
      VS Code
      {!enabled
        ? ' · выкл.'
        : !online
          ? ' · нет связи'
          : status === 'changed'
            ? ' · проверьте файл'
            : ''}
    </button>
  )
}
export function StepRail({ debug: d }) {
  const { run, rows } = d
  return (
    <section className="stepRail">
      <h2>Точки остановки</h2>
      <small>Выберите операции и нажмите «Продолжить».</small>
      {rows.map((row) => (
        <button
          key={row.point}
          disabled={!row.point}
          aria-current={row.point === run.frame.point ? 'step' : undefined}
          aria-pressed={d.points.includes(row.point)}
          title={row.code}
          onClick={() => d.toggle(row.point)}
        >
          <span className="breakDot" />
          <span>
            {row.title}
            <small>
              {row.fn.unit}.mjs · {row.line}
            </small>
          </span>
          {run.visited.includes(row.point) && row.point !== run.frame.point && <Check />}
        </button>
      ))}
      {run.locals && (
        <details>
          <summary>Переменные перед следующей строкой</summary>
          <pre>{JSON.stringify(run.locals, null, 2)}</pre>
        </details>
      )}
    </section>
  )
}
export function StepControls({ debug: d, first = false }) {
  const run = d.run
  return (
    <>
      {!first && (
        <>
          <span className="caseName">
            {run.input.sku === 'tea' ? 'Чай' : run.input.sku === 'coffee' ? 'Кофе' : run.input.sku} ×{' '}
            {run.input.qty}
          </span>
          <i />
          <button type="button" onClick={d.stop}>
            <Square />
            Стоп
          </button>
          {!run.ended && (
            <button type="button" disabled={d.busy || d.stale} onClick={() => d.command('continue')}>
              <Play />
              Продолжить
            </button>
          )}
        </>
      )}
      <button
        className="primary stepNow"
        type="button"
        title="Выполнить один шаг · F10"
        disabled={d.busy || d.stale}
        onClick={(e) => {
          if (!first || e.currentTarget.form.reportValidity()) d.command('next', undefined, !e.detail)
        }}
      >
        {run?.ended ? (
          <>
            <RotateCcw />
            Сначала
          </>
        ) : (
          <>
            <StepForward />
            Шаг
          </>
        )}
      </button>
    </>
  )
}
export function StepPanel({ debug: d, m, report, Changes }) {
  const { run } = d,
    f = run.frame,
    next = run.rows.find((r) => r.point === run.point)
  const name = m.nodes.find((n) => n.id === f.node)?.name || f.node,
    lines = f.fn.source.split('\n'),
    at = f.line - f.fn.line
  const open = () => request('/open', { id: f.fn.id, line: f.line }).catch((e) => report(e.message))
  return (
    <div className="deck liveDeck">
      <div className="stepTitle" role="status">
        <strong>
          {name} · {f.title}
        </strong>
        <small>
          {f.paused
            ? 'До выполнения строки'
            : run.ended
              ? 'Завершено · HTTP ' + (run.answer?.status || '—')
              : next
                ? 'Далее · ' + next.title
                : ''}
        </small>
      </div>
      {(d.stale || f.issue) && (
        <small className="danger" role="alert">
          {d.stale ? 'Код изменился. Остановите прогон и начните заново.' : f.issue}
        </small>
      )}
      <div className="traceBody" key={run.index}>
        <section className="statement" tabIndex={0}>
          <button disabled={d.stale} title="Открыть строку в VS Code" onClick={open}>
            <ExternalLink />
            {f.fn.unit}.mjs:{f.line} · {f.fn.name}()
          </button>
          {lines.map(
            (s, i) =>
              i >= at - 1 &&
              i <= at + 3 &&
              !s.includes('stopBefore(') && (
                <code className={i === at ? 'currentLine' : ''} key={i}>
                  <em>{i + f.fn.line}</em>
                  <span>{s}</span>
                </code>
              ),
          )}
        </section>
        <Changes step={f} />
      </div>
    </div>
  )
}
