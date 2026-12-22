import React, { useEffect, useState } from 'react'
import { Play, Pause, SkipBack, SkipForward, RotateCcw, Braces, ChevronRight } from 'lucide-react'
import { Canvas, Tool } from '../Canvas.jsx'
import { StepControls, StepPanel } from './Stepper.jsx'
export function traceRoute(m, start, message) {
  const queue = [start],
    seen = new Set(queue),
    steps = [{ node: start, title: 'Входное сообщение', before: {}, after: { message } }]
  while (queue.length) {
    const from = queue.shift()
    for (const e of m.edges.filter((e) => e.source === from)) {
      steps.push({
        node: e.target,
        from,
        label: e.label,
        title: (e.label || 'Передача') + ' → ' + m.nodes.find((n) => n.id === e.target).name,
        before: { message },
        after: { message },
      })
      if (!seen.has(e.target)) {
        queue.push(e.target)
        seen.add(e.target)
      }
    }
  }
  return steps
}
export function useRun(m, visible, isProject = false) {
  const [steps, record] = useState([]),
    [at, seek] = useState(0),
    [playing, play] = useState(false)
  const [speed, rate] = useState(1),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const [fields, set] = useState({
    sku: 'tea',
    qty: '2',
    message: isProject ? 'Тестовое сообщение' : 'Заказ принят',
    client: 'web',
    mode: isProject ? 'route' : 'order',
  })
  const ready =
    !isProject &&
    ['web:orders', 'orders:db', 'orders:events', 'events:notify'].every((path) =>
      m?.edges.some((edge) => edge.source + ':' + edge.target === path),
    )
  const demo = ready && fields.mode === 'order',
    step = steps[at]
  useEffect(() => {
    if (!visible) play(false)
  }, [visible])
  useEffect(() => {
    play(false)
    seek(0)
    record([])
    fail('')
  }, [m])
  useEffect(() => {
    if (!playing) return
    if (at >= steps.length - 1) {
      play(false)
      return
    }
    const t = setTimeout(() => seek(at + 1), 2450 / speed)
    return () => clearTimeout(t)
  }, [playing, at, steps, speed])
  const jump = (n) => {
    play(false)
    seek(Math.min(Math.max(0, n), steps.length - 1))
  }
  async function launch(e) {
    e.preventDefault()
    if (busy) return
    wait(true)
    play(false)
    fail('')
    record([])
    seek(0)
    try {
      const path = '/demo/web.mjs?' + Date.now(),
        client = demo ? await import(path) : null
      const result = demo
        ? await client.submitOrder({ sku: fields.sku, qty: fields.qty }, 'web')
        : traceRoute(m, m.nodes.find((n) => n.id === fields.start)?.id || m.nodes[0].id, fields.message)
      record(result)
      play(true)
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  return {
    steps,
    at,
    playing,
    play,
    speed,
    rate,
    busy,
    error,
    fields,
    set,
    ready,
    demo,
    step,
    jump,
    launch,
    changeMode(mode) {
      play(false)
      seek(0)
      record([])
      fail('')
      set({ ...fields, mode })
    },
    review(steps, { sku, qty }) {
      play(false)
      seek(0)
      record(steps)
      fail('')
      set({ ...fields, sku, qty, mode: 'order' })
    },
  }
}
export function Timeline({ r, pick }) {
  return (
    <section className="timeline">
      <h2>
        {r.demo ? 'Оформление заказа' : 'Обход схемы'} · {r.steps.length || 'Старт'}
      </h2>
      {r.steps.map((s, i) => (
        <button
          key={i}
          aria-current={r.at === i ? 'step' : undefined}
          onClick={() => {
            r.jump(i)
            pick()
          }}
        >
          <em>{i + 1}</em>
          <span>{s.title}</span>
        </button>
      ))}
      {!r.steps.length && (
        <p>
          {r.demo
            ? 'Выберите товар и количество. Для отказа укажите 9 штук.'
            : 'Выберите стартовый блок и введите сообщение.'}
        </p>
      )}
      <small>
        {r.demo
          ? 'Тестовый заказ · SQLite и RabbitMQ. Уведомление остаётся на этом Mac.'
          : 'Учебный обход по стрелкам без вызова сервисов.'}
      </small>
    </section>
  )
}
export function replayRow(step, live) {
  if (!step?.fn) return null
  const fn = live.functions.find((f) => f.id === step.node + '.' + step.fn),
    lines = fn?.source.split('\n') || []
  const token =
      {
        submitOrder: step.after.status ? 'response.json' : 'encryptOrder(fields)',
        encryptOrder: 'subtle.encrypt',
        saveEvent: 'insert.run',
        respond: 'publish(event)',
        receive: 'const text',
        checkOrder: !step.before?.price
          ? '!order.price'
          : step.before.qty < 1 || !Number.isSafeInteger(step.before.qty)
            ? 'Number.isSafeInteger'
            : 'return order.qty',
      }[step.fn] || 'return ',
    at = Math.max(
      0,
      lines.findIndex((line) => line.includes(token)),
    )
  return fn ? { fn, line: fn.line + at, code: lines[at].trim(), lines, at } : null
}
export function Changes({ step, before = 'Вход', after = 'Результат' }) {
  const a = step.before || {},
    b = step.after || {},
    keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].sort(
      (x, y) => Number(a[x] === b[x]) - Number(a[y] === b[y]),
    )
  const show = (v) => {
    const s = JSON.stringify(v) ?? '—'
    return s.length > 46 ? (
      <details>
        <summary>{s.slice(0, 20)}…</summary>
        {s}
      </details>
    ) : (
      s
    )
  }
  return (
    <section className={'values ' + (step.paused ? 'incoming' : '')} tabIndex={0}>
      <div>
        <small>Поле</small>
        <small>{step.paused ? 'До выполнения' : before}</small>
        {!step.paused && <small>{after}</small>}
      </div>
      {keys.map((k) => (
        <div key={k}>
          <code>{k}</code>
          <code>{show(a[k])}</code>
          {!step.paused && <code className={a[k] !== b[k] ? 'verdict' : ''}>{show(b[k])}</code>}
        </div>
      ))}
    </section>
  )
}
function StepDetail({ step, live, go }) {
  const [code, toggle] = useState(false),
    { fn, lines, at } = replayRow(step, live) || {}
  return (
    <div className={'stepDetail ' + (code && fn ? 'sourceMode' : '') + (!fn ? ' dataOnly' : '')}>
      {fn && (
        <button className="flip" onClick={() => toggle(!code)}>
          {code ? 'Данные' : 'Код'}
        </button>
      )}
      {fn && (
        <section className="snippet" tabIndex={0}>
          <button onClick={() => go(fn.id)}>
            {fn.unit}.mjs · {fn.name}()
            <ChevronRight />
          </button>
          {lines.map(
            (s, i) =>
              i >= at - 1 &&
              i <= at + 3 && (
                <code className={i === at ? 'currentLine' : ''} key={i}>
                  <em>{fn.line + i}</em>
                  <span>{s}</span>
                </code>
              ),
          )}
        </section>
      )}
      <Changes step={step} key={step.title} />
    </div>
  )
}
export function Runner({ m, r, go, live, debug: d, report }) {
  const execution = React.useMemo(
    () =>
      r.demo
        ? {
            ...m,
            nodes: m.nodes.map((n) => (n.id === 'db' ? { ...n, tech: 'SQLite · демо' } : n)),
            edges: m.edges.map((e) =>
              e.source === 'web' && e.target === 'orders' && e.label === 'HTTPS'
                ? { ...e, label: 'HTTP · локально' }
                : e,
            ),
          }
        : m,
    [m, r.demo],
  )
  const { step, steps, at, playing, fields, speed } = r,
    end = at === steps.length - 1
  const field = (k) => ({
    value: fields[k] || '',
    onChange: (e) => r.set({ ...fields, [k]: e.target.value }),
  })
  const paths = step?.paths || (step?.from ? [[step.from, step.node]] : [])
  const active = step
    ? {
        ids: [step.node, ...paths.flat()],
        paths,
        step: at,
        label: step.label,
        playing,
        speed,
        issue: step.issue,
      }
    : null
  const f = d.run?.frame
  const highlight = React.useMemo(
    () =>
      f
        ? {
            ids: [f.node],
            paths: f.paths,
            step: d.run.index,
            playing: true,
            speed: d.run.keyboard ? 0 : 6,
            issue: f.issue,
          }
        : null,
    [d.run],
  )
  if (!m.nodes.length) return <p className="empty">Сначала добавьте компонент</p>
  return (
    <section className={'runner ' + (f ? 'stepping' : '')}>
      {f ? (
        <div className="runform stepTools">
          <StepControls debug={d} />
        </div>
      ) : (
        <form onSubmit={r.launch} className="runform">
          {r.ready && (
            <select
              aria-label="Сценарий"
              value={fields.mode}
              onChange={(e) => r.changeMode(e.target.value)}
            >
              <option value="order">Заказ</option>
              <option value="route">Обход схемы</option>
            </select>
          )}
          {r.demo ? (
            <>
              <select aria-label="Товар" {...field('sku')}>
                <option value="tea">Чай · 450 ₽</option>
                <option value="coffee">Кофе · 790 ₽</option>
              </select>
              <label>
                Шт.
                <input
                  type="number"
                  aria-label="Количество"
                  required
                  min="0"
                  max="999"
                  {...field('qty')}
                />
              </label>
            </>
          ) : (
            <>
              <select
                aria-label="Стартовый блок"
                {...field('start')}
                value={m.nodes.find((n) => n.id === fields.start)?.id || m.nodes[0].id}
                required
              >
                {m.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
              <input
                aria-label="Сообщение"
                placeholder="Пример данных"
                maxLength={128}
                required
                {...field('message')}
              />
            </>
          )}
          <i />
          <button className={r.demo ? 'playOrder' : 'primary'} disabled={d.busy}>
            <Play />
            {r.busy ? 'Запуск…' : 'Запустить'}
          </button>
          {r.demo && <StepControls first debug={d} />}
        </form>
      )}
      <Canvas
        m={execution}
        locked
        active={highlight || active}
        pick={(id) => {
          if (f) return
          const i = steps.findIndex((s) => s.node === id)
          if (i >= 0) r.jump(i)
        }}
        epoch={m}
      />
      {f ? (
        <StepPanel debug={d} m={m} report={report} Changes={Changes} />
      ) : (
        <div className="deck">
          {d.error && (
            <small className="danger" role="alert">
              {d.error}
            </small>
          )}
          {step ? (
            <>
              <div className="transport">
                <strong aria-live="polite">
                  {at + 1}/{steps.length} · {step.title}
                </strong>
                <i />
                {step.fn && (
                  <button className="jumpcode" onClick={() => go(step.node + '.' + step.fn)}>
                    <Braces />
                    {step.fn}
                  </button>
                )}
                <Tool
                  icon={SkipBack}
                  label="Назад на шаг"
                  disabled={!at}
                  onClick={() => r.jump(at - 1)}
                />
                <Tool
                  icon={end ? RotateCcw : playing ? Pause : Play}
                  label={end ? 'Повторить запись' : playing ? 'Пауза' : 'Продолжить'}
                  onClick={() => {
                    if (end) r.jump(0)
                    r.play(!playing)
                  }}
                />
                <Tool
                  icon={SkipForward}
                  label="Вперёд на шаг"
                  disabled={end}
                  onClick={() => r.jump(at + 1)}
                />
                <select aria-label="Скорость" value={speed} onChange={(e) => r.rate(+e.target.value)}>
                  {[0.5, 1, 1.5, 2].map((n) => (
                    <option value={n} key={n}>
                      {n}×
                    </option>
                  ))}
                </select>
              </div>
              <div className="track">
                {steps.map((s, i) => (
                  <button
                    aria-label={'Шаг ' + (i + 1) + ' · ' + s.title}
                    key={i}
                    className={i <= at ? 'done' : ''}
                    title={s.title}
                    onClick={() => r.jump(i)}
                  />
                ))}
              </div>
              {step.issue && (
                <small role="status" className="danger">
                  {step.issue}
                </small>
              )}
              <StepDetail step={step} live={live} go={go} />
            </>
          ) : (
            <div className="hint">
              <strong>
                {r.error ||
                  (r.busy ? 'Выполняю запрос…' : r.demo ? 'Оформление заказа' : 'Путь сообщения')}
              </strong>
              <small>
                {r.demo
                  ? '«Шаг» выполняет одну операцию в памяти и показывает её в VS Code. «Запустить» сохраняет тестовый заказ и воспроизводит весь поток.'
                  : 'Учебный обход без выполнения кода. Выберите первый блок.'}
              </small>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
