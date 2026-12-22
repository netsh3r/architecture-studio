import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { edgeKey, operationEvidence } from '../shared/graph.mjs'
import { architectureView } from '../diagram/c4.mjs'
import '../styles/assembly.css'

export function sequence(model, functions, readings = []) {
  const nodes = new Map(model.nodes.map((node) => [node.id, node]))
  const groups = Map.groupBy(functions, (fn) => fn.unit)
  const owners = new Map(functions.map((fn) => [fn.file, fn.unit]))
  const explanations = Map.groupBy(readings, (reading) => owners.get(reading.file))
  const proof = operationEvidence(functions)
  const clients = model.nodes.filter((node) => ['client', 'mobile', 'native'].includes(node.kind))
  const queue = clients.map((node) => node.id)
  const visited = new Set()
  const pending = new Set(model.edges)
  const steps = []
  while (visited.size < nodes.size) {
    const id = queue.shift() || model.nodes.find((node) => !visited.has(node.id)).id
    if (visited.has(id) || !nodes.has(id)) continue
    visited.add(id)
    const symbols = groups.get(id) || []
    const main = symbols.find((fn) => /(^|\/)(main|program|app|server|index)\./i.test(fn.file))
    const entry = main || symbols.find((fn) => fn.operations?.length) || symbols[0]
    const scene = architectureView(model, functions, 3, id)
    const roles = scene.nodes.filter((node) => node.inside)
    const labels = roles.slice(0, 3).map((part) => part.name)
    const parts = labels.join(' · ') + (roles.length > 3 ? ' и ещё ' + (roles.length - 3) : '')
    const names = symbols.filter((fn) => fn.file === entry?.file && !fn.module).slice(0, 3)
    const declarations = names.map((fn) => fn.name).join(', ')
    const detail = declarations ? 'Определяет ' + declarations : nodes.get(id).description
    steps.push({ id, title: nodes.get(id).name, file: entry?.file, detail, parts })
    for (const reading of explanations.get(id) || []) {
      steps.push({ ...reading, id, title: 'Пояснение Codex · строка ' + reading.line })
    }
    for (const edge of pending) {
      if (edge.source === id) queue.push(edge.target)
      if (!visited.has(edge.source) || !visited.has(edge.target)) continue
      pending.delete(edge)
      const key = edgeKey(edge)
      const location = proof.get(key)
      const title = nodes.get(edge.source).name + ' → ' + nodes.get(edge.target).name
      const detail = location
        ? edge.label + ' · строка ' + location.line
        : edge.label + ' · связь из модели'
      steps.push({ id: key, title, detail, file: location?.file })
    }
  }
  for (const reading of readings.filter((item) => !nodes.has(owners.get(item.file)))) {
    steps.push({ ...reading, title: 'Пояснение Codex · строка ' + reading.line })
  }
  steps.push({
    title: 'Схема собрана',
    detail: 'Блоков ' + nodes.size + ' · связей ' + model.edges.length,
  })
  return steps
}

export function useAssembly(model, live, initial) {
  const [job, start] = useState(initial)
  const [index, seek] = useState(0)
  const [paused, pause] = useState(false)
  const [speed, setSpeed] = useState(Number(localStorage.buildSpeed) || 1)
  const steps = useMemo(() => {
    if (!job?.play || !model || !live.version) return []
    return sequence(model, live.functions, job.readings)
  }, [job, model, live.functions, live.version])
  const last = index >= steps.length - 1
  function finish() {
    start(null)
    seek(0)
    pause(false)
  }
  useEffect(() => {
    if (!job?.play || steps.length) return
    const timer = setTimeout(finish, 30000)
    return () => clearTimeout(timer)
  }, [job, steps.length])
  useEffect(() => {
    if (!steps.length || paused) return
    const duration = steps[index]?.detail?.length > 65 ? 3200 : 1250
    const timer = setTimeout(() => {
      if (last) finish()
      else seek(index + 1)
    }, duration / speed)
    return () => clearTimeout(timer)
  }, [index, last, steps, paused, speed])
  function move(delta) {
    pause(true)
    seek(Math.max(0, Math.min(steps.length - 1, index + delta)))
  }
  function tempo(value) {
    setSpeed(Number(value))
    localStorage.buildSpeed = value
  }
  const visible = new Set(steps.slice(0, index + 1).map((step) => step.id))
  return { job, start, steps, index, visible, paused, pause, last, speed, move, tempo, finish }
}

export function Assembly({ player }) {
  const { job, steps, index, paused, pause, move, speed, tempo, last } = player
  const ref = useRef()
  const step = steps[index] || job
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    function align() {
      const box = document.querySelector('.sheet')?.getBoundingClientRect()
      if (!box) return
      dialog.style.width = Math.min(780, box.width - 16) + 'px'
      dialog.style.left = box.left + (box.width - dialog.offsetWidth) / 2 + 'px'
      dialog.style.top = box.top + 8 + 'px'
    }
    align()
    window.addEventListener('resize', align)
    return () => {
      window.removeEventListener('resize', align)
      dialog.close()
    }
  }, [])
  function stop(event) {
    event.preventDefault()
    job.controller?.abort()
    player.finish()
  }
  return (
    <dialog className="assembly" ref={ref} aria-label="Сборка архитектуры" onCancel={stop}>
      <div role="status">
        <strong>{step.title || 'Собираю архитектуру'}</strong>
        {step.parts && <small>Компоненты C3 · {step.parts}</small>}
        {step.file && <small>{step.file}</small>}
        <span>{step.detail}</span>
      </div>
      <div className="row">
        {steps.length > 0 && (
          <>
            <small>
              {index + 1} / {steps.length}
            </small>
            <button disabled={!index} aria-label="Предыдущий шаг" onClick={() => move(-1)}>
              <SkipBack />
            </button>
            <button
              className="primary"
              aria-label={paused ? 'Продолжить' : 'Пауза'}
              onClick={() => pause(!paused)}
            >
              {paused ? <Play /> : <Pause />}
            </button>
            <button disabled={last} aria-label="Следующий шаг" onClick={() => move(1)}>
              <SkipForward />
            </button>
            <select
              aria-label="Скорость сборки"
              value={speed}
              onChange={(event) => tempo(event.target.value)}
            >
              {[0.5, 1, 1.5, 2, 4].map((rate) => (
                <option key={rate} value={rate}>
                  {rate}×
                </option>
              ))}
            </select>
          </>
        )}
        <button onClick={stop}>{job.play ? 'К итогу' : 'Остановить'}</button>
      </div>
    </dialog>
  )
}
