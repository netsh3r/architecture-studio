import React, { useMemo, useState } from 'react'
import { ArrowLeft, Braces, Plus, Unplug } from 'lucide-react'
import { Tool } from './Canvas.jsx'
import { Playback } from './Playback.jsx'
import { Dialog } from './Dialog.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { Composer } from './Composer.jsx'
import { AutoTextarea } from './Controls.jsx'
import { applyComponents, componentDraft, insideGraph, saveInside } from '../diagram/inside.mjs'
import { edgeKey } from '../shared/graph.mjs'
import { rememberRemoval } from '../shared/exclusions.mjs'
import { useComponentView } from './ComponentView.jsx'
import { Explanation } from './Explanation.jsx'
import { LevelFour } from './Details.jsx'
import { LevelHelp } from './LevelHelp.jsx'
import { ReplayButton } from './code/Replay.jsx'
import { isResource } from '../diagram/details.mjs'

function PartForm({ part, save, remove, go }) {
  const methods = part?.links ? part.functions : []
  function submit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const names = String(data.get('methods') || '').split('\n')
    save({
      name: data.get('name').trim(),
      description: data.get('description').trim(),
      functions: [...new Set(names.map((name) => name.trim()).filter(Boolean))],
    })
  }
  return (
    <form className="fields" onSubmit={submit}>
      <label>
        Название
        <input name="name" required maxLength={64} defaultValue={part?.name} />
      </label>
      <label>
        Назначение
        <AutoTextarea
          name="description"
          rows={2}
          maxLength={400}
          defaultValue={part?.description}
        />
      </label>
      {(!part || (part.links && !part.origin)) && (
        <label>
          Методы в плане · по одному на строку
          <AutoTextarea
            name="methods"
            rows={3}
            placeholder="findById(id: ID) → Record"
            defaultValue={methods.join('\n')}
          />
        </label>
      )}
      {part?.members.map((fn) => (
        <button type="button" className="line" key={fn.id} onClick={() => go(fn.id)}>
          <Braces /> <span>{fn.name}()</span>
        </button>
      ))}
      {part && (
        <button type="button" className="danger" onClick={remove}>
          Убрать со схемы
        </button>
      )}
      <button className="primary">Сохранить компонент</button>
    </form>
  )
}

