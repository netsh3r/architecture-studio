import React, { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Pencil } from 'lucide-react'
import { Drawing } from './C4.jsx'
import { TableFields, TableTools } from './TableFields.jsx'
import { tableOverview } from '../diagram/table-layout.mjs'
import { Composer } from './Composer.jsx'
import { extendPlan, planDraft, planScope, savePlan, withPlan } from '../shared/plans.mjs'
import { LevelHelp } from './LevelHelp.jsx'
import { ReplayButton } from './code/Replay.jsx'
import { useMethodSource } from './Workspace.jsx'
import { writingBlock } from '../shared/writing.mjs'
import { SheetDialog } from './SheetDialog.jsx'
import { projectId, request } from './store.jsx'
import { databaseDetail, neighborhood, resourceDetail } from '../diagram/details.mjs'
import { classesWithPlan, classView, methodView } from '../diagram/classes.mjs'

function useStructure(kind, version) {
  const [state, update] = useState({})
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (kind !== 'database') return
    const controller = new AbortController()
    request('/structure', {}, controller.signal)
      .then((catalog) => update({ catalog }))
      .catch((error) => {
        if (!controller.signal.aborted) update({ error: error.message })
      })
    return () => controller.abort()
  }, [kind, version, attempt])
  return { ...state, reload: () => retry(attempt + 1) }
}

function ObjectSheet({ node, view, select, locate, go, report, live }) {
  const links = view.edges.filter((edge) => edge.source === node.id || edge.target === node.id)
  const fn = node.fn
  const source = useMethodSource(fn, live.version)
  const { file, line } = fn || node
  return (
    <SheetDialog title={node.name} close={() => select('')}>
      <small>{node.role}</small>
      {node.description && <p>{node.description}</p>}
      {view.tables ? (
        <>
          <button onClick={() => locate(node.id)}>Таблица и связи на схеме</button>
          <TableFields node={node} full />
        </>
      ) : (
        node.fields.map((field, index) => <code key={index}>{field}</code>)
      )}
      {links.map(({ source, target, label }, index) => {
        const incoming = target === node.id
        const peer = incoming ? source : target
        const other = view.nodes.find((item) => item.id === peer)
        return (
          <button key={index} className="detailLink" onClick={() => select(peer)}>
            {incoming ? '←' : '→'} {other.name} · {label}
          </button>
        )
      })}
      {source && <pre className="detailSource">{source}</pre>}
      {fn && <ReplayButton live={live} method={fn} onOpen={() => select('')} />}
      {fn && <button onClick={() => go(fn.id)}>Показать в карте кода</button>}
      {((file && projectId) || fn) && (
        <button
          className="primary"
          onClick={() => request('/open', { file, line, id: fn?.id }).catch((e) => report(e.message))}
        >
          Открыть в VS Code · строка {line}
        </button>
      )}
      {file && <small>{file}</small>}
    </SheetDialog>
  )
}

export function LevelFour(props) {
  const scope = planScope(props.target, props.unit)
  if (props.target.kind === 'part') {
    return <ClassExplorer key={scope} {...props} scope={scope} />
  }
  return <DetailScene {...props} scope={scope} />
}

function ClassExplorer(props) {
  const { target, live, scene, model, scope } = props
  const [classId, enter] = useState(props.symbol?.group || '')
  const indexed = props.indexed || model
  const overviewScope = scope + '/classes'
  const plans = model.plans || []
  const saved = plans.find((plan) => plan.scope === overviewScope)
  const legacy = plans.find((plan) => plan.scope === scope)
  const overview = useMemo(
    () => classView(target, live.functions, indexed, scene, legacy),
    [target, live.functions, indexed, scene, legacy],
  )
  const view = useMemo(() => classesWithPlan(overview, saved), [overview, saved])
  const group = view.nodes.find((node) => node.id === classId)
  if (!group) {
    return (
      <DetailScene
        {...props}
        key="classes"
        scope={overviewScope}
        overview={overview}
        enter={enter}
        mode="classes"
        initial={props.symbol?.group || props.symbol?.id}
      />
    )
  }

  const previous = legacy && (group.id === '@contract' || group.id === '@legacy')
  const methodScope = previous ? scope : scope + '/methods/' + group.id
  return (
    <DetailScene
      {...props}
      key={group.id}
      title={group.name}
      scope={methodScope}
      group={group}
      mode="methods"
      initial={props.symbol?.group === group.id ? props.symbol.id : undefined}
      back={() => enter('')}
      edit={null}
    />
  )
}

