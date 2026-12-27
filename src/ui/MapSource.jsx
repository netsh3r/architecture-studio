import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react'
import { ArrowLeft, ArrowRight, Play, Pause, SkipForward, RotateCcw } from 'lucide-react'
import { CodePreview, useSourceSnapshot } from './Workspace.jsx'
import { Tool } from './Canvas.jsx'

export function Divider({ vertical, ratio, resize }) {
  function change(value) {
    resize(Math.min(75, Math.max(25, Math.round(value))))
  }
  return (
    <div
      role="separator"
      aria-label="Размер схемы и кода"
      className="sourceDivider"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      tabIndex={0}
      aria-valuenow={ratio}
      aria-valuemin={25}
      aria-valuemax={75}
      onDoubleClick={() => change(50)}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const box = e.currentTarget.parentElement.getBoundingClientRect()
        change(
          100 *
            (vertical ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height),
        )
      }}
      onKeyDown={(e) => {
        const value = {
          ArrowLeft: ratio - 4,
          ArrowRight: ratio + 4,
          ArrowUp: ratio - 4,
          ArrowDown: ratio + 4,
          Home: 25,
          End: 75,
          Enter: 50,
        }[e.key]
        if (value !== undefined) {
          e.preventDefault()
          change(value)
        }
      }}
    />
  )
}

export function MapSource({ data, row, onDisplay }) {
  const { view, state } = data
  const result = useSourceSnapshot(view.file, view.liveVersion)
  const changed = !view.preview && view.review?.files.some((f) => f.file === view.file)
  const selected = view.nodes.find((n) => n.id === state.selection && n.delta !== 'removed')
  const line =
    row?.focusLine ||
    (!changed && !view.outdated ? selected?.source?.line || view.classLine : undefined)
  const lines = useMemo(() => result?.text?.split('\n'), [result?.text])
  if (!view.file)
    return (
      <div className="mapEmpty sourceWaiting">
        <strong>Жду сохранения кода</strong>
        <span>Здесь откроется изменённый файл. Можно выбрать его и в дереве слева.</span>
      </div>
    )
  if (!result || (row && result.version !== row.version))
    return <p className="loading">Читаю файл…</p>
  if (result.error) return <p role="alert">{result.error}</p>
  if (
    result.actual &&
    view.liveVersion &&
    result.actual !== view.liveVersion &&
    result.version === view.liveVersion
  )
    return <p className="loading">Сверяю новую версию файла…</p>
  return (
    <SourcePage
      key={JSON.stringify([view.file, line, row?.id])}
      version={result.actual}
      {...{ data, row, line, lines, onDisplay }}
    />
  )
}

function selectedLines(box) {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  if (!box.contains(range.commonAncestorContainer)) return
  function number(node) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
    return Number(element.closest('[data-line]')?.dataset.line)
  }
  const line = number(range.startContainer)
  const end = number(range.endContainer)
  if (line && end) return { line, end }
}

