import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowDownRight,
  ArrowUpLeft,
  Boxes,
  Braces,
  ChevronRight,
  CircleHelp,
  CodeXml,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileCode,
  FolderTree,
  Globe,
  Layers,
  Monitor,
  Network,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  X,
} from 'lucide-react'
import { request } from './store.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { Tool } from './Canvas.jsx'
import { download } from './Source.jsx'
import { latestRequest, neighborhood, overview } from './hierarchy.mjs'
import '../styles/architecture.css'

const titles = { C2: 'Обзор системы', C3: 'Компоненты', C4: 'Файлы', Методы: 'Методы и функции' }
const next = { C2: 'Открыть компоненты', C3: 'Открыть файлы', C4: 'Открыть методы' }
const icon = {
  database: Database,
  client: Monitor,
  service: Server,
  external: Globe,
  file: FileCode,
  method: Braces,
  cache: Layers,
  component: Boxes,
}
const number = (n) => n.toLocaleString('ru-RU')
const label = (e) =>
  ({ CALLS: 'Вызов', IMPORTS: 'Импорт', HTTP_REQUEST: 'HTTP', STARTS: 'Запуск' })[e.type] ||
  e.action
const short = (name) => name.split('/').at(-1)

export function useHierarchy(enabled) {
  const [view, setView] = useState()
  const [selection, pick] = useState('')
  const [dialog, show] = useState()
  const [error, fail] = useState('')
  const [busy, wait] = useState('')
  const [mode, setMode] = useState('once')
  const [navigation] = useState(latestRequest)
  const [preview] = useState(latestRequest)
  const graph = useMemo(() => view && neighborhood(view, selection), [view, selection])
  function close() {
    preview.cancel()
    show(null)
  }
  function cancel() {
    navigation.cancel()
    wait('')
  }
  function load(scope, action = 'view', selected = '') {
    close()
    fail('')
    wait(action)
    const signature = action === 'refresh' ? undefined : view?.signature
    const body = { scope, action, mode, signature, retry: !!view?.analysis }
    return navigation.start(
      (signal) => request('/hierarchy', body, signal),
      (result) => {
        pick(selected)
        setView(result)
        if (mode === 'new' && action === 'analyze') setMode('thread')
      },
      fail,
      () => wait(''),
    )
  }
  function inspect(action, options = {}) {
    show({ action })
    preview.start(
      (signal) =>
        request(
          '/hierarchy',
          { scope: view.scope, signature: view.signature, action, ...options },
          signal,
        ),
      (content) => show({ action, content }),
      (message) => show({ action, message }),
    )
  }
  useEffect(() => {
    if (enabled) load(view?.scope || '', 'refresh', selection)
    return () => {
      navigation.cancel()
      preview.cancel()
    }
  }, [enabled])
  return {
    view,
    graph,
    mode,
    setMode,
    busy,
    error,
    dialog,
    close,
    cancel,
    inspect,
    pick,
    visit: (scope, selected) => load(scope, 'view', selected),
    reload: () => load('', 'refresh'),
    analyze: () => load(view.scope, 'analyze', graph.current?.id),
  }
}

function NodeIcon({ node }) {
  const Icon = node?.uncertain ? CircleHelp : icon[node?.kind] || Boxes
  return <Icon aria-hidden />
}

