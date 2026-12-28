import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import {
  ArrowLeft,
  Plus,
  RefreshCw,
  Route,
  PencilLine,
  Sparkles,
  Trash2,
  Search,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import { request } from './store.jsx'
import { latestRequest } from './hierarchy.mjs'
import { Tool } from './Canvas.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { AnswerModel, useAI } from './ModelPicker.jsx'
import { emptyJourney, matchesJourney, stepComponents } from './journeyModel.mjs'
import { JourneyEditor } from './JourneyEditor.jsx'
import { BpmnCanvas } from './BpmnCanvas.jsx'
import { PathBoard, PathDetail } from './JourneyCanvas.jsx'
import '../styles/journeys.css'

const first = { variant: 0, position: 0 }

function Ask({ current, submit, close, busy, stop, progress, error }) {
  const [value, write] = useState('')
  function dismiss() {
    if (busy) return false
    if (value.trim() && !confirm('Закрыть без сохранения запроса?')) return false
    close()
  }
  return (
    <SheetDialog
      className="journeyAsk"
      title={current ? 'Переделать с ИИ' : 'Найти пути с ИИ'}
      close={dismiss}
    >
      <form
        className="journeyForm"
        onSubmit={(e) => {
          e.preventDefault()
          submit(value)
        }}
      >
        {current && <strong>{current.title}</strong>}
        <label>
          {current ? 'Что изменить в этом пути?' : 'Какие действия изучить?'}
          <textarea
            autoFocus
            disabled={!!busy}
            rows={4}
            maxLength={3000}
            value={value}
            onChange={(e) => write(e.target.value)}
            placeholder={
              current
                ? 'Например, проверьте, что произойдёт при отказе сервера'
                : 'Оставьте поле пустым для обзора всего проекта или опишите конкретное действие.'
            }
          />
        </label>
        <p>
          Codex получит структуру проекта и фрагменты кода. Контур покажет найденные пути до
          сохранения и отметит предположения. Анализ проходит без запуска приложения.
        </p>
        {error && <p role="alert">{error}</p>}
        {busy ? (
          <div className="row">
            <span role="status">{progress}</span>
            <i />
            <button type="button" onClick={stop}>
              Остановить
            </button>
          </div>
        ) : (
          <div className="row journeyActions">
            <button type="button" onClick={dismiss}>
              Отмена
            </button>
            <button className="primary">
              <Sparkles />
              {current ? 'Перестроить путь' : 'Найти пути'}
            </button>
          </div>
        )}
      </form>
    </SheetDialog>
  )
}

function Filters({ items, components, selected, choose }) {
  const rows = useMemo(() => {
    const counts = new Map()
    for (const item of items)
      for (const id of stepComponents(item))
        if (components.has(id)) counts.set(id, (counts.get(id) || 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1])
  }, [items, components])
  return (
    <>
      <h2>Пути по компонентам</h2>
      <button aria-pressed={!selected} onClick={() => choose('')}>
        Все компоненты<small>{items.length}</small>
      </button>
      {rows.map(([id, n]) => (
        <button
          key={id}
          aria-pressed={selected === id}
          onClick={() => choose(selected === id ? '' : id)}
          title={components.get(id).parent}
        >
          {components.get(id).name}
          <small>{n}</small>
        </button>
      ))}
    </>
  )
}

export function BusinessJourneys({ data }) {
  const [book, update] = useState()
  const [busy, wait] = useState('')
  const [error, fail] = useState('')
  const [progress, report] = useState('')
  const [channel] = useState(latestRequest)
  const [selected, setSelected] = useState('')
  const [cursor, point] = useState(first)
  const [navigation, navigate] = useState(0)
  const viewport = useRef()
  const bpmn = data.viewMode === 'bpmn'
  const open = useCallback((id, next = first) => {
    setSelected(id)
    point(next)
  }, [])
  const [term, search] = useState('')
  const [component, filter] = useState('')
  const [proposal, preview] = useState()
  const [modal, show] = useState()
  const { build } = useAI()
  const { view, snapshot, journeys: visible } = data
  function call(action, body, apply) {
    wait(action)
    fail('')
    channel.start(
      (signal) =>
        request(
          '/hierarchy',
          {
            signature: book?.signature,
            revision: book?.revision,
            version: book?.version,
            snapshot,
            action,
            ...body,
          },
          signal,
          action === 'journey-suggest'
            ? (event) => {
                if (!signal.aborted && event.stage === 'journeys') report(event.detail)
              }
            : undefined,
        ),
      apply,
      fail,
      () => wait(''),
    )
  }
  function load() {
    call('journeys', { signature: view.signature }, update)
  }
  useEffect(() => () => channel.cancel(), [channel])
  useEffect(() => {
    if (visible && !modal && !proposal && (!busy || busy === 'journeys')) load()
  }, [visible, view.signature, view.liveVersion, snapshot])
  useEffect(() => {
    if (!modal && !proposal) return
    function warn(e) {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [modal, proposal])
  const components = useMemo(() => new Map(book?.components.map((c) => [c.id, c])), [book])
  const items = proposal?.journeys || book?.items
  const list = useMemo(
    () =>
      items?.filter(
        (j) =>
          (!component || stepComponents(j).has(component)) &&
          (!term.trim() || matchesJourney(j, term, components)),
      ),
    [items, term, component, components],
  )
  const reset = () => {
    search('')
    filter('')
  }
  function choose(id) {
    filter(id)
    open('')
    data.closeJourneyPanel()
  }
  const outdated =
    book?.outdated ||
    book?.signature !== view.signature ||
    !!(view.liveVersion && book?.version !== view.liveVersion)
  const stale = useCallback(
    (j) => outdated || j.version !== book.version || j.signature !== book.signature,
    [outdated, book],
  )
  if (!visible && !book) return null
  const current = items?.find((j) => j.id === selected) || (bpmn ? items?.[0] : undefined)
  function jump(id) {
    open(id)
    navigate((n) => n + 1)
    data.closeJourneyPanel()
  }
  function close() {
    show(null)
    fail('')
  }
  function ask() {
    fail('')
    show({ ai: true })
  }
  function edit() {
    fail('')
    show({ source: current || emptyJourney(book) })
  }
  function stop() {
    channel.cancel()
    wait('')
    report('')
  }
  function suggest(value) {
    report('Проверяю версию проекта')
    call(
      'journey-suggest',
      { request: value, id: current?.id, settings: build, summaryOnly: true },
      (result) => {
        close()
        reset()
        preview({ ...result, replace: current?.id, cursor })
        open(result.journeys.length === 1 ? result.journeys[0].id : '')
      },
    )
  }
  function save(journeys, id, next = cursor) {
    call('journey-save', { journeys, id }, (result) => {
      update(result)
      close()
      preview(null)
      reset()
      open(journeys.length === 1 ? journeys[0].id : '', next)
    })
  }
  function discard() {
    if (!confirm('Отклонить предложение ИИ? Сохранённые пути останутся без изменений.')) return
    open(proposal.replace || '', proposal.cursor)
    preview(null)
    reset()
    fail('')
  }
  function remove() {
    if (!confirm('Удалить путь «' + current.title + '» со всеми его вариантами?')) return
    call('journey-delete', { id: current.id }, (result) => {
      update(result)
      open('')
    })
  }
  return (
    <section className="journeyView" aria-label="Бизнес-сценарии" hidden={!visible}>
      {data.journeyPanel &&
        items?.length > 0 &&
        createPortal(
          bpmn ? (
            <>
              <h2>Бизнес-процессы · {items.length}</h2>
              {items.map((j, i) => (
                <button key={j.id} aria-pressed={current?.id === j.id} onClick={() => jump(j.id)}>
                  <small>{String(i + 1).padStart(2, '0')}</small>
                  <span>{j.title}</span>
                </button>
              ))}
            </>
          ) : (
            <Filters items={items} components={components} selected={component} choose={choose} />
          ),
          data.journeyPanel,
        )}
      {book && (
        <div className="journeyBar">
          {bpmn && current ? (
            <select
              aria-label="Бизнес-процесс"
              className="bpChooser"
              value={current.id}
              onChange={(e) => jump(e.target.value)}
            >
              {items.map((j, i) => (
                <option key={j.id} value={j.id}>
                  {String(i + 1).padStart(2, '0')} · {j.title}
                </option>
              ))}
            </select>
          ) : current ? (
            <button className="journeyBack" onClick={() => open('')}>
              <ArrowLeft />
              Все пути
            </button>
          ) : (
            <>
              <h2>
                {bpmn ? 'Бизнес-процессы' : 'Бизнес-сценарии'}{' '}
                <small>
                  {list.length}
                  {term || component ? ' из ' + items.length : ''}
                </small>
              </h2>
              {items.length > 0 && (
                <label className="journeySearch">
                  <Search />
                  <input
                    aria-label="Найти путь"
                    type="search"
                    placeholder="Путь, шаг или компонент"
                    value={term}
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
          <i />
          {proposal ? (
            <>
              <strong>Предпросмотр · {items.length}</strong>
              <button disabled={!!busy} onClick={discard}>
                Отклонить
              </button>
              <button
                disabled={!!busy || outdated}
                className="primary"
                onClick={() => save(items, proposal.replace)}
              >
                {items.length > 1 ? 'Сохранить все' : 'Сохранить путь'}
              </button>
            </>
          ) : (
            <>
              {current && (
                <Tool label="Удалить путь" icon={Trash2} disabled={!!busy} onClick={remove} />
              )}
              <button onClick={edit} disabled={!!busy || outdated || !!(current && stale(current))}>
                {current ? (
                  <>
                    <PencilLine />
                    Изменить
                  </>
                ) : (
                  <>
                    <Plus />
                    Добавить вручную
                  </>
                )}
              </button>
              <button className="primary" onClick={ask} disabled={!!busy || outdated}>
                <Sparkles />
                {current ? 'Переделать с ИИ' : 'Найти пути с ИИ'}
              </button>
            </>
          )}
        </div>
      )}
      {!bpmn && !current && component && (
        <div className="journeyNote">
          {components.get(component)?.name || 'Компонент изменился'}
          <button onClick={() => filter('')}>Снять фильтр</button>
        </div>
      )}
      {proposal && (
        <div className="journeyNote">
          <AnswerModel runtime={proposal.runtime} />
          <span>Проверьте шаги и развилки перед сохранением.</span>
        </div>
      )}
      {book && outdated && (
        <div className="journeyNote" role="status">
          Код или компоненты изменились. Обновите схему по коду и повторите анализ.
          <button onClick={() => data.setViewMode('architecture')}>К архитектуре</button>
        </div>
      )}
      {!modal && error && (
        <div className="journeyNote" role="alert">
          {error}
          <button disabled={!!busy} onClick={load}>
            <RefreshCw />
            Обновить список
          </button>
        </div>
      )}
      <div className="journeyContent">
        {!book && busy && (
          <div className="journeyEmpty" role="status">
            Загружаю пути…
          </div>
        )}
        {book &&
          (list.length ? (
            <PathBoard items={list} open={open} stale={stale} active={!current && !bpmn} />
          ) : (
            !current && (
              <div className="journeyEmpty">
                <Route />
                {term || component ? (
                  <>
                    <h2>Нет совпадений</h2>
                    <button onClick={reset}>Сбросить фильтры</button>
                  </>
                ) : (
                  <>
                    <h2>Как люди используют проект?</h2>
                    <p>
                      Найдите пути с ИИ или опишите свой. Для каждой цели на холсте появится
                      карточка с действиями, вариантами и результатами.
                    </p>
                  </>
                )}
              </div>
            )
          ))}
        {bpmn && current && (
          <BpmnCanvas
            key={proposal ? 'preview' : book.revision}
            {...{
              items,
              current,
              selected,
              cursor,
              open,
              navigation,
              viewport,
              stale,
              data,
              components,
            }}
          />
        )}
        {!bpmn && current && (
          <PathDetail
            key={current.id + ':' + (proposal ? 'preview' : book.revision)}
            item={current}
            cursor={cursor}
            point={point}
            data={data}
            components={components}
            stale={stale(current)}
          />
        )}
      </div>
      {modal?.ai && <Ask {...{ current, close, busy, error, progress, stop }} submit={suggest} />}
      {modal?.source && (
        <JourneyEditor
          {...{ components, close, busy, error }}
          source={modal.source}
          cursor={current ? cursor : first}
          save={(j, next) => save([j], current?.id, next)}
        />
      )}
    </section>
  )
}