const size = 600
function SourcePage({ data, row, line, lines, version, onDisplay }) {
  const { view } = data
  const [page, turn] = useState(() => Math.floor(((line || 1) - 1) / size))
  const offset = Math.min(page, Math.floor((lines.length - 1) / size)) * size
  const box = useRef()
  const start = row?.added ? Math.max(offset, row.line - 1) : offset
  const end = row?.added ? Math.min(row.line - 1 + row.added, offset + size, lines.length) : offset
  const replay = end > start
  const changed = useMemo(
    () => (replay ? lines.slice(start, end).join('\n') : ''),
    [lines, start, end, replay],
  )
  const [cursor, seek] = useState(() =>
    matchMedia('(prefers-reduced-motion: reduce)').matches ? changed.length : 0,
  )
  const [paused, pause] = useState(false)
  const playing = cursor < changed.length
  const visible = changed.slice(0, cursor)
  const typed = visible.split('\n').length
  const content = data.dialog?.content
  const sameFile = content?.file === view.file && content.version === version
  const focus = sameFile ? content : undefined
  const active = focus?.line || (playing ? start + typed : line)
  const lastPage = useRef()

  // На другой странице и во время печати часть выделения может быть скрыта.
  const onPage = focus && focus.line > offset && focus.end <= offset + size
  const stillTyping = playing && focus?.line <= end && focus?.end > start
  const displayed = onPage && !stillTyping ? focus : null
  useLayoutEffect(() => {
    onDisplay(displayed)
    return () => onDisplay(null)
  }, [displayed, onDisplay])

  useEffect(() => {
    if (!playing || paused) return
    const timer = setInterval(
      () =>
        seek((old) => Math.min(changed.length, old + Math.max(1, Math.ceil(changed.length / 120)))),
      35,
    )
    return () => clearInterval(timer)
  }, [playing, paused, changed])
  useLayoutEffect(() => {
    const pre = box.current
    const hit = pre.querySelector('[data-current]')
    const initial = lastPage.current !== offset
    lastPage.current = offset
    if (!hit) {
      if (initial) pre.scrollTop = 0
      return
    }
    function revealSelection() {
      const top = hit.offsetTop - pre.scrollTop
      const last = focus && pre.querySelector('[data-line="' + focus.end + '"]')
      const bottom = (last || hit).offsetTop + (last || hit).offsetHeight - pre.scrollTop
      const fits = bottom - top <= pre.clientHeight
      if (top < 0 || top >= pre.clientHeight || (fits && bottom > pre.clientHeight))
        pre.scrollTop = hit.offsetTop - Math.max(0, (pre.clientHeight - (bottom - top)) / 3)
    }
    if (initial) pre.scrollTop = hit.offsetTop - pre.clientHeight / 3
    // В «Рядом» при изменении высоты списка удерживаем в кадре и строку метода.
    if (!focus && replay) return revealSelection()
    const observer = new ResizeObserver(revealSelection)
    observer.observe(pre)
    return () => observer.disconnect()
  }, [offset, active, focus, replay])
  const explain = React.useCallback(
    (number, last = number) => {
      pause(true)
      data.inspect('code', {
        file: view.file,
        line: number,
        end: last,
        snapshot: 'preview',
        signature: view.workingSignature,
        version: view.liveVersion,
      })
    },
    [view, data.dialog],
  )
  function explainSelection() {
    const range = selectedLines(box.current)
    if (range) explain(range.line, range.end)
  }
  function explainClick(event) {
    if (event.target.closest('button') || !window.getSelection()?.isCollapsed) return
    const line = event.target.closest('[data-line]')?.dataset.line
    if (line) explain(Number(line))
  }
  const before = useMemo(
    () =>
      replay && start > offset ? (
        <CodePreview
          text={lines.slice(offset, start).join('\n')}
          focus={focus}
          offset={offset}
          explain={explain}
        />
      ) : null,
    [lines, offset, start, explain, replay, focus],
  )
  const tail = replay ? end : offset
  const after = useMemo(
    () =>
      tail < Math.min(lines.length, offset + size) ? (
        <CodePreview
          text={lines.slice(tail, offset + size).join('\n')}
          focus={focus}
          offset={tail}
          lineNumber={replay ? undefined : line}
          explain={explain}
        />
      ) : null,
    [lines, offset, tail, line, explain, replay, focus],
  )
  return (
    <section className="projectPane mapSource" aria-label="Код файла">
      <div>
        <span title={view.file}>
          {view.file}
          {active ? ' · ' + active : ''}
          {focus?.end > active && '–' + focus.end}
        </span>
        {lines.length > size && (
          <>
            <Tool
              disabled={!offset}
              label="Предыдущие строки"
              icon={ArrowLeft}
              onClick={() => turn(offset / size - 1)}
            />
            <small>
              {offset + 1}–{Math.min(offset + size, lines.length)}
            </small>
            <Tool
              disabled={offset + size >= lines.length}
              label="Следующие строки"
              icon={ArrowRight}
              onClick={() => turn(offset / size + 1)}
            />
          </>
        )}
      </div>
      {replay && (
        <div className="sourcePlayback">
          <span>{playing ? 'Воспроизведение правки' : 'Сохранённая правка'}</span>
          <Tool
            icon={playing ? (paused ? Play : Pause) : RotateCcw}
            label={
              playing ? (paused ? 'Продолжить печать' : 'Приостановить печать') : 'Повторить печать'
            }
            onClick={() => {
              if (!playing) seek(0)
              pause(playing && !paused)
            }}
          />
          {playing && (
            <Tool
              label="Показать всю правку"
              icon={SkipForward}
              onClick={() => seek(changed.length)}
            />
          )}
        </div>
      )}
      <pre
        ref={box}
        tabIndex={0}
        data-playing={(playing && !paused) || undefined}
        onClick={explainClick}
        onPointerUp={explainSelection}
        onKeyUp={(event) => event.shiftKey && explainSelection()}
      >
        {before}
        {replay && (
          <CodePreview
            text={visible + '\n'.repeat(Math.max(0, end - start - typed))}
            offset={start}
            lineNumber={active}
            focus={focus}
            explain={explain}
            edited
          />
        )}
        {after}
      </pre>
    </section>
  )
}
