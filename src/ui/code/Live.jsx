import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, ExternalLink, Braces } from 'lucide-react'
import { projectId, request } from '../store.jsx'
import { edgeKey } from '../../shared/graph.mjs'
import { methodAt } from '../../shared/writing.mjs'
import { ReplayButton } from './Replay.jsx'
import { CodeText, useSyntax } from './CodeText.jsx'
import { useMethodSource } from '../Workspace.jsx'
export function Rail() {
  const normal = 332
  const [size, resize] = useState(Number(localStorage.railWidth) || normal)
  const [screen, width] = useState(innerWidth)
  const max = Math.min(580, Math.max(260, screen - (screen <= 1000 ? 42 : 640))),
    value = Math.min(max, Math.max(260, size))
  useEffect(() => {
    const on = () => width(innerWidth)
    addEventListener('resize', on)
    return () => removeEventListener('resize', on)
  }, [])
  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar', value + 'px')
    localStorage.railWidth = size
  }, [value, size])
  return (
    <div
      role="separator"
      aria-label="Ширина панели"
      tabIndex={0}
      aria-orientation="vertical"
      aria-valuenow={value}
      aria-valuemin={260}
      aria-valuemax={max}
      className="split"
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          resize(Math.min(max, Math.max(260, e.clientX)))
      }}
      onDoubleClick={() => resize(normal)}
      onKeyDown={(e) => {
        const target = {
          ArrowRight: value + 12,
          ArrowLeft: value - 12,
          Home: 260,
          End: max,
          Enter: normal,
        }[e.key]
        if (target) {
          e.preventDefault()
          resize(Math.min(max, Math.max(260, target)))
        }
      }}
    />
  )
}
function editedSource(functions, files, position) {
  if (!position) return
  const method = methodAt(functions, position)
  const large = method && method.end - method.line > 200
  if (large) {
    const line = Math.max(method.line, position.line - 12)
    const end = Math.min(method.end, position.line + 80)
    return { ...method, line, end }
  }
  if (method) return method
  const file = files.find((item) => item.file === position.file)
  if (!file) return

  // Импорты и объявления уровня файла могут не принадлежать ни одному методу.
  const line = Math.max(1, position.line - 6)
  return {
    ...file,
    id: '@edit:' + file.file,
    name: 'Строка ' + position.line,
    line,
    end: position.line + 35,
    calls: [],
    source: '',
  }
}

