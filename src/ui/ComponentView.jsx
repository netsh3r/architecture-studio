import React, { useContext, useMemo, useState } from 'react'
import { Eye, EyeOff, Search } from 'lucide-react'
import { Tool } from './Canvas.jsx'
import { BusDock } from './ConnectionBus.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { Writing } from './code/Replay.jsx'
import { writingBlock } from '../shared/writing.mjs'
import { withNeighbors } from '../diagram/context.mjs'

function ComponentSearch({ nodes, locate, close }) {
  const [query, search] = useState('')
  const [limit, show] = useState(40)
  const term = query.trim().toLowerCase()
  const matches = nodes.filter((node) => {
    const text = node.name + ' ' + node.description
    if (text.toLowerCase().includes(term)) return true
    return node.members.some((member) => member.file?.toLowerCase().includes(term))
  })
  return (
    <SheetDialog title="Поиск компонентов" className="symbolSearch" close={close}>
      <input
        autoFocus
        type="search"
        aria-label="Компонент или путь"
        placeholder="Компонент или путь"
        value={query}
        onChange={(event) => {
          search(event.target.value)
          show(40)
        }}
      />
      <small role="status">
        Найдено {matches.length} из {nodes.length}
      </small>
      <div className="symbolResults" key={term}>
        {matches.slice(0, limit).map((node) => (
          <button key={node.id} onClick={() => locate(node)}>
            <strong>{node.name}</strong>
            <small>{node.description}</small>
          </button>
        ))}
        {!matches.length && <p>Совпадений нет. Попробуйте часть имени или пути.</p>}
        {matches.length > limit && <button onClick={() => show(limit + 40)}>Показать ещё</button>}
      </div>
    </SheetDialog>
  )
}

export function useComponentView(model, unit, graph, preview = false) {
  const scene = useMemo(() => withNeighbors(model, unit, graph), [model, unit, graph])
  const linked = useMemo(
    () => new Set(scene.edges.flatMap((edge) => [edge.source, edge.target])),
    [scene],
  )
  const loose = graph.nodes.filter((node) => !linked.has(node.id))
  const large = graph.nodes.length >= 8
  const canFold = large && loose.length > 0 && loose.length < graph.nodes.length
  const [all, expand] = useState(null)
  const [searching, search] = useState(false)
  const [destination, focus] = useState(null)
  const bus = useContext(BusDock)
  const writing = useContext(Writing)
  const current = writingBlock(graph.nodes, writing)
  const hasPlans = loose.some((node) => node.links && !node.origin)
  const editingLoose = current && !linked.has(current)
  const full = !canFold || preview || editingLoose || (all ?? hasPlans)
  const visible = useMemo(() => {
    if (full) return scene
    const nodes = graph.nodes.filter((node) => linked.has(node.id))
    return withNeighbors(model, unit, { ...graph, nodes })
  }, [full, scene, graph, linked, model, unit])

  function locate(node) {
    bus?.select(null)
    if (!linked.has(node.id)) expand(true)
    focus({ id: node.id })
    search(false)
  }

  const tools = large && (
    <div className="tools componentTools" role="group" aria-label="Обзор компонентов">
      <Tool icon={Search} label="Поиск компонентов" onClick={() => search(true)} />
      {canFold && !preview && !editingLoose && (
        <button
          aria-pressed={full}
          aria-label={'Без связей · ' + loose.length}
          title={full ? 'Скрыть компоненты без связей' : 'Показать компоненты без связей'}
          onClick={() => {
            bus?.select(null)
            focus(null)
            expand(!full)
          }}
        >
          {full ? <Eye /> : <EyeOff />}
          <span>Без связей ·</span> {loose.length}
        </button>
      )}
      {searching && <ComponentSearch nodes={graph.nodes} locate={locate} close={() => search(false)} />}
    </div>
  )
  const found = destination && visible.nodes.some((node) => node.id === destination.id)
  return { scene, visible, tools, locate, destination: found ? destination : null }
}
