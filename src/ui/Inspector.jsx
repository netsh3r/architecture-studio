import React, { useState } from 'react'
import { ArrowLeft, Trash2, FileCode, Unplug, ArrowUpRight, ArrowDownLeft } from 'lucide-react'
import { Tool, Badge } from './Canvas.jsx'
import { kinds, retainScenarios } from '../shared/model.mjs'
import { edgeKey } from '../shared/graph.mjs'
import { SourceLine } from './Analysis.jsx'
import { AutoTextarea } from './Controls.jsx'
import { projectId } from './store.jsx'
export function Inspector({ item, m, edit, pick, link, code, inspect, evidence, onDraft }) {
  const node = !!item.id
  const location = !node && evidence?.get(edgeKey(item))
  const [draft, setDraft] = useState(null)
  const hasDraft = draft !== null
  const v = draft || item
  const field = (key) => ({
    value: v[key],
    onChange: (e) => setDraft({ ...v, [key]: e.target.value }),
  })
  React.useLayoutEffect(() => {
    if (!hasDraft) return
    onDraft(true)
    return () => onDraft(false)
  }, [hasDraft, onDraft])
  const related = m.edges.filter((e) => [e.source, e.target].includes(item.id))
  const options = m.nodes.map((n) => (
    <option key={n.id} value={n.id}>
      {n.name} · {n.id}
    </option>
  ))
  function apply(e) {
    e.preventDefault()
    if (
      edit(
        node
          ? { ...m, nodes: m.nodes.map((n) => (n === item ? v : n)) }
          : { ...m, edges: m.edges.map((l) => (l === item ? v : l)) },
      )
    ) {
      setDraft(null)
      pick(node ? v.id : edgeKey(v))
    }
  }
  const remove = () => {
    const remaining = {
      ...m,
      nodes: m.nodes.filter((n) => n !== item),
      edges: m.edges.filter((e) => e !== item && !related.includes(e)),
    }
    if (edit(retainScenarios(remaining))) pick('')
  }
  return (
    <>
      <div className="row">
        <Tool icon={ArrowLeft} label="К компонентам" onClick={() => pick('')} />
        <h2>{node ? 'Компонент' : 'Связь'}</h2>
      </div>
      <form className="fields" onSubmit={apply}>
        {node ? (
          <>
            <div className="row">
              <Badge kind={item.kind} />
              <code>{item.id}</code>
            </div>
            <label>
              Название
              <input required maxLength={64} {...field('name')} />
            </label>
            <label>
              Тип
              <select {...field('kind')}>
                {Object.entries(kinds).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Технология
              <input maxLength={64} {...field('tech')} placeholder="Например, Go" />
            </label>
            <label>
              Назначение
              <AutoTextarea rows={3} maxLength={2000} {...field('description')} />
            </label>
          </>
        ) : (
          <>
            <label>
              Откуда<select {...field('source')}>{options}</select>
            </label>
            <label>
              Куда<select {...field('target')}>{options}</select>
            </label>
            <label>
              Подпись
              <input maxLength={64} placeholder="Например, HTTPS" {...field('label')} />
            </label>
          </>
        )}
        <button className="primary" disabled={item === v}>
          Сохранить
        </button>
      </form>
      {projectId && item.sources?.map((ref) => <SourceLine key={ref.file + ':' + ref.line} {...ref} />)}
      {!node &&
        evidence &&
        (location ? (
          <SourceLine key={location.file + ':' + location.line} {...location} />
        ) : (
          <p>Предположение. Соответствующая операция в коде не найдена.</p>
        ))}
      {node && (
        <>
          {inspect && (
            <button onClick={inspect}>
              <FileCode />
              C4 · Функции и VS Code
            </button>
          )}
          <button onClick={() => code(item.id)}>
            <FileCode />
            Открыть код
          </button>
          <button onClick={() => link(item.id)} disabled={m.nodes.length < 2}>
            <Unplug />
            Новая связь
          </button>
          {related.map((e) => {
            const out = e.source === item.id,
              other = m.nodes.find((n) => n.id === (out ? e.target : e.source))
            return (
              <button key={edgeKey(e)} className="line" onClick={() => pick(edgeKey(e))}>
                {out ? <ArrowUpRight /> : <ArrowDownLeft />}
                <span>
                  {other.name}
                  {e.label ? ' · ' + e.label : ''}
                </span>
              </button>
            )
          })}
        </>
      )}
      <button className="danger" onClick={remove}>
        <Trash2 />
        {node ? 'Удалить блок' : 'Удалить связь'}
      </button>
    </>
  )
}