export function ArchitectureSide({ data, close }) {
  const { view, graph, pick, busy, visit, inspect } = data
  const [filter, setFilter] = useState('')
  const [limit, more] = useState(60)
  useEffect(() => {
    setFilter('')
    more(60)
  }, [view?.scope])
  if (!view) return null
  const rows = view.nodes.filter((n) =>
    [n.name, n.source?.file, n.tech].join(' ').toLowerCase().includes(filter.trim().toLowerCase()),
  )
  return (
    <section className="archSide">
      <button
        disabled={!!busy}
        onClick={() => {
          inspect('find')
          close()
        }}
      >
        <Search />
        Найти файл или метод
      </button>
      <h2>
        {titles[view.level]} <span>{view.nodes.length}</span>
      </h2>
      {view.nodes.length > 9 && (
        <input
          type="search"
          placeholder="Фильтр по уровню"
          aria-label="Фильтр по уровню"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      {!rows.length && <small>{filter ? 'Совпадений нет' : 'Здесь нет вложенных блоков'}</small>}
      {rows.slice(0, limit).map((n) => (
        <div key={n.id} className="archSideRow" data-active={graph.current?.id === n.id}>
          <button
            disabled={!!busy}
            aria-pressed={graph.current?.id === n.id}
            title={n.source?.file || n.name}
            onClick={() => {
              pick(n.id)
              close()
            }}
          >
            <NodeIcon node={n} />
            <span>{n.name}</span>
          </button>
          {n.expandable && (
            <Tool
              icon={ChevronRight}
              label={next[view.level] + ' · ' + n.name}
              disabled={!!busy}
              onClick={() => {
                visit(n.id)
                close()
              }}
            />
          )}
        </div>
      ))}
      {rows.length > limit && (
        <button onClick={() => more(limit + 60)}>Показать ещё · {rows.length - limit}</button>
      )}
      <div className="archMeta">
        <h2>Локальный индекс</h2>
        {Object.entries({
          Файлы: view.stats.files,
          'Методы и функции': view.stats.methods,
          Импорты: view.stats.imports,
          Вызовы: view.stats.calls,
        }).map(([key, n]) => (
          <div key={key}>
            {key}
            <strong>{number(n)}</strong>
          </div>
        ))}
        <button
          disabled={!!busy}
          onClick={() => {
            visit('@support')
            close()
          }}
        >
          <FolderTree />
          Тесты и материалы · {number(view.stats.support)}
        </button>
      </div>
    </section>
  )
}

function Line({ source, data, children }) {
  if (!source) return null
  return (
    <button
      className="archRef"
      title={source.file + ':' + source.line}
      onClick={() => data.inspect('code', source)}
    >
      <CodeXml />
      <span>{children || source.file + ':' + source.line}</span>
    </button>
  )
}

function directionLabel(peers, side) {
  const total = peers.reduce((sum, n) => sum + n.total, 0)
  return (side === 'left' ? 'Входящие' : 'Исходящие') + ' · ' + number(total)
}

function Neighbors({ peers, data, side }) {
  const shown = peers.slice(0, 3)
  const left = side === 'left'
  if (!shown.length)
    return (
      <div className="archNoLinks">
        {left ? 'Входящих связей не найдено' : 'Исходящих связей не найдено'}
      </div>
    )
  return (
    <div className={'archPeers ' + side}>
      <small>{directionLabel(peers, side)}</small>
      {shown.map(({ node, name, total, edge, id }, i) => {
        const y = (i - (shown.length - 1) / 2) * 108
        const ref = left ? edge.refs[0].source : edge.refs[0].target || edge.refs[0].source
        return (
          <div className="archPeer" key={id}>
            <svg
              className="archWire"
              aria-hidden="true"
              viewBox="0 0 60 240"
              preserveAspectRatio="none"
            >
              <path
                d={
                  left
                    ? 'M 0 120 C 32 120 28 ' + (120 - y) + ' 56 ' + (120 - y)
                    : 'M 0 ' + (120 - y) + ' C 32 ' + (120 - y) + ' 28 120 56 120'
                }
              />
              <path d={'M 51 ' + (left ? 115 - y : 115) + ' l 7 5 -7 5'} />
            </svg>
            <button onClick={() => (node ? data.pick(id) : data.inspect('code', ref))} title={name}>
              <span>
                <NodeIcon node={node} />
                <strong>{name}</strong>
              </span>
              <small>
                {edge.count === total ? label(edge) : 'Связи'} · {number(total)}{' '}
                {!node && ' · вне блока'}
              </small>
            </button>
          </div>
        )
      })}
      {peers.length > 3 && <small>Ещё {peers.length - 3} в списке связей</small>}
    </div>
  )
}

function Overview({ columns, data }) {
  const current = data.graph.current
  const names = new Map(data.view.analysis?.blocks.map((b) => [b.id, b.name]))
  return (
    <div className="archOverview" style={{ '--columns': columns.length }}>
      {columns.map((col, i) => (
        <div key={i}>
          {col.map((n) => (
            <div className="archPeer left" key={n.id}>
              {n.rows.map(({ to, count }) => {
                const y = to.y - n.y
                return (
                  <svg
                    className="archWire"
                    key={to.id}
                    viewBox="0 0 60 640"
                    preserveAspectRatio="none"
                    aria-label={n.name + ' → ' + to.name + ' · ' + count}
                  >
                    <path d={'M 0 320 C 32 320 28 ' + (320 + y) + ' 56 ' + (320 + y)} />
                    <path d={'M 51 ' + (315 + y) + ' l 7 5 -7 5'} />
                  </svg>
                )
              })}
              <button
                aria-pressed={n.id === current.id}
                title={n.name}
                onClick={() => data.pick(n.id)}
              >
                <span>
                  <NodeIcon node={n} />
                  <strong>{names.get(n.id) || n.name}</strong>
                </span>
                <small>
                  {names.has(n.id)
                    ? 'ИИ · ' + n.name
                    : n.uncertain
                      ? 'Уточнить подключение'
                      : n.files
                        ? n.tech
                        : 'Обращения · ' + data.graph.weights.get(n.id)}
                </small>
              </button>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function describe({ inputs, outputs, current }) {
  const labels = (peers) =>
    peers
      .slice(0, 3)
      .map((p) => p.name)
      .join(', ') + (peers.length > 3 ? ' и ещё ' + (peers.length - 3) : '')
  if (!inputs.length && !outputs.length) return null
  const lines = []
  if (inputs.length) lines.push('Откуда идут обращения — ' + labels(inputs) + '.')
  if (outputs.length) lines.push('Куда обращается блок — ' + labels(outputs) + '.')
  if (current.expandable)
    lines.push('Файлы · ' + number(current.files) + ' · Методы · ' + number(current.methods))
  return lines.join(' ')
}

function Diagram({ data }) {
  const {
    view,
    graph: { current, inputs, outputs, weights },
    visit,
    inspect,
    pick,
  } = data
  const summary = view.analysis?.blocks.find((b) => b.id === current.id)
  const columns = useMemo(() => overview(view), [view])
  const isolated = view.nodes.filter((n) => !weights.has(n.id) && n.id !== current.id)
  const meta = [
    current.tech || current.languages.join(', '),
    current.files > 0 && 'Файлы · ' + number(current.files),
    current.methods > 0 && 'Методы · ' + number(current.methods),
  ].filter(Boolean)
  return (
    <>
      <div className={'archScene' + (columns ? ' fullOverview' : '')}>
        {columns && <Overview columns={columns} data={data} />}
        <div className="archFlow">
          <Neighbors peers={inputs} side="left" data={data} />
          <div className="archCenter">
            <NodeIcon node={current} />
            <h3>{current.name}</h3>
            <small>{meta.join(' · ')}</small>
            {current.expandable ? (
              <button className="primary" onClick={() => visit(current.id)}>
                {next[view.level]}
                <ChevronRight />
              </button>
            ) : (
              <button className="primary" onClick={() => inspect('code', current.source)}>
                Открыть код
                <CodeXml />
              </button>
            )}
          </div>
          <Neighbors peers={outputs} side="right" data={data} />
        </div>
        {isolated.length > 0 && view.level === 'C2' && (
          <div className="archIsolated">
            <small>Без найденных связей</small>
            {isolated.slice(0, 6).map((n) => (
              <button key={n.id} onClick={() => pick(n.id)}>
                <NodeIcon node={n} />
                {n.name}
              </button>
            ))}
            {isolated.length > 6 && <small>Ещё {isolated.length - 6} в панели проекта</small>}
          </div>
        )}
      </div>
      <div className="archDetails">
        {columns && (
          <div className="archLine archSelected">
            <h2>{current.name}</h2>
            {current.expandable && (
              <button className="primary" onClick={() => visit(current.id)}>
                {next[view.level]}
                <ChevronRight />
              </button>
            )}
          </div>
        )}
        {current.uncertain && (
          <p>
            Есть обращения к ресурсу. Какое подключение используется и сколько за ним экземпляров,
            пока неизвестно.
          </p>
        )}
        {columns && !summary && <p>{describe(data.graph)}</p>}
        {summary && (
          <p>
            <strong>ИИ · {summary.name}</strong> {summary.purpose}
          </p>
        )}
        <Line source={summary?.source || current.source} data={data} />
        <Links data={data} key={current.id} />
      </div>
    </>
  )
}

function Links({ data }) {
  const {
    graph: { current, links },
    view,
  } = data
  const [filter, narrow] = useState('')
  const [limit, more] = useState(16)
  const relations = new Map(view.analysis?.relations.map((r) => [r.id, r.reason]))
  const rows = links.filter((l) =>
    [l.fromName, l.toName, label(l), ...l.refs.map((r) => r.route?.endpoint)]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  )
  if (!links.length) return <p>В индексе нет связей с другими блоками на этом уровне.</p>
  return (
    <>
      <div className="archLine">
        <h2>Связи блока · {links.length}</h2>
        {links.length > 8 && (
          <input
            type="search"
            placeholder="Найти связь"
            aria-label="Найти связь"
            value={filter}
            onChange={(e) => narrow(e.target.value)}
          />
        )}
      </div>
      {!rows.length && <p>По этому фильтру связей нет.</p>}
      {rows.slice(0, limit).map((l) => {
        const Arrow = l.from === current.id ? ArrowDownRight : ArrowUpLeft
        return (
          <details className="archLink" key={l.id}>
            <summary>
              <Arrow />
              <span>
                {l.fromName} <ArrowRight /> {l.toName}
              </span>
              <small>
                {label(l)} · {number(l.count)}
              </small>
            </summary>
            {relations.has(l.id) && (
              <p>
                <strong>ИИ</strong> · {relations.get(l.id)}
              </p>
            )}
            {l.refs.map((ref, i) => (
              <div className="archExamples" key={i}>
                {ref.route && <strong>{ref.route.endpoint}</strong>}
                <Line source={ref.source} data={data} />
                {ref.route &&
                  (ref.route.line !== ref.target?.line || ref.route.file !== ref.target?.file) && (
                    <Line source={ref.route} data={data} />
                  )}
                <Line source={ref.target} data={data} />
                {ref.via && (
                  <Line source={ref.via} data={data}>
                    Через {ref.via.file}:{ref.via.line}
                  </Line>
                )}
              </div>
            ))}
            {l.count > l.refs.length && (
              <small>
                Здесь {l.refs.length} примеров из {number(l.count)}. Все строки есть в JSON.
              </small>
            )}
          </details>
        )
      })}
      {rows.length > limit && (
        <button onClick={() => more(limit + 32)}>Показать ещё · {rows.length - limit}</button>
      )}
    </>
  )
}

function Insight({ data }) {
  const {
    view: { analysis },
    pick,
  } = data
  if (!analysis) return null
  return (
    <section className="archInsight">
      <strong>
        <Sparkles /> Разбор ИИ · {analysis.mode === 'once' ? 'Разовый CLI' : 'Тред проекта'}
      </strong>
      <p>{analysis.summary}</p>
      {analysis.coverage && (
        <small>
          В выборке ИИ · Блоки {analysis.coverage.nodes} из {data.view.nodes.length} · Связи{' '}
          {analysis.coverage.links} из {data.view.links.length}
        </small>
      )}
      <details>
        <summary>
          Объяснения блоков · {analysis.blocks.length} · Вопросы для проверки ·{' '}
          {analysis.hypotheses.length}
        </summary>
        {analysis.blocks.map((b) => (
          <div key={b.id}>
            <button onClick={() => pick(b.id)}>
              {b.name}
              <ChevronRight />
            </button>
            <p>{b.purpose}</p>
            <Line source={b.source} data={data} />
          </div>
        ))}
        {!!analysis.hypotheses.length && <h3>Вопросы для проверки</h3>}
        {analysis.hypotheses.map((h, i) => (
          <div key={i}>
            <p>{h.question}</p>
            <Line source={h.source} data={data} />
          </div>
        ))}
      </details>
    </section>
  )
}

function Find({ data }) {
  const [query, setQuery] = useState('')
  const [results, show] = useState()
  const [error, fail] = useState('')
  useEffect(() => {
    const search = latestRequest()
    fail('')
    show(null)
    if (!query.trim()) return
    const timer = setTimeout(
      () =>
        search.start(
          (signal) =>
            request(
              '/hierarchy',
              { signature: data.view.signature, action: 'search', query },
              signal,
            ),
          show,
          fail,
        ),
      180,
    )
    return () => {
      clearTimeout(timer)
      search.cancel()
    }
  }, [query, data.view.signature])
  return (
    <>
      <input
        autoFocus
        type="search"
        aria-label="Поиск по проекту"
        placeholder="Путь, имя метода или HTTP-маршрут"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && <p className="danger">{error}</p>}
      {results && (
        <small>
          {results.length === 100 ? 'Первые 100 совпадений' : 'Найдено · ' + results.length}
        </small>
      )}
      {results?.map((r, i) => (
        <button
          className="archResult"
          key={i}
          onClick={() => (r.method ? data.visit(r.scope, r.method) : data.inspect('code', r))}
        >
          <FileCode />
          <span>
            {r.name || short(r.file)}
            <small>
              {r.file}:{r.line}
            </small>
          </span>
        </button>
      ))}
    </>
  )
}

function Inspect({ data, report }) {
  const {
    dialog: { action, content, message },
    close,
    view,
  } = data
  const title = {
    packet: 'Что получит ИИ',
    code: 'Строка в исходнике',
    find: 'Найти файл или метод',
  }[action]
  return (
    <SheetDialog className="archDialog" title={title} close={close}>
      {action === 'find' ? (
        <Find data={data} />
      ) : message ? (
        <p className="danger">{message}</p>
      ) : !content ? (
        <p role="status">Загружаю…</p>
      ) : action === 'packet' ? (
        <>
          <p>
            Срез для этого уровня. Блоки · {content.nodes.length} из {content.totalNodes}. Связи ·{' '}
            {content.links.length} из {content.totalLinks}.
          </p>
          <small>
            К этим данным добавятся инструкции анализа и правила для{' '}
            {view.languages.join(', ') || 'проекта'}. В режиме треда Codex учитывает историю
            диалога.
          </small>
          <pre>{JSON.stringify(content, null, 2)}</pre>
          <button className="primary" onClick={data.analyze}>
            Отправить в Codex
          </button>
        </>
      ) : (
        <>
          <strong>
            {content.file}:{content.line}
          </strong>
          <pre>
            {content.lines.map((line, i) => (
              <span key={i} data-hit={i + content.start === content.line}>
                <b>{i + content.start}</b>
                {line}
                {'\n'}
              </span>
            ))}
          </pre>
          <div className="archLine">
            <button onClick={() => data.visit('file:' + content.file)}>К методам файла</button>
            <button
              className="primary"
              onClick={() =>
                request('/open', { file: content.file, line: content.line }).catch((e) => {
                  close()
                  report(e.message)
                })
              }
            >
              <ExternalLink />В VS Code
            </button>
          </div>
        </>
      )}
    </SheetDialog>
  )
}

export function Architecture({ data, version, copy, report }) {
  const {
    view,
    graph,
    dialog,
    busy,
    error,
    inspect,
    mode,
    setMode,
    visit,
    reload,
    cancel,
    analyze,
  } = data
  const scroll = useRef()
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
  }, [view?.scope, graph?.current?.id])
  if (!view)
    return (
      <div className="archEmpty" role="status">
        {error || 'Собираю локальный индекс и сопоставляю связи…'}
        {error && <button onClick={reload}>Повторить</button>}
      </div>
    )
  const stale = version && version !== view.version
  const { trail, level } = view
  const working = busy === 'analyze'
  const downloadMap = () =>
    request('/hierarchy', { action: 'export', signature: view.signature })
      .then((map) => download('architecture-index.json', JSON.stringify(map)))
      .catch((e) => report(e.message))
  return (
    <section className="arch" ref={scroll} aria-label="Архитектура по коду">
      <div className="archToolbar">
        <div className="archTrail">
          {trail.map((n, i) => (
            <React.Fragment key={n.id}>
              {i !== 0 && <ChevronRight />}
              {i === trail.length - 1 ? (
                <strong>{n.name}</strong>
              ) : (
                <button disabled={!!busy} onClick={() => visit(n.id, trail[i + 1].id)}>
                  {n.name}
                </button>
              )}
            </React.Fragment>
          ))}
        </div>
        <Tool
          icon={Search}
          label="Поиск по всему проекту"
          disabled={!!busy}
          onClick={() => inspect('find')}
        />
        <button disabled={!!busy} onClick={downloadMap} title={view.path}>
          <Download /> JSON
        </button>
      </div>
      <div className="archLine archTitle">
        <h2>
          {titles[level]}{' '}
          <small>
            {level === 'Методы' ? null : level} · {view.nodes.length}
          </small>
        </h2>
        {working ? (
          <button onClick={cancel}>
            <X />
            Остановить анализ
          </button>
        ) : (
          <div className="archRun">
            <select
              aria-label="Режим Codex"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              disabled={!!busy}
            >
              <option value="once">Разовый CLI</option>
              <option value="thread">{view.thread ? 'Продолжить тред' : 'Тред проекта'}</option>
              {view.thread && <option value="new">Новый тред</option>}
            </select>
            <button
              className="primary"
              disabled={!!busy || !graph.current || stale}
              onClick={analyze}
            >
              <Sparkles />
              {view.analysis ? 'Повторить разбор' : 'Разобрать с ИИ'}
            </button>
          </div>
        )}
      </div>
      <div className="archCaption">
        <small>Связи из кода. ИИ получит фрагменты этого уровня по кнопке.</small>
        <button onClick={() => inspect('packet')} disabled={!!busy || stale}>
          Что получит ИИ
        </button>
      </div>
      {(error || stale) && (
        <div role="alert" className="archNotice">
          <span>{error || 'Исходники изменились. Открыта предыдущая версия.'}</span>
          <button disabled={!!busy} onClick={reload}>
            <RefreshCw />
            Обновить обзор
          </button>
        </div>
      )}
      {busy && (
        <p role="status" className="archNotice">
          {working ? 'Codex сверяет связи с кодом и правилами языков…' : 'Обновляю индекс…'}
        </p>
      )}
      <div inert={!!busy}>
        <Insight data={data} />
        {graph.current ? (
          <Diagram data={data} />
        ) : (
          <div className="archEmpty">
            <Network />
            {level === 'Методы'
              ? 'В этом файле методы не распознаны.'
              : 'Для этого уровня нет блоков с кодом.'}
            {level === 'Методы' ? (
              <Line data={data} source={{ file: view.scope.slice(5), line: 1 }} />
            ) : (
              <button onClick={() => visit('@support')}>Открыть тесты и материалы</button>
            )}
          </div>
        )}
      </div>
      <details className="archIndex">
        <summary>
          Об индексе · Неоднозначные и пропущенные связи · {view.stats.unresolved} · Ошибки ·{' '}
          {view.errors.length}
        </summary>
        {view.errors.map((text, i) => (
          <p key={i}>{text}</p>
        ))}
        <p>
          Стрелки показывают статические совпадения. Частоту исполнения по ним определить нельзя.
          Скрытые файлы, секреты, зависимости, двоичные файлы и исключённые каталоги пропущены.
        </p>
        <p>Правила для ИИ · {view.languages.join(', ') || 'Общие'}</p>
        {view.gaps.length > 0 && (
          <details>
            <summary>
              Строки для проверки по всему проекту · {view.gaps.length} из {view.stats.unresolved}
            </summary>
            {view.gaps.map((g, i) => (
              <Line data={data} key={i} source={{ file: g.file, line: g.line }}>
                {label(g) || g.type} · {g.file}:{g.line}
                {g.candidates > 1 ? ' · вариантов ' + g.candidates : ''}
              </Line>
            ))}
          </details>
        )}
        <button title="Скопировать путь" onClick={() => copy(view.path)}>
          <Copy />
          {view.path}
        </button>
      </details>
      {dialog && <Inspect data={data} report={report} />}
    </section>
  )
}