function DetailScene({
  target,
  model,
  change,
  live,
  back,
  from,
  edit,
  go,
  report,
  scope,
  mode = true,
  initial = '',
  overview,
  group,
  title,
  enter,
  scene,
  visit,
}) {
  const saved = model.plans?.find((plan) => plan.scope === scope)
  const [toolSlot, setToolSlot] = useState(null)
  const [proposal, propose] = useState(null)
  const [previewFocus, setPreviewFocus] = useState('')
  const [selected, select] = useState(group ? initial : '')
  const [focus, center] = useState(initial)
  const { catalog, error, reload } = useStructure(target.kind, live.version)
  const structure = useMemo(() => {
    if (overview) return overview
    if (group) return methodView(group, target, live.functions)
    let graph
    if (target.kind === 'database') {
      if (!catalog) return null
      graph = databaseDetail(catalog, target, model, live.functions)
    } else {
      graph = resourceDetail(target, live.functions)
    }
    return graph
  }, [target, model, live.functions, catalog, overview, group])
  const view = useMemo(() => {
    if (!structure) return null
    const plan = proposal?.plan || saved
    const graph = overview ? classesWithPlan(structure, plan) : withPlan(structure, plan)
    const nodes = graph.nodes.map((node) => {
      const kind = node.outside && !node.drillable ? node.kind : target.kind
      return { ...node, kind, open: true }
    })
    return { ...graph, nodes }
  }, [structure, proposal, saved, target.kind, overview])
  const heading = title || target.name
  const draft = useMemo(
    () => structure && planDraft({ name: heading }, withPlan(structure, saved)),
    [structure, heading, saved],
  )
  const node = view?.nodes.find((item) => item.id === selected)
  const writing = writingBlock(view?.nodes || [], live.reader.writing)
  useEffect(() => {
    if (writing && !initial) center(writing)
  }, [writing])
  function previewPlan(response, base, review) {
    const result = extendPlan(scope, saved, draft, response)
    const addition = result.plan.nodes[saved?.nodes.length || 0]
    const link = result.next.edges[base.edges.length]
    const selectedSource = view.nodes.find((node, i) => 'item_' + i === link?.source)
    setPreviewFocus(addition ? '@plan:' + addition.id : selectedSource?.id || '*')
    propose({ ...result, review })
  }

  function acceptPlan() {
    try {
      if (!change(savePlan(model, proposal))) return false
      center(previewFocus)
      propose(null)
      return true
    } catch (error) {
      report(error.message)
      return false
    }
  }

  function openNode(id) {
    const item = view.nodes.find((entry) => entry.id === id)
    const adjacent = item?.outside && scene?.nodes.find((entry) => entry.id === id)
    if (item?.drillable && !proposal) {
      enter(id)
    } else if (adjacent && visit && !proposal && adjacent.open !== 0) {
      visit(id)
    } else {
      select(id)
    }
  }

  const filter = proposal ? previewFocus : focus
  const visible = useMemo(
    () => (view?.tables ? tableOverview(view, filter) : neighborhood(view, filter)),
    [view, filter],
  )
  function locate(id) {
    select('')
    const update = proposal ? setPreviewFocus : center
    update(id)
  }
  const backLabel = group ? 'К классам' : 'C' + from
  return (
    <section className="levelFour" aria-label={'C4 · ' + heading}>
      <div className="detailBar">
        <button onClick={back} aria-label={group ? backLabel : 'Вернуться на ' + backLabel}>
          <ArrowLeft /> {backLabel}
        </button>
        <strong>
          C4 · {heading}
          {group && ' · Методы'}
        </strong>
        <LevelHelp level={4} />
        <ReplayButton live={live} />
        {edit && (
          <button onClick={edit} aria-label="Изменить компонент">
            <Pencil /> <span>Изменить</span>
          </button>
        )}
        {view?.tables && <TableTools view={view} visible={visible} locate={locate} />}
        {!view?.tables && view?.nodes.length > 8 && (
          <select
            aria-label="Объект и его связи"
            value={visible.center || '*'}
            onChange={(event) => (proposal ? setPreviewFocus : center)(event.target.value)}
          >
            <option value="*">Все объекты · {view.nodes.length}</option>
            {view.nodes.map((item) => (
              <option key={item.id} value={item.id}>
                Связи · {item.name}
              </option>
            ))}
          </select>
        )}
        <div ref={setToolSlot} />
        <small role="status">{view?.note || error || 'Читаю структуру…'}</small>
      </div>
      {change && draft && (
        <Composer
          detail={mode}
          container={{ name: draft.model.title, tech: target.kind }}
          m={draft.model}
          preview={previewPlan}
          proposal={proposal}
          accept={acceptPlan}
          cancel={() => propose(null)}
          report={report}
        />
      )}
      {error && <button onClick={reload}>Повторить запрос</button>}
      {!!visible?.nodes.length && (
        <Drawing
          key={visible.center + ':' + visible.nodes.length}
          view={visible}
          drill={(item) => openNode(item.id)}
          toolSlot={toolSlot}
        />
      )}
      {group && !visible.nodes.length && (
        <p className="hint">В этом классе пока нет методов. Добавьте их через поле запроса внизу.</p>
      )}
      {node && (
        <ObjectSheet
          node={node}
          view={view}
          select={openNode}
          locate={locate}
          go={go}
          report={report}
          live={live}
        />
      )}
    </section>
  )
}