export function useLive(model, overview = false) {
  const prev = useRef(),
    [snap, update] = useState({ functions: [], errors: [] }),
    [flash, signal] = useState(null)
  useEffect(() => {
    const old = prev.current
    if (!model || !old) {
      prev.current = model
      return
    }
    const diff = (a, b) =>
      a.edges.filter((e) => !b.edges.some((other) => edgeKey(e) === edgeKey(other)))
    const plus = diff(model, old),
      minus = diff(old, model),
      changed = [...plus, ...minus]
    prev.current = model
    if (changed.length)
      signal({
        ids: changed.flatMap((e) => [e.source, e.target]),
        lines: plus.map(edgeKey),
        text:
          'Связи  +' +
          plus.length +
          '  −' +
          minus.length +
          ' · ' +
          changed[0].source +
          ' → ' +
          changed[0].target +
          ' ' +
          changed[0].label,
      })
  }, [model])
  useEffect(() => {
    let timer,
      closed = false,
      version = '',
      last = Date.now() - 2000,
      list = []
    let files = []
    let sourceModel
    let latestEdit
    let suites = []
    async function read() {
      try {
        const data = await request('/live?' + (overview ? 'overview' : version))
        if (closed) return
        if (overview) {
          update((old) =>
            old.version === data.version &&
            old.acceptedVersion === data.acceptedVersion &&
            old.focus?.at === data.focus?.at &&
            old.checkedAt === data.checkedAt &&
            !old.scanError &&
            JSON.stringify(old.editor) === JSON.stringify(data.editor)
              ? old
              : {
                  ...old,
                  editor: data.editor,
                  focus: data.focus,
                  version: data.version,
                  acceptedVersion: data.acceptedVersion,
                  checkedAt: data.checkedAt,
                  scanError: undefined,
                },
          )
          return
        }
        const next = data.functions || list
        const baseline = version && data.functions ? new Map(list.map((f) => [f.id, f])) : null
        if (data.files) files = data.files
        if (data.sourceModel) sourceModel = data.sourceModel
        if (data.suites) suites = data.suites
        const position = data.functions && data.edit
        const edited = projectId
          ? editedSource(next, files, position)
          : baseline && next.find((f) => baseline.get(f.id)?.source !== f.source)
        const hit = data.focus?.at > last ? data.focus : null,
          unit = projectId
            ? files.find((e) => e.file === hit?.file)?.unit
            : hit?.file.split('/')[1]?.slice(0, -4)
        const cursor = hit && { ...hit, unit, file: projectId ? hit.file : undefined }
        const fn = methodAt(next, cursor) || edited
        const previous = edited && baseline?.get(edited.id)
        const delta = edited
          ? [
              ...edited.calls.filter((k) => !previous?.calls.includes(k)),
              ...(previous?.calls || []).filter((k) => !edited.calls.includes(k)),
            ]
          : []
        if (edited) {
          const before = previous?.source.split('\n') || []
          const lines = edited.source.split('\n')
          const first = lines.findIndex((line, index) => line !== before[index])
          const offset = position ? position.line - edited.line : first
          const last = position ? Math.min(position.end, edited.end) : edited.end
          latestEdit = { ...edited, first: Math.max(0, offset), last, version: data.version }
        }
        if (data.functions || hit)
          update({
            files,
            sourceModel,
            latestEdit,
            suites,
            version: data.version,
            functions: next,
            errors: data.errors,
            manual: data.manual,
            focus: hit,
            fn: fn?.id,
            editor: data.editor,
          })
        else
          update((old) =>
            JSON.stringify(old.editor) === JSON.stringify(data.editor)
              ? old
              : { ...old, editor: data.editor },
          )
        if (fn || unit) {
          const text =
            (hit?.replay ? 'Follow Codex' : hit ? 'VS Code' : 'Изменён код') +
            ' · ' +
            (fn?.name || unit) +
            ':' +
            (hit?.line || fn?.line) +
            (delta.length ? ' · вызовы ' + delta.join(', ') : '')
          signal({
            ids: [fn?.unit || unit, ...delta.map((id) => id.split('.')[0])],
            fn: fn?.id,
            text,
          })
        }
        version = data.version
        list = next
        if (hit) last = hit.at
      } catch (error) {
        if (!closed && overview) update((old) => ({ ...old, scanError: error.message }))
      } finally {
        if (!closed)
          timer = setTimeout(
            read,
            overview
              ? document.hidden
                ? 3500
                : 850
              : projectId && document.visibilityState === 'visible'
                ? 280
                : 600,
          )
      }
    }
    read()
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [overview])
  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => signal(null), 5000)
    return () => clearTimeout(t)
  }, [flash])
  return { ...snap, flash }
}
export function CodeMap({ live, id, go, report, members }) {
  const all = live.functions,
    f = all.find((f) => f.id === id) || all.find((f) => f.id === 'orders.placeOrder') || all[0]
  const source = useMethodSource(f, live.version)
  const tokens = useSyntax({ ...f, source })
  if (!f) return <p className="loading">{live.errors[0] || 'Читаю функции…'}</p>
  const inside = new Set(members.map((p) => p.id))
  const functionNames = new Map(members.map((fn) => [fn.id, fn.name]))
  const parents = all.filter((p) => !inside.has(p.id) && p.calls.some((id) => inside.has(id)))
  const outgoing = new Set(members.flatMap((member) => member.calls))
  const children = all.filter(
    (p) => !inside.has(p.id) && p.id !== 'orders.stopBefore' && outgoing.has(p.id),
  )
  const branch = (label, items) => (
    <section>
      <h2>
        {label} · {items.length}
      </h2>
      {items.map((p) => (
        <button key={p.id} onClick={() => go(p.id)}>
          <code>
            {p.unit}.{p.name}()
          </code>
        </button>
      ))}
      {!items.length && <small>Нет прямых вызовов других модулей</small>}
    </section>
  )
  const open = () => request('/open', { id: f.id }).catch((e) => report(e.message))
  return (
    <section className="callmap">
      <div className="bar">
        <Braces />
        <select aria-label="Функция C4" value={f.id} onChange={(e) => go(e.target.value)}>
          {members.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · стр. {p.line}
            </option>
          ))}
        </select>
        <i />
        <ReplayButton live={live} method={f} />
        <button className="primary" onClick={open}>
          <ExternalLink />
          VS Code
        </button>
      </div>
      {live.errors.map((error) => (
        <p className="danger" key={error}>
          Последняя рабочая версия · {error}
        </p>
      ))}
      <div className="structure" role="region" aria-label="Связи функций" tabIndex={0}>
        {!!parents.length && (
          <>
            {branch('Вызывают компонент', parents)}
            <ArrowRight />
          </>
        )}
        <section className="module">
          <h2>
            {f.file?.split('/').pop() || f.unit + '.mjs'} · {f.language || 'JavaScript'}
            {live.manual && (
              <small>Схема отредактирована вручную. Вызовы показаны по исходникам.</small>
            )}
          </h2>
          {members.map((p) => (
            <button
              key={p.id}
              aria-current={p.id === f.id ? 'location' : undefined}
              data-writing={live.reader.fn?.id === p.id || undefined}
              onClick={() => go(p.id)}
            >
              <code>
                {p.name}({p.params})
              </code>
              <small>
                стр. {p.line}
                {p.calls
                  .filter((k) => inside.has(k))
                  .map((k) => ' → ' + functionNames.get(k) + '()')
                  .join('')}
              </small>
            </button>
          ))}
        </section>
        {!!children.length && (
          <>
            <ArrowRight />
            {branch('Зависимости', children)}
          </>
        )}
      </div>
      <div className="codepath">
        <code>
          {f.file || 'scenario/' + f.unit + '.mjs'} · {f.line}–{f.end}
        </code>
        <small>
          {live.fn === f.id && live.focus
            ? live.focus.replay
              ? 'Печатает Codex'
              : 'Курсор VS Code'
            : 'C4 · Код'}
        </small>
      </div>
      <pre className="sourcePalette" tabIndex={0}>
        {source.split('\n').map((line, i) => (
          <div
            key={i}
            className={live.fn === f.id && live.focus?.line === f.line + i ? 'currentLine' : ''}
          >
            <b>{f.line + i}</b>
            <CodeText text={line} tokens={tokens?.[i]} />
          </div>
        ))}
      </pre>
    </section>
  )
}
