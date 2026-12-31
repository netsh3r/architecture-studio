import React, { useMemo, useState } from 'react'
import { CodeXml, X } from 'lucide-react'
import { Canvas, StageFocus } from '../Canvas.jsx'
import { layoutStage } from '../hierarchy.mjs'
import { CodePreview } from '../Workspace.jsx'
import { StagePanel } from './Stages.jsx'
import '../../styles/stage-map.css'

function stageModel(step) {
  const { diagram, routes } = step.scope
  const ids = new Set(diagram.map((node) => node.id))

  const nodes = diagram.map((node) =>
    node.kind === 'component' ? { ...node, planned: true, caption: 'Компонент C3' } : node,
  )
  const links = routes
    .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
    .map((edge, index) => ({
      id: String(index),
      from: edge.source,
      to: edge.target,
      fromName: edge.from,
      toName: edge.to,
      action: edge.label || 'Связь',
      count: 1,
    }))
  return layoutStage(nodes, links)
}

const StageGraph = React.memo(function StageGraph({ step }) {
  const [picked, pick] = useState('')
  const model = useMemo(() => stageModel(step), [step])
  if (!model.nodes.length) return <p className="mapEmpty">У этапа нет отдельных блоков.</p>
  return (
    <div className="levelGraph">
      <Canvas
        m={model}
        layout={model}
        locked
        plainLinks
        pick={pick}
        sel={picked}
        epoch={step.id}
      >
        {(scale, legend) => (
          <>
            {scale}
            {legend}
          </>
        )}
      </Canvas>
    </div>
  )
})

function phaseOf(work, draft, accepted) {
  if (work?.phase === 'verifying') return ['checking', 'Проверка этапа']
  if (work?.path) return ['writing', 'Пишется код']
  if (work?.action === 'prepare') return ['planning', 'Планирование']
  if (accepted) return ['passed', 'Записано']
  if (draft?.report?.passed) return ['passed', 'Проверено']
  if (draft) return ['failed', 'Нужна доработка']
  return ['planned', 'В плане']
}

export function StageWorkspace({ browser, children, hidden }) {
  const { whole, display } = browser.stages
  const { step, data, cursor, work } = browser.stages
  const accepted = data?.accepted.find((entry) => entry.id === step?.id)
  const draft = data?.draft?.id === step?.id && data?.draft
  const [phase, label] = phaseOf(work, draft, accepted)
  const plan = work?.plan || draft || accepted
  const path = cursor?.path || work?.path || plan?.files[0]?.path
  const target = plan?.files.find((item) => item.path === path)?.target
  const focus = useMemo(() => {
    if (!step) return null
    const ids = new Set(step.scope.targets.map((node) => node.id))
    if (ids.has(target)) return { ids: new Set([target]), phase }
    const local = step.scope.diagram.filter(
      (node) => !['external', 'person'].includes(node.kind),
    )
    if (!ids.size) for (const node of local) ids.add(node.id)
    return { ids, phase }
  }, [step, target, phase])
  if (!browser.staged) return children
  const tabs = (
    <>
      <strong>
        <CodeXml /> Генерация кода
      </strong>
      <button
        aria-label="Закрыть генерацию"
        disabled={!!work}
        onClick={() => browser.showFile('', false)}
      >
        <X />
      </button>
    </>
  )
  return (
    <StageFocus.Provider value={focus}>
      <div
        className="codeStudio"
        data-whole={whole || undefined}
        inert={hidden}
        style={{ visibility: hidden ? 'hidden' : undefined }}
      >
        <section className="stageMap" aria-label="Архитектура и ход работы">
          <div className="stageModes">
            <button aria-pressed={!whole} onClick={() => display(false)}>
              Этап
            </button>
            <button aria-pressed={whole} onClick={() => display(true)}>
              Вся схема
            </button>
            <span data-phase={phase} role="status">
              {label}
            </span>
          </div>
          <div className="stageViewport">
            {whole ? children : step && <StageGraph key={step.id} step={step} />}
          </div>
        </section>
        <StagePanel browser={browser} tabs={tabs} Preview={CodePreview} />
      </div>
    </StageFocus.Provider>
  )
}