export function Inside({
  model,
  problem,
  unit,
  visit,
  previous,
  live,
  change,
  back,
  go,
  report,
  proposal,
  preview,
  accept,
  cancel,
}) {
  const { functions } = live
  const [detail, drill] = useState('')
  const [dialog, open] = useState('')
  const [offer, suggest] = useState(true)
  const original = useMemo(
    () => insideGraph(model, unit, functions, offer),
    [model, unit, functions, offer],
  )
  const draft = useMemo(() => componentDraft(unit, original), [unit, original])
  const graph = useMemo(
    () => (proposal ? insideGraph(proposal.next, unit, functions, false) : original),
    [original, proposal, unit, functions],
  )
  const part = graph.nodes.find((node) => node.id === dialog)
  const { scene, visible, tools, destination, locate } = useComponentView(
    proposal?.next || model,
    unit,
    graph,
    !!proposal,
  )
  const neighbor = scene.nodes.find((node) => (node.context || proposal) && node.id === dialog)
  const edge = scene.edges.find((item) => edgeKey(item) === dialog)
  const name = (id) => scene.nodes.find((node) => node.id === id)?.name
  const close = () => open('')
  const target = scene.nodes.find((node) => node.id === detail)

  function inspect(id) {
    const node = scene.nodes.find((item) => item.id === id)
    if (node?.kind === 'part' || isResource(node)) return drill(id)
    if (node?.context && !proposal && id !== '@empty') return visit(id)
    open(id)
  }

  function previewParts(next, base, review) {
    const updated = applyComponents(model, unit, original, draft.originals, next)
    preview(updated, model, review, { unit: unit.id, base, next, review })
  }

  function commit(next = graph) {
    if (change(saveInside(model, unit.id, next))) {
      suggest(false)
      close()
      return true
    }
  }

  function savePart(fields) {
    if (part) {
      const updated = { ...part, ...fields, edited: true }
      const nodes = graph.nodes.map((node) => (node === part ? updated : node))
      commit({ ...graph, nodes })
      return
    }
    const y = Math.max(-150, ...graph.nodes.map((node) => node.y)) + 174
    const id = '@part:p_' + crypto.randomUUID()
    const node = { ...fields, id, links: [], x: 24, y }
    const saved = commit({ ...graph, nodes: [...graph.nodes, node] })
    if (saved && tools) locate(node)
  }

  function remove() {
    const nodes = graph.nodes.filter((node) => node.id !== part?.id)
    const edges = graph.edges.filter((item) => {
      if (edge && edgeKey(item) === edgeKey(edge)) return false
      return item.source !== part?.id && item.target !== part?.id
    })
    const next = saveInside(model, unit.id, { nodes, edges })
    const exclusions = rememberRemoval(model, graph, { nodes, edges }, unit.id)
    if (change({ ...next, exclusions })) close()
  }

  function connect({ source, target, label }) {
    const link = { source, target, label: label?.trim() || 'Передаёт данные' }
    if (source === target || graph.edges.some((item) => edgeKey(item) === edgeKey(link))) {
      return report('Выберите другой компонент или укажите уникальную подпись.')
    }
    commit({ ...graph, edges: [...graph.edges, link] })
  }

  const controls = (
    <>
      <div className="actions">
        <div className="tools trail">
          {previous && (
            <Tool
              icon={ArrowLeft}
              label={'Назад · ' + previous.name}
              disabled={!!proposal}
              onClick={() => visit(previous.id)}
            />
          )}
          <button onClick={back} disabled={!!proposal} aria-label="C2 · К контейнерам">
            {!previous && <ArrowLeft />} C2
          </button>
          <strong title={unit.name}>C3 · {unit.name}</strong>
          <LevelHelp level={3} />
        </div>
        <div className="tools">
          <Tool
            icon={Unplug}
            label="Связать компоненты"
            disabled={!!proposal || graph.nodes.length < 2}
            onClick={() => open('link')}
          />
          <button
            className="primary"
            aria-label="Добавить компонент"
            title="Добавить компонент"
            disabled={!!proposal}
            onClick={() => open('new')}
          >
            <Plus />
            <span>Компонент</span>
          </button>
        </div>
      </div>
      <Explanation scene={scene} unit={unit} proposal={proposal} />
      <ReplayButton live={live} className="replayDock tools" />
      {graph.example && (
        <div className="examplePlan tools">
          <small>Пример структуры</small>
          <button onClick={() => suggest(false)}>Убрать</button>
          <button className="primary" onClick={() => commit()}>
            Принять
          </button>
        </div>
      )}
    </>
  )

  return (
    <>
      <section className="inside" inert={!!target} aria-label={'Компоненты · ' + unit.name}>
        <Playback
          m={visible}
          composer={
            <Composer
              container={unit}
              m={draft.model}
              proposal={proposal?.inner}
              preview={previewParts}
              accept={accept}
              cancel={cancel}
              report={report}
            />
          }
          destination={destination}
          problem={problem}
          locked={!!proposal}
          pick={inspect}
          wire={connect}
          epoch={proposal || visible.nodes.length}
          edit={(next) => {
            const moved = new Map(next.nodes.map((node) => [node.id, node]))
            // Сопоставляем по id, поскольку в обзоре часть компонентов скрыта.
            const nodes = graph.nodes.map((node) => {
              const updated = moved.get(node.id)
              if (!updated || updated === node) return node
              return { ...updated, edited: true }
            })
            commit({ ...graph, nodes })
          }}
        >
          {controls}
          {tools}
        </Playback>
        {neighbor && (
          <SheetDialog title={neighbor.name} close={close}>
            <p>{neighbor.description}</p>
            {scene.edges
              .filter((link) => link.source === neighbor.id || link.target === neighbor.id)
              .map((link) => (
                <p key={edgeKey(link)}>
                  <strong>
                    {name(link.source)} → {name(link.target)}
                  </strong>
                  <br />
                  {link.label} · {link.basis || 'Внутренняя связь'}
                </p>
              ))}
          </SheetDialog>
        )}
        {!proposal && (part || dialog === 'new') && (
          <SheetDialog title={part ? 'Компонент и методы' : 'Новый компонент'} close={close}>
            <PartForm part={part} save={savePart} go={go} remove={remove} />
          </SheetDialog>
        )}
        {dialog === 'link' && <Dialog mode="link" m={graph} close={close} wire={connect} />}
        {edge && (
          <SheetDialog title={edge.basis || 'Связь компонентов'} close={close}>
            <strong>
              {name(edge.source)} → {name(edge.target)}
            </strong>
            <p>{edge.label}</p>
            {!proposal && !edge.basis && (
              <button className="danger" onClick={remove}>
                Удалить связь
              </button>
            )}
          </SheetDialog>
        )}
      </section>
      {target && (
        <LevelFour
          key={target.id}
          target={target}
          scene={scene}
          visit={proposal ? null : inspect}
          unit={unit.id}
          change={proposal ? null : change}
          model={proposal?.next || model}
          live={live}
          from={3}
          back={() => drill('')}
          edit={!proposal && !target.context ? () => open(target.id) : null}
          go={go}
          report={report}
        />
      )}
    </>
  )
}
