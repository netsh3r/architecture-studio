import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { arrange } from '../../shared/graph.mjs'
import { methodNode } from '../../diagram/walk.mjs'
import { Canvas } from '../Canvas.jsx'
import { AutoTextarea } from '../Controls.jsx'
import { Review } from '../Review.jsx'
import { SheetDialog } from '../SheetDialog.jsx'
import { useMethodSource } from '../Workspace.jsx'
import { request } from '../store.jsx'

const supported = new Set(['C#', 'JavaScript', 'TypeScript', 'TSX'])

export function TrialButton({ model, live, initial, onOpen }) {
  const [open, show] = useState(false)
  if (initial && !supported.has(live.functions.find((fn) => fn.id === initial)?.language)) {
    return <small>Пробный запрос доступен для C#, JavaScript и TypeScript.</small>
  }
  function begin() {
    onOpen?.()
    show(true)
  }
  return (
    <>
      <button type="button" onClick={begin}>
        Пробный запрос
      </button>
      {open &&
        createPortal(
          <Trial
            key={live.version}
            model={model}
            live={live}
            initial={initial}
            close={() => show(false)}
          />,
          document.body,
        )}
    </>
  )
}

function sampleInput(fn) {
  const input = Object.create(null)
  for (const raw of fn?.params?.split(',') || []) {
    const name = raw.split(/[=:]/)[0].trim().split(/\s+/).at(-1)
    if (!/^\w+$/.test(name) || /CancellationToken/.test(raw)) continue
    if (/\bbool(ean)?\b/.test(raw)) input[name] = false
    else if (/\b(number|int|long)\b/.test(raw)) input[name] = 1
    else input[name] = {}
  }
  if (input.userId || /\buserId\s*=/.test(fn?.source)) {
    input.userId = '11111111-1111-1111-1111-111111111111'
  }
  return JSON.stringify(input, null, 2)
}

function pathGraph(steps, symbols, model) {
  const calls = steps.filter((step) => step.target)
  const ids = new Set(steps.map((step) => step.id))
  for (const call of calls) ids.add(call.target)
  const nodes = [...ids]
    .map((id) => {
      const fn = symbols.get(id)
      return fn ? methodNode(fn) : model.nodes.find((node) => node.id === id)
    })
    .filter(Boolean)
  const known = new Set(nodes.map((node) => node.id))
  const edges = new Map()
  for (const { id, target, line } of calls) {
    if (id === target || !known.has(target)) continue
    edges.set(id + ':' + target, { source: id, target, label: 'стр. ' + line })
  }
  return arrange({ nodes, edges: [...edges.values()] })
}

function EntrySource({ entry, version }) {
  const source = useMethodSource(entry, version)
  if (!entry) return <p>Нет подходящих функций C#, JavaScript или TypeScript</p>
  return (
    <section className="trialSource" tabIndex={0} aria-label="Исходник точки входа">
      <strong>
        {entry.file} · {entry.line}
      </strong>
      <pre>{source}</pre>
    </section>
  )
}

