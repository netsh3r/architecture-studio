import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ReactFlow, applyNodeChanges } from '@xyflow/react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Component,
  GitBranch,
  MapPin,
  Minus,
  Plus,
  Route,
  Scan,
  UserRound,
} from 'lucide-react'
import { Tool } from './Canvas.jsx'
import { Line } from './MapPanels.jsx'
import { divergence, stepComponents, sourceSpans, boardLayout } from './journeyModel.mjs'

const format = new Intl.PluralRules('ru')
const count = (n, one, few, many) => n + ' ' + ({ one, few, many }[format.select(n)] || many)
const steps = (n) => count(n, 'шаг', 'шага', 'шагов')
const variants = (n) => count(n, 'вариант', 'варианта', 'вариантов')
function PathBlock({ data: { item, index, open, stale } }) {
  const parts = stepComponents(item)
  const lengths = item.paths.map((p) => p.order.length)
  const min = Math.min(...lengths),
    max = Math.max(...lengths)
  return (
    <button
      type="button"
      className="pathBlock"
      onClick={() => open(item.id)}
      aria-label={'Пользовательский путь · ' + item.title}
    >
      <span className="pathEyebrow">
        <Route />
        Пользовательский путь
        <i />
        {String(index + 1).padStart(2, '0')}
      </span>
      <strong title={item.title}>{item.title}</strong>
      <span className="pathSummary" title={item.description}>
        {item.description}
      </span>
      <span className="pathActor">
        <UserRound />
        {item.actor}
      </span>
      <span className="pathNumbers">
        {stale ? (
          <span>Код изменился</span>
        ) : (
          <>
            <span title={'Всего разных шагов · ' + item.steps.length}>
              {min !== max ? min + '–' : ''}
              {steps(max)}
            </span>
            <span>
              <GitBranch />
              {variants(item.paths.length)}
            </span>
          </>
        )}
        <i />
        <span title="Число компонентов">
          <Component />
          {parts.size}
        </span>
        <ChevronRight />
      </span>
    </button>
  )
}
const nodeTypes = { pathBlock: PathBlock }
const noEdges = []
export function PathBoard({ items, open, stale, active }) {
  const ref = useRef()
  const [{ width, height }, measure] = useState({ width: 0, height: 0 })
  const [flow, init] = useState()
  const [nodes, update] = useState([])
  const [zoom, scale] = useState(100)
  const positions = useRef(new Map())
  useLayoutEffect(() => {
    const host = ref.current
    function resize() {
      if (host.clientWidth) measure({ width: host.clientWidth, height: host.clientHeight })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    return () => observer.disconnect()
  }, [])
  const { cols, gap, w, h, compact, x0 } = boardLayout(items.length, width, height)
  const key = items.map((j) => j.id).join('/') + ':' + cols + ':' + w + ':' + h
  function build() {
    return items.map((item, i) => ({
      id: item.id,
      type: 'pathBlock',
      width: w,
      height: h,
      position: positions.current.get(key + item.id) || {
        x: x0 + (i % cols) * (w + gap),
        y: gap + Math.floor(i / cols) * (h + gap),
      },
      data: { item, index: i, open, stale: stale(item) },
      selectable: false,
      focusable: false,
    }))
  }
  useLayoutEffect(() => {
    update(build())
  }, [width, height, items, stale])
  useEffect(() => {
    flow?.setViewport({ x: 0, y: 0, zoom: 1 })
  }, [flow, key])
  return (
    <div
      className="pathBoard"
      data-compact={compact || undefined}
      data-short={h < 190 || undefined}
      data-dense={h < 160 || undefined}
      ref={ref}
      inert={!active}
      style={{ visibility: active ? 'visible' : 'hidden' }}
    >
      <div className="pathArea">
        <ReactFlow
          nodes={nodes}
          nodeTypes={nodeTypes}
          edges={noEdges}
          onNodesChange={(changes) => update((old) => applyNodeChanges(changes, old))}
          onNodeDragStop={(_, node) => positions.current.set(key + node.id, node.position)}
          onInit={init}
          onMove={(_, v) => scale(Math.round(v.zoom * 100))}
          minZoom={0.12}
          maxZoom={1.7}
          nodesConnectable={false}
          deleteKeyCode={null}
          panOnScroll
          zoomOnScroll={false}
          zoomOnDoubleClick={false}
          noDragClassName="pathNoDrag"
        />
      </div>
      <div className="pathZoom tools" role="group" aria-label="Масштаб путей">
        <Tool label="Уменьшить" icon={Minus} onClick={() => flow.zoomOut()} />
        <button
          type="button"
          title="Вернуть расположение"
          onClick={() => {
            positions.current.clear()
            update(build())
            flow?.setViewport({ x: 0, y: 0, zoom: 1 })
          }}
        >
          {zoom}%
        </button>
        <Tool label="Увеличить" icon={Plus} onClick={() => flow.zoomIn()} />
        <Tool
          label="Вписать все пути в окно"
          icon={Scan}
          onClick={() => flow.fitView({ padding: 0.08, maxZoom: 1 })}
        />
      </div>
    </div>
  )
}

function PathChoices({ item, variant, select }) {
  const path = item.paths[variant]
  return (
    <div className="pathChoices">
      <GitBranch />
      <label htmlFor="journey-path">
        Вариант {variant + 1} из {item.paths.length}
      </label>
      <select
        id="journey-path"
        value={variant}
        onChange={(e) => {
          const i = +e.target.value
          const next = item.paths[i]
          select(i, Math.min(divergence(path.order, next.order), next.order.length - 1))
        }}
      >
        {item.paths.map((p, i) => (
          <option key={i} value={i}>
            {p.name} · {steps(p.order.length)}
          </option>
        ))}
      </select>
    </div>
  )
}

function Branches({ options, select }) {
  if (!options.length) return null
  const choices = options.map(({ p, i, at }) => (
    <button
      className="pathFork"
      key={i}
      onClick={() => select(i, Math.min(at, p.order.length - 1))}
    >
      <GitBranch />
      {p.name}
    </button>
  ))
  if (choices.length < 3) return choices
  return (
    <details className="pathForkGroup">
      <summary>
        <GitBranch />
        Ещё {variants(options.length)}
      </summary>
      {choices}
    </details>
  )
}

export function StepInfo({ components, step, data, stale, showDetail = true }) {
  return (
    <>
      {showDetail && <p className="pathDetail">{step.detail}</p>}
      {stale ? (
        <small role="status">Код изменился. Обновите путь перед переходом к исходникам.</small>
      ) : (
        <>
          {(step.uncertain || !step.refs.length) && (
            <small className="pathWarning">
              Требует проверки · {step.refs.length ? 'переход предполагается' : 'нет ссылки на код'}
            </small>
          )}
          <h3>
            <Component />
            Компоненты
          </h3>
          {step.components.map((id) => {
            const part = components.get(id)
            return (
              part && (
                <button
                  className="pathComponent"
                  key={id}
                  onClick={() => {
                    data.setViewMode('architecture')
                    data.visit(part.unit, id)
                  }}
                  title="Показать на схеме"
                >
                  <span>
                    <small>{part.parent}</small>
                    {part.name}
                  </span>
                  <ChevronRight />
                </button>
              )
            )
          })}
          {!step.components.length && <small>Компонент пока не определён</small>}
          {step.refs.length > 0 && (
            <>
              <h3>Где это в коде</h3>
              {sourceSpans(step.refs).map((ref, i) => (
                <Line key={i} data={data} source={{ ...ref, version: data.view.version }}>
                  {ref.file.split('/').at(-1)}:{ref.line}
                  {ref.end > ref.line ? '–' + ref.end : ''}
                </Line>
              ))}
            </>
          )}
        </>
      )}
    </>
  )
}

export function PathDetail({ item, data, components, stale, cursor, point }) {
  const variant = Math.min(cursor.variant, item.paths.length - 1)
  const position = Math.min(cursor.position, item.paths[variant].order.length - 1)
  const path = item.paths[variant]
  const step = item.steps[path.order[position] - 1]
  const rail = useRef()
  const panel = useRef()
  function select(i, k) {
    point({ variant: i, position: k })
  }
  function at(k) {
    select(variant, k)
  }
  useEffect(() => {
    panel.current?.scrollTo(0, 0)
    const node = rail.current?.querySelector('[aria-current="step"]')
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [position, variant])
  const branches = useMemo(
    () =>
      item.paths
        .map((p, i) => ({ at: divergence(path.order, p.order), i, p }))
        .filter((b) => b.i !== variant),
    [item, path, variant],
  )
  return (
    <div className="pathDetailView">
      <div className="pathTitle">
        <div className="pathEyebrow">
          <Route />
          <span>Пользовательский путь</span>
          <span>·</span>
          <span>{item.actor}</span>
        </div>
        <h2>{item.title}</h2>
        <p>{item.description}</p>
        <PathChoices item={item} variant={variant} select={select} />
      </div>
      <div className="pathColumns">
        <div className="pathRail" ref={rail} aria-label="Шаги пути">
          {path.order.map((id, i) => {
            const s = item.steps[id - 1]
            return (
              <div key={i} className="pathStop">
                <button
                  aria-current={i === position ? 'step' : undefined}
                  className="pathStep"
                  onClick={() => at(i)}
                >
                  <b>{i + 1}</b>
                  <span>
                    {s.title}
                    <small>
                      {stale
                        ? ''
                        : s.components
                            .map((k) => components.get(k)?.name)
                            .filter(Boolean)
                            .join(' · ') || 'Требует проверки'}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
                {i === position && (
                  <div className="pathInline">
                    <StepInfo {...{ components, step, data, stale }} />
                  </div>
                )}
                <Branches
                  key={variant}
                  options={branches.filter((b) => b.at === i + 1)}
                  select={select}
                />
              </div>
            )
          })}
          <div className="pathOutcome">
            <Check />
            <div>
              <strong>Результат</strong>
              <p>{path.outcome}</p>
            </div>
          </div>
        </div>
        <div className="pathInfo" ref={panel}>
          <div className="row">
            <span>
              Шаг {position + 1} из {path.order.length}
            </span>
            <i />
            <Tool
              icon={ArrowLeft}
              label="Предыдущий шаг"
              disabled={!position}
              onClick={() => at(position - 1)}
            />
            <Tool
              icon={ArrowRight}
              label="Следующий шаг"
              disabled={position === path.order.length - 1}
              onClick={() => at(position + 1)}
            />
          </div>
          <h2>{step.title}</h2>
          <StepInfo {...{ components, step, data, stale }} />
          <div className="pathEnd">
            <strong>
              <MapPin />
              Чем закончится путь
            </strong>
            <p>{path.outcome}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
