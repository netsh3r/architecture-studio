import React, { useLayoutEffect, useRef } from 'react'
import { explainLine } from '../code/Replay.jsx'

function wrapStyle(line) {
  const [indent] = line.match(/^[ \t]*/)
  // Ограничиваем сдвиг, чтобы при глубокой вложенности осталось место для кода.
  const spaces = indent.replaceAll('\t', '  ').length
  return { '--continuation': Math.min(spaces + 2, 10) + 'ch' }
}

export function Lines({ state, path, text, notes, Preview }) {
  const box = useRef()
  const { cursor, pin } = state
  const lines = text.split('\n')
  const number = Math.min(cursor?.line || lines.length, lines.length)
  const why = notes?.[number - 1]
  const read = (line) => pin({ path, line })
  useLayoutEffect(() => {
    const row = box.current.querySelector('[data-current]')
    if (!row) return
    const viewport = box.current
    const top = row.offsetTop - viewport.scrollTop
    if (cursor && top >= 0 && top + row.offsetHeight <= viewport.clientHeight) return
    const room = Math.max(0, viewport.clientHeight - row.offsetHeight)
    viewport.scrollTop = row.offsetTop - Math.min(room, viewport.clientHeight * 0.6)
  }, [number, path, cursor])
  function selectLine(event) {
    const row = event.target.closest('[data-line]')
    if (row && !window.getSelection()?.toString()) read(Number(row.dataset.line))
  }
  function move(event) {
    const direction = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (!direction) return
    event.preventDefault()
    const next = Math.max(1, Math.min(lines.length, number + direction))
    read(next)
    box.current
      .querySelector('[data-line="' + next + '"] button')
      ?.focus({ preventScroll: true })
  }
  return (
    <div className="codeLines">
      <pre ref={box} onKeyDown={move} onClick={selectLine}>
        <Preview text={text} lineNumber={number} explain={read} lineStyle={wrapStyle} />
      </pre>
      <div className="lineExplanation">
        <div className="row">
          <strong>
            Строка {number} · {why ? 'Codex' : 'Контур'}
          </strong>
          {cursor && <button onClick={() => pin(null)}>К текущей строке</button>}
        </div>
        <p>{why || explainLine(lines[number - 1], { name: path, module: true })}</p>
      </div>
    </div>
  )
}
