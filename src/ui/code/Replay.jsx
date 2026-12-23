import React, { useEffect, useRef, useState } from 'react'
import {
  Braces,
  ChevronDown,
  FileCode2,
  Keyboard,
  Maximize2,
  Minimize2,
  PanelRight,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipForward,
  X,
} from 'lucide-react'
import { CodeText, useSyntax } from './CodeText.jsx'
import { projectId, request } from '../store.jsx'
import { lineMeaning } from '../../shared/change-meaning.mjs'

export const Writing = React.createContext(null)

export function explainLine(text, fn) {
  const code = text.trim()
  if (fn.module && fn.language === 'Markdown') {
    return 'Документ ' + fn.name + ' · для этой строки нет отдельного пояснения.'
  }
  if (!code) return 'Пустая строка разделяет части метода.'
  const state = code.match(/^const \[(\w+),\s*(\w+)\]\s*=\s*useState\((.*)\)/)
  if (state)
    return `Начальное значение ${state[1]} — ${state[3] || 'undefined'}. Его меняет ${state[2]}().`
  const handler = code.match(/onClick=\{\(\)\s*=>\s*([\w.]+\([^)]*\))\}/)
  if (handler) return 'При нажатии вызывает ' + handler[1] + '.'
  const meaning = lineMeaning(code, fn.language, fn.continuation)
  if (meaning) return meaning
  const declaration = code.match(/\b(?:function|def|func|fn)\s+(\w+)/)
  if (declaration) return 'Объявляет функцию ' + declaration[1] + '.'
  const variable = code.match(/^(?:const|let|var|final)\s+(\w+)\s*=\s*([^;]+);?$/)
  if (variable && variable[2].length < 120 && !/[({[]$/.test(variable[2]))
    return 'В ' + variable[1] + ' сохраняется значение ' + variable[2] + '.'
  if (/^if\b/.test(code)) return 'Проверяет условие и выбирает следующую ветку.'
  if (/^return\b/.test(code)) return 'Завершает вызов и передаёт результат вызывающему коду.'
  if (/\bawait\b/.test(code)) return 'Ожидает завершения асинхронной операции.'
  if (/^(for|while)\b/.test(code)) return 'Начинает цикл обработки данных.'
  if (/^(import|from|using)\b/.test(code)) return 'Подключает зависимость модуля.'
  if (code.includes('onClick=')) return 'Назначает действие при нажатии.'
  if (/^<\w/.test(code)) return 'Описывает элемент интерфейса и его свойства.'
  if (/^[})\];,]+$/.test(code)) return 'Завершает вложенный блок или выражение.'
  if (fn.module) return 'Файл ' + fn.name + ' · для этой строки нет отдельного пояснения.'
  const call = code.match(/^([\w.]+)\(/)
  if (call) return 'Вызывает ' + call[1] + '() из ' + fn.name + '().'
  return 'Часть метода ' + fn.name + '(). Для этой строки нет отдельного пояснения.'
}

function ReadingNote({ notes, number, text, fn, changed }) {
  const note =
    notes[changed] ||
    notes[number] ||
    Object.entries(notes).find(([line]) => Number(line) >= fn.line && Number(line) <= fn.end)?.[1]
  return (
    <section className="readingNote" tabIndex={0} aria-label="Пояснения к коду">
      {note && (
        <div>
          <small>Follow Codex · правка файла</small>
          <h3>{note.title}</h3>
          <p>{note.what}</p>
          <p>{note.why}</p>
          {note.goal && note.goal !== note.why && (
            <p>
              <b>Цель.</b> {note.goal}
            </p>
          )}
        </div>
      )}
      <div>
        <strong>Строка {number} · Контур</strong>
        <p>{explainLine(text, fn)}</p>
      </div>
    </section>
  )
}

