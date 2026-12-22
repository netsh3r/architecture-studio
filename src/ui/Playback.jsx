import React, { useEffect, useMemo, useState } from 'react'
import { Pause, Play, StepForward } from 'lucide-react'
import { Canvas, Tool } from './Canvas.jsx'
import { edgeKey } from '../shared/graph.mjs'
import { mockStreams } from '../diagram/mock.mjs'
import { Writing } from './code/Replay.jsx'
import { writingBlock } from '../shared/writing.mjs'
import { EntryDetails, EntryOverview } from './Entries.jsx'
import '../styles/playback.css'

export function Playback({ m, active: event, composer, children, people = [], ...props }) {
  const writing = React.useContext(Writing)
  const block = writingBlock(m.nodes, writing)
  const marker = { ids: [], writing: block, follow: !!block }
  const active = writing ? marker : event
  const routes = useMemo(() => mockStreams(m), [m])
  const [selected, select] = useState(0)
  const [step, seek] = useState(0)
  const [playing, play] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [details, inspect] = useState(false)
  const [entry, openEntry] = useState(null)
  const person = people.find(({ id }) => id === entry)
  const streams = routes.map((frames, index) => {
    const offset = Math.floor((index * frames.length) / routes.length)
    const frame = frames[(step + offset) % frames.length]
    return { frame, line: frame?.edge && edgeKey(frame.edge), color: 'var(--stream' + index + ')' }
  })
  const frame = (streams[selected] || streams[0]).frame
  const moving = !!frame && (routes.length > 1 || routes[0].length > 1)
  const edge = frame?.edge

  // Живая подсветка VS Code временно имеет приоритет над демонстрацией.
  useEffect(() => {
    if (!playing || active || !moving) return
    const timer = setInterval(() => seek((index) => index + 1), 1850)
    return () => clearInterval(timer)
  }, [playing, active, moving])

  function advance() {
    play(false)
    seek(step + 1)
  }

  const canPlay = !!frame && !writing
  const highlight = canPlay && {
    streams,
    ids: streams.map((stream) => stream.frame.node.id),
    lines: streams.map((stream) => stream.line),
    step,
    playing,
    speed: 1,
  }
  const playback = canPlay && (
    <>
      <div className="playback tools" role="group" aria-label="Мок-поток">
        <small>Мок ×{streams.length}</small>
        <Tool
          icon={playing ? Pause : Play}
          label={playing ? 'Пауза' : 'Запустить поток'}
          onClick={() => play(!playing)}
        />
        <Tool icon={StepForward} label="Шаг" onClick={advance} />
        <button
          aria-pressed={details}
          onClick={() => {
            if (!details) play(false)
            inspect(!details)
          }}
        >
          Данные
        </button>
      </div>
      {details && (
        <section className="payload tools" aria-label="Мок-данные" tabIndex={0}>
          <div className="streamChoices">
            {streams.map((stream, index) => (
              <button
                key={index}
                aria-pressed={stream.frame === frame}
                style={{ color: stream.color }}
                onClick={() => select(index)}
              >
                Поток {index + 1}
              </button>
            ))}
          </div>
          <strong>
            {edge && frame.input.handler + ' → '}
            {frame.node.name} · {edge?.label || 'Вход'}
          </strong>
          <pre>{JSON.stringify({ До: frame.input, После: frame.output }, null, 2)}</pre>
        </section>
      )}
    </>
  )
  return (
    <Canvas m={m} active={active || highlight} people={people} onPerson={openEntry} {...props}>
      {(zoom, legend) => (
        <>
          <div className="mapTools" role="group" aria-label="Управление схемой">
            {children}
            {zoom}
            {playback}
            {legend}
            {people.length > 0 && <EntryOverview people={people} open={() => openEntry('')} />}
          </div>
          {composer}
          {entry !== null && people.length > 0 && (
            <EntryDetails
              model={m}
              people={people}
              selected={person}
              close={() => openEntry(null)}
            />
          )}
        </>
      )}
    </Canvas>
  )
}