function Trial({ model, live, initial, close }) {
  const symbols = useMemo(() => new Map(live.functions.map((fn) => [fn.id, fn])), [live.functions])
  const entries = useMemo(
    () =>
      live.functions
        .filter((fn) => !fn.module && fn.range && supported.has(fn.language))
        .sort((a, b) => Number(!!b.endpoint) - Number(!!a.endpoint)),
    [live.functions],
  )
  const [query, search] = useState('')
  const label = (fn) => [fn.endpoint, fn.name, fn.file].filter(Boolean).join(' · ')
  const matches = entries.filter((fn) => label(fn).toLowerCase().includes(query.toLowerCase()))
  const first = initial ? entries.find((fn) => fn.id === initial) : entries[0]
  const [entry, select] = useState(first)
  const options = matches.slice(0, 120)
  if (entry && !options.includes(entry)) options.unshift(entry)
  const [text, edit] = useState(() => sampleInput(first))
  const [result, receive] = useState(null)
  const [position, seek] = useState(0)
  const trialLog = useRef()
  React.useLayoutEffect(() => {
    trialLog.current.scrollTop = 0
  }, [position, result])
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const pending = useRef()
  useEffect(() => () => pending.current?.abort(), [])
  const step = result?.steps[position]
  const path = result?.steps.slice(0, position + 1)
  const fn = symbols.get(step?.id)
  const count = result?.steps.length
  const last = position + 1 === count

  function choose(method) {
    select(method)
    edit(sampleInput(method))
    fail('')
  }

  async function run() {
    const controller = new AbortController()
    pending.current = controller
    wait(true)
    fail('')
    try {
      const input = JSON.parse(text)
      const body = { entry: entry.id, version: live.version, input }
      const data = await request('/trial', body, controller.signal)
      seek(0)
      receive(data)
    } catch (reason) {
      fail(reason instanceof SyntaxError ? 'Проверьте синтаксис JSON.' : reason.message)
    } finally {
      wait(false)
    }
  }

  return (
    <SheetDialog title="Пробный запрос" className="analysisTour trial" close={close}>
      <div className="inspectionSplit">
        <div className="inspectionMap">
          <Review.Provider value={null}>
            {step ? (
              <Canvas
                m={pathGraph(path, symbols, model)}
                epoch={position}
                sel={step.id}
                locked
                plainLinks
                pick={(id) => {
                  const at = path.findLastIndex((item) => item.id === id)
                  if (at >= 0) seek(at)
                }}
              />
            ) : (
              <EntrySource key={entry?.id} entry={entry} version={live.version} />
            )}
          </Review.Provider>
        </div>
        <section ref={trialLog} className="inspectionLog tourLog" aria-label="Проба по исходникам">
          <p>
            Разбор по исходникам. Контур не запускает проект и не обращается к его сервисам или БД.
          </p>
          {!step ? (
            <>
              <label>
                Найти метод или маршрут
                <input
                  type="search"
                  value={query}
                  disabled={busy}
                  placeholder="Имя, файл или путь HTTP"
                  onChange={(event) => {
                    const value = event.target.value
                    search(value)
                    const match = entries.find((fn) =>
                      label(fn).toLowerCase().includes(value.toLowerCase()),
                    )
                    choose(match)
                  }}
                />
              </label>
              <label>
                Точка входа
                <select
                  disabled={busy || !matches.length}
                  value={entry?.id || ''}
                  onChange={(e) => choose(symbols.get(e.target.value))}
                >
                  {options.map((fn) => (
                    <option key={fn.id} value={fn.id}>
                      {label(fn)}
                    </option>
                  ))}
                </select>
                {matches.length > options.length && (
                  <small>
                    Показано {options.length} из {matches.length}. Уточните поиск.
                  </small>
                )}
              </label>
              {entry && (
                <pre>
                  {entry.name}({entry.params})
                </pre>
              )}
              <label>
                Мок-данные · JSON
                <AutoTextarea
                  rows={6}
                  disabled={busy}
                  maxLength={8192}
                  value={text}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
              <p>
                Задайте параметры метода. Для результата неизвестного вызова можно указать имя
                локальной переменной и её значение.
              </p>
              {error && <p role="alert">{error}</p>}
              <button className="primary" disabled={!entry || busy} onClick={run}>
                {busy ? 'Проверяю условия…' : 'Построить путь'}
              </button>
            </>
          ) : (
            <>
              <div className="tourControls">
                <button disabled={!position} onClick={() => seek(position - 1)}>
                  Назад
                </button>
                <strong>
                  {position + 1} / {count}
                </strong>
                <button className="primary" disabled={last} onClick={() => seek(position + 1)}>
                  Шаг
                </button>
              </div>
              <h2 role="status">{step.title}</h2>
              <strong>
                {fn.file} · {step.line}
              </strong>
              <pre>{step.source}</pre>
              <h3>Значения в {fn.name}</h3>
              <pre>{JSON.stringify(step.values, null, 2)}</pre>
              {last && (
                <p>{result.stop || 'Конец доступного пути. Реальный ответ не вычислялся.'}</p>
              )}
              <button onClick={() => receive(null)}>Изменить данные</button>
              <details open>
                <summary>Все шаги</summary>
                {result.steps.map((item, index) => (
                  <button
                    key={index}
                    aria-current={position === index ? 'step' : undefined}
                    onClick={() => seek(index)}
                  >
                    {index + 1} · {item.title}
                  </button>
                ))}
              </details>
            </>
          )}
        </section>
      </div>
    </SheetDialog>
  )
}