function CodeTyping({ fn, source, notes, first, reader, owner, locate }) {
  const followLabel = reader.following ? 'Закрепить этот метод' : 'Следить за изменениями'
  const automatic = reader.waiting ? 'Жду правку' : 'Слежу'
  const followText = reader.following ? automatic : 'Закреплено'
  const tokens = useSyntax({ file: fn.file, language: fn.language, source })
  const { hints, setHints, speed, setSpeed } = reader
  const lines = source.split('\n')
  const start = first ? lines.slice(0, first).join('\n').length + 1 : 0
  const lastLine = reader.editing ? fn.last : fn.end
  const last = Math.min(lines.length - 1, lastLine - fn.line)
  const finish = lines.slice(0, last + 1).join('\n').length
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const immediate = reduced || reader.waiting
  const [offset, move] = useState(immediate ? source.length : start)
  const [running, play] = useState(true)
  const [selected, select] = useState(null)
  const region = useRef()
  const done = offset >= finish
  const visible = done ? lines : source.slice(0, offset).split('\n')
  const active = selected ?? (done ? last : visible.length - 1)

  useEffect(() => {
    if (!running || done) return
    const timer = setInterval(() => {
      move((at) => Math.min(finish, at + 3 * speed))
    }, 36)
    return () => clearInterval(timer)
  }, [running, done, speed, finish])

  useEffect(() => {
    const row = region.current.querySelector('[aria-current]')
    row?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function navigateLines(event) {
    const direction = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (!direction || event.metaKey || event.altKey || event.ctrlKey) return
    event.preventDefault()
    const index = Number(event.target.dataset.index)
    if (!Number.isInteger(index)) return
    const next = Math.max(0, Math.min(visible.length - 1, index + direction))
    region.current.children[next].click()
    region.current.children[next].focus()
  }

  function toggle() {
    select(null)
    if (done) {
      move(start)
      play(true)
    } else play(!running)
  }

  const action = running ? 'Пауза' : 'Продолжить'
  const Icon = running ? Pause : Play
  const playLabel = done ? 'Повторить' : action
  return (
    <div className={hints ? 'typing' : 'typing codeOnly'}>
      <div className="typingControls">
        <button
          className="followMode"
          aria-label={followText + ' · ' + followLabel}
          aria-pressed={reader.following}
          title={followLabel}
          onClick={() => reader.start(reader.following ? fn : null)}
        >
          <Radio /> <span>{followText}</span>
        </button>
        <button onClick={toggle} aria-label={playLabel} title={playLabel}>
          {done ? <RotateCcw /> : <Icon />}
          <span>{playLabel}</span>
        </button>
        <button
          onClick={() => move(source.length)}
          disabled={done}
          aria-label="Весь код"
          title="Весь код"
        >
          <SkipForward /> <span>Весь код</span>
        </button>
        <select
          aria-label="Скорость печати"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
        >
          {[1, 2, 4].map((rate) => (
            <option key={rate} value={rate}>
              {rate}×
            </option>
          ))}
        </select>
        <button
          aria-label="Пояснения"
          aria-pressed={hints}
          title="Пояснения"
          onClick={() => setHints(!hints)}
        >
          <PanelRight />
        </button>
      </div>
      <div
        className="typingLines sourcePalette"
        data-playing={running && !done}
        ref={region}
        onKeyDown={navigateLines}
      >
        {visible.map((line, index) => (
          <button
            key={index}
            data-index={index}
            tabIndex={index === active ? 0 : -1}
            aria-current={index === active ? 'location' : undefined}
            onClick={() => {
              play(false)
              select(index)
            }}
          >
            <small>{fn.line + index}</small>
            <code>
              <span
                className="indentGuides"
                style={{ width: line.match(/^ */)[0].length + 'ch' }}
              />
              <CodeText text={line} tokens={tokens?.[index]} />
            </code>
          </button>
        ))}
      </div>
      {hints && (
        <ReadingNote
          notes={notes}
          changed={reader.editing && selected === null ? fn.line + first : null}
          number={fn.line + active}
          text={lines[active]}
          fn={fn}
        />
      )}
      <div className="readerStatus">
        {owner ? (
          <button onClick={locate} title="Показать блок на схеме">
            {owner.name}
          </button>
        ) : (
          <span>Нет привязки к схеме</span>
        )}
        <span>
          Стр. {fn.line + active}, стлб. {visible[active].length + 1}
        </span>
        <span>{fn.language || 'JavaScript'}</span>
      </div>
    </div>
  )
}

function CodeReader({ fn, first, reader, owner, locate }) {
  const [data, setData] = useState(null)
  useEffect(() => {
    if (!projectId || !fn.file) return setData({ source: fn.source, notes: {} })
    const controller = new AbortController()
    let timer
    async function read() {
      try {
        const body = { file: fn.file, explain: true }
        const { text, notes } = await request('/source', body, controller.signal)
        const source = text
          .split(/\r?\n/)
          .slice(fn.line - 1, fn.end)
          .join('\n')
        setData((current) => ({
          source: current?.source || source || fn.source,
          notes: notes || {},
        }))
      } catch {
        if (controller.signal.aborted) return
        setData((current) => current || { source: fn.source, notes: {} })
      }
    }
    read().then(() => {
      if (!reader.editing || controller.signal.aborted) return
      timer = setTimeout(read, 1800)
    })
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [fn.file, fn.line, fn.end, fn.source, reader.editing])
  if (!data) return <p>Открываю исходник…</p>
  return (
    <CodeTyping fn={fn} first={first} reader={reader} owner={owner} locate={locate} {...data} />
  )
}

export function useReader(live, onStart) {
  const [hints, setHints] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [open, show] = useState(false)
  const [expanded, expand] = useState(false)
  const [chosen, choose] = useState(null)
  const latest = live.latestEdit
  const cursor = live.functions.find((item) => item.id === live.fn)
  const following = !chosen
  const exact =
    chosen &&
    live.functions.find((item) => item.id === chosen.id && item.typeName === chosen.typeName)
  const pinned =
    exact ||
    (chosen &&
      live.functions.find((item) => {
        const sameFile = item.file === chosen.file && item.unit === chosen.unit
        const sameClass = item.typeName === chosen.typeName
        return sameFile && sameClass && item.name === chosen.name && item.params === chosen.params
      }))
  const current = (live.focus?.replay && cursor) || latest || cursor || live.functions[0]
  const fn = open && (pinned || chosen || current)
  const editing = following && latest && fn === latest
  const first = editing ? latest.first : 0
  const waiting = following && !latest && !cursor
  const writing = fn && !waiting && { ...fn, atLine: fn.line + first }

  function start(method) {
    onStart?.()
    choose(method || null)
    show(true)
  }

  function close() {
    expand(false)
    show(false)
  }

  const settings = { hints, setHints, speed, setSpeed, waiting }
  return { ...settings, fn, writing, following, first, expanded, expand, start, close, editing }
}

export function ReplayButton({ live, method, className, onOpen }) {
  if (!live.functions.length || (live.reader.fn && !method)) return null
  function open() {
    live.reader.start(method)
    onOpen?.()
  }
  return (
    <button className={className} aria-label="Печать кода" title="Печать кода" onClick={open}>
      <Keyboard /> <span>Печать кода</span>
    </button>
  )
}

export function ReaderDock({ live, owner, locate }) {
  const { fn, first, following, expanded, expand, start, close, editing } = live.reader
  const methods = [...live.functions]
  if (!methods.some((item) => item.id === fn.id)) methods.unshift(fn)
  const version = editing ? fn.version : String(live.reader.waiting) + fn.source
  const file = fn.file || 'scenario/' + fn.unit + '.mjs'
  const sizeLabel = expanded ? 'Вернуть размер' : 'На весь экран'
  const heading = (
    <>
      <div className="sourceTab" title={file}>
        <FileCode2 />
        <span>{file.split('/').pop()}</span>
      </div>
      <label className="methodPicker">
        <Braces />
        <span>{[fn.typeName, fn.name].filter(Boolean).join('.')}</span>
        <ChevronDown />
        <select
          aria-label="Метод для печати"
          value={following ? '' : fn.id}
          onChange={(e) => start(methods.find((method) => method.id === e.target.value))}
        >
          <option value="">Следить за изменениями</option>
          {methods.map((item) => (
            <option key={item.id} value={item.id}>
              {item.file || item.unit} · {[item.typeName, item.name].filter(Boolean).join('.')} ·{' '}
              {item.line}
            </option>
          ))}
        </select>
      </label>
      <button aria-label={sizeLabel} title={sizeLabel} onClick={() => expand(!expanded)}>
        {expanded ? <Minimize2 /> : <Maximize2 />}
      </button>
    </>
  )
  return (
    <section
      className={expanded ? 'codeWindow dock expanded' : 'codeWindow dock'}
      aria-label="Печать кода"
    >
      <div className="dialogBody">
        <div className="row">
          {heading}
          <button aria-label="Закрыть панель кода" title="Закрыть панель кода" onClick={close}>
            <X />
          </button>
        </div>
        <CodeReader
          key={fn.id + ':' + version}
          fn={fn}
          first={first}
          reader={live.reader}
          owner={owner}
          locate={locate}
        />
      </div>
    </section>
  )
}
