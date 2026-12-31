import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowDownRight,
  ArrowUpLeft,
  ChevronRight,
  CodeXml,
  ExternalLink,
  FileCode,
  FolderTree,
  Network,
  Workflow,
  Route,
  Search,
  Info,
  Sparkles,
  X,
} from 'lucide-react'
import { request } from './store.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { Badge, Tool } from './Canvas.jsx'
import { FileTree } from './Scan.jsx'
import { AnalysisOption } from './ProjectPicker.jsx'
import { AnswerModel } from './ModelPicker.jsx'
import { explainLine } from './code/Replay.jsx'
import { ChangeExplanation } from './Changes.jsx'
import {
  latestRequest,
  neighborhood,
  shortName,
  scopeTitle,
  groupConnections,
  relationName as label,
} from './hierarchy.mjs'

export const titles = { C1: 'Контекст', C2: 'Приложения и сервисы', C3: 'Компоненты', C4: 'Файлы' }
const next = {
  C1: 'Открыть приложения',
  C2: 'Открыть компоненты',
  C3: 'Открыть файлы',
  C4: 'Открыть методы',
}
const number = (n) => n.toLocaleString('ru-RU')
const short = (name) => name.split('/').at(-1)

const levels = [
  ['C1', 'Контекст'],
  ['C2', 'Приложения'],
  ['C3', 'Компоненты'],
  ['C4', 'Код'],
]

export function LevelNavigation({ data, onNavigate }) {
  const { view, busy, visit, inspect } = data
  function select(level) {
    onNavigate?.()
    if (level === 'C1') return data.overview('@context')
    if (level === 'C2') return data.overview('')
    if (level === 'C3' && view.systemId) {
      const target = view.trail[2]?.id || view.nodes.find((node) => node.child)?.child
      if (target) return visit(target)
    }
    if (level === 'C3' && view.trail[2] && view.trail[2].id !== '@support')
      return data.overview(view.trail[2].id)
    inspect('destinations', { level })
  }
  return (
    <>
      <div className="mapViews" role="group" aria-label="Вид холста">
        <button
          title="Архитектура"
          aria-label="Архитектура"
          aria-pressed={!data.journeys}
          onClick={() => data.setViewMode('architecture')}
        >
          <Network />
          <span>Архитектура</span>
        </button>
        <button
          title="CJM · Пользовательские пути"
          aria-label="CJM"
          aria-pressed={data.viewMode === 'journeys'}
          disabled={!view || !!busy}
          onClick={() => data.setViewMode('journeys')}
        >
          <Route />
          <span>CJM</span>
        </button>
        <button
          title="BPMN · Бизнес-процессы"
          aria-label="BPMN"
          aria-pressed={data.viewMode === 'bpmn'}
          disabled={!view || !!busy}
          onClick={() => data.setViewMode('bpmn')}
        >
          <Workflow />
          <span>BPMN</span>
        </button>
      </div>
      {!data.journeys && (
        <nav className="levelNavigation" aria-label="Уровни схемы">
          {levels.map(([level, name]) => (
            <button
              key={level}
              disabled={!view || !!busy}
              aria-label={level + ' ' + name}
              title={level + ' · ' + name}
              aria-current={view?.level === level ? 'step' : undefined}
              onClick={() => select(level)}
            >
              {level} <span>{name}</span>
            </button>
          ))}
        </nav>
      )}
    </>
  )
}

function Destinations({ data, rows }) {
  const [query, search] = useState('')
  const [limit, more] = useState(40)
  const current = data.view.trail[data.dialog.level === 'C4' ? 3 : 2]?.id
  const app = data.view.trail[2]?.id
  const priority = (r) => (r.id === current ? 2 : app && r.parentId === app ? 1 : 0)
  const matches = rows
    .filter((r) => [r.parent, r.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => priority(b) - priority(a))
  return (
    <>
      {data.dialog.level === 'C4' && (
        <p>
          Откройте компонент, чтобы увидеть его файлы. Внутри файла можно перейти к классам и
          методам.
        </p>
      )}
      {rows.length > 8 && (
        <input
          type="search"
          autoFocus
          aria-label="Найти блок"
          placeholder="Найти блок"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            more(40)
          }}
        />
      )}
      {!matches.length && (
        <small>
          {query
            ? 'Совпадений нет'
            : 'Для этого уровня пока нет блоков. Можно открыть файл в дереве слева.'}
        </small>
      )}
      {matches.slice(0, limit).map((r) => (
        <button
          key={r.id}
          className="archResult"
          aria-current={r.id === current ? 'location' : undefined}
          onClick={() => data.visit(r.id)}
        >
          <span>
            {shortName(r.name)}
            {r.id === current ? ' · Открыт' : ''}
            <small>
              {r.tables
                ? 'Таблиц · ' + r.count
                : r.parent
                  ? shortName(r.parent) + ' · файлов ' + r.count
                  : 'Компонентов · ' + r.count}
            </small>
          </span>
          <ChevronRight />
        </button>
      ))}
      {matches.length > limit && <button onClick={() => more(limit + 40)}>Показать ещё</button>}
    </>
  )
}

export function MapSide({ data, close, children }) {
  const { view, busy, inspect, visit } = data
  const [records, set] = useState([])
  const [error, fail] = useState('')
  useEffect(() => {
    if (!view) return
    const channel = latestRequest()
    channel.start(
      (signal) =>
        request(
          '/hierarchy',
          { action: 'inventory', signature: view.signature, snapshot: data.snapshot },
          signal,
        ),
      (result) => {
        fail('')
        set(result)
      },
      fail,
    )
    return () => channel.cancel()
  }, [view?.signature])
  const paths = useMemo(() => records.map((f) => f.file), [records])
  if (!view) return null
  function open(file) {
    if (busy) return
    const record = records.find((n) => n.file === file)
    if (record) visit(record.id)
    close()
  }
  return (
    <section className="fileSide">
      <button
        onClick={() => {
          inspect('find')
          close()
        }}
      >
        <Search />
        Файл, класс, метод или таблица
      </button>
      <h2>
        Файлы проекта <small>{number(view.stats.files)}</small>
      </h2>
      {error && <p className="danger">{error}</p>}
      <FileTree paths={paths} results={records} active={view.file} inspect={open} browsing />
      <details className="archMeta">
        <summary>Локальный индекс</summary>
        {Object.entries({
          Файлы: view.stats.files,
          'Классы и типы': view.stats.classes,
          'Методы и функции': view.stats.methods,
          Импорты: view.stats.imports,
          Вызовы: view.stats.calls,
        }).map(([k, n]) => (
          <div key={k}>
            {k}
            <strong>{number(n)}</strong>
          </div>
        ))}
        <button
          disabled={!!busy}
          onClick={() => {
            inspect('index')
            close()
          }}
        >
          <Info />
          Проверить связи · {view.stats.unresolved}
        </button>
        <button
          disabled={!!busy}
          onClick={() => {
            visit('@support')
            close()
          }}
        >
          <FolderTree />
          Тесты и материалы
        </button>
        {children}
      </details>
    </section>
  )
}
function outlineName(view) {
  if (view.tableCount) return 'Сущности'
  if (view.level !== 'C4' || view.design) return 'Блоки уровня'
  if (!view.methods) return 'Файлы компонента'
  return view.className ? 'Методы' : 'Объявления в файле'
}

export function Outline({ data }) {
  const { view, graph, pick, busy, visit, shown } = data
  const selected = view.canvas ? data.state.selection : graph.current?.id
  const [filter, setFilter] = useState('')
  const [limit, more] = useState(60)
  useEffect(() => {
    setFilter('')
    more(60)
  }, [view?.scope])
  if (!view) return null
  const finding = !!view.tableIndex
  const placeholder = view.tableCount ? 'Таблица, класс или поле' : 'Фильтр по уровню'
  const query = filter.trim().toLowerCase()
  function matchingField(n) {
    const fields = n.fields || n.columns?.flatMap((c) => [c.name, c.member])
    return query && fields?.find((name) => name?.toLowerCase().includes(query))
  }
  const rows = (finding ? view.tableIndex : view.nodes)
    .filter((n) => !view.tableCount || !n.body)
    .filter((n) => {
      const names = [n.name, n.source?.file, n.tech, n.area, n.entity]
      return names.join(' ').toLowerCase().includes(query) || matchingField(n)
    })
    .sort((a, b) => Number(!!shown?.has(b.id)) - Number(!!shown?.has(a.id)))
  return (
    <section className="archSide" data-catalog={!!view.tableCount}>
      <h2>
        {outlineName(view)}
        <span>{rows.length}</span>
        {view.canGroupTables && (
          <button
            disabled={!!busy || !!view.review}
            className="regroupTables"
            onClick={data.regroup}
            title="ИИ получит имена таблиц и файлов без содержимого базы"
          >
            <Sparkles />
            {view.analysis?.tableAreas ? 'Уточнить с ИИ' : 'Сгруппировать с ИИ'}
          </button>
        )}
      </h2>
      {(view.nodes.length > 9 || !!view.tableCount) && (
        <input
          type="search"
          placeholder={placeholder}
          aria-label={placeholder}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      {!rows.length && <small>{filter ? 'Совпадений нет' : 'Здесь нет вложенных блоков'}</small>}
      {rows.slice(0, limit).map((n) => (
        <div key={n.id} className="archSideRow" data-active={selected === n.id}>
          <button
            disabled={!!busy}
            aria-pressed={selected === n.id}
            title={n.source?.file || n.name}
            onClick={() => {
              if (finding) return visit(n.scope, n.id)
              if (n.contextSystem || n.kind === 'area') return visit(n.id)
              pick(n.id)
              if (n.kind === 'table') data.inspect('links', { id: n.id })
            }}
          >
            <Badge kind={finding ? 'table' : n.kind} />
            <span>
              {(!n.sourceName &&
                view.analysis?.blocks.find((b) => b.id === n.id && n.kind === 'component')?.name) ||
                shortName(n.name)}
            </span>
            {!!view.tableCount && <small>{matchingField(n) || n.entity?.split('.').at(-1)}</small>}
            {n.kind === 'area' && <small>{n.tableCount}</small>}
            {!view.tableCount &&
              n.kind !== 'area' &&
              shown?.has(n.id) &&
              !n.delta &&
              !n.planned && <small className="shownOnMap">На схеме</small>}
            {n.delta && (
              <small>{{ added: 'Новый', removed: 'Удалён', changed: 'Изменён' }[n.delta]}</small>
            )}
            {n.planned && <small>В плане</small>}
          </button>
          {n.expandable && (
            <Tool
              icon={ChevronRight}
              label={
                (view.design || n.contextSystem
                  ? 'Открыть'
                  : n.tableCount
                    ? 'Открыть таблицы'
                    : n.kind === 'file'
                      ? 'Открыть файл'
                      : next[view.level]) +
                ' · ' +
                n.name
              }
              disabled={!!busy}
              onClick={() => {
                visit(n.child || n.id)
              }}
            />
          )}
        </div>
      ))}
      {rows.length > limit && (
        <button onClick={() => more(limit + 60)}>Показать ещё · {rows.length - limit}</button>
      )}
    </section>
  )
}
export function Line({ source, data, children }) {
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

function explanationTarget(data, range) {
  const { view, state, dialog } = data
  if (range) {
    const { file, line, end, signature, version, snapshot } = range
    const name = end > line ? 'Строки ' + line + '–' + end : 'Строка ' + line
    return { name, body: { file, line, end, signature, version, snapshot } }
  }
  if (view.design || dialog?.items || data.following || data.busy || state.playing) return
  const id = dialog?.id || state.selection
  const node = view.nodes.find((item) => item.id === id)
  if (id && (!node?.source || node.planned || node.delta === 'removed')) return
  if (!id && (!view.scope || view.scope.startsWith('@'))) return
  const selection = id || view.scope
  const scope = id ? view.scope : view.trail.at(-2)?.id
  const { version, signature } = view
  const name = node?.name || view.trail.at(-1)?.name
  const purpose = view.analysis?.blocks.find((block) => block.id === id)?.purpose
  const selectedFile = node?.kind === 'file' && node.source.file
  const openFile = !id && !view.className && view.file
  const finding = view.architect?.notes?.find(
    (note) => note.kind === 'finding' && note.source.file === (selectedFile || openFile),
  )
  const body = { selection, scope, version, signature, snapshot: data.snapshot }
  return { name, body, purpose: purpose || node?.description || finding?.text }
}

export function FocusExplanation({ data, range }) {
  const target = explanationTarget(data, range)
  if (!target) return null
  const chosen = !!range || data.state.explain || !!data.dialog?.id
  const automatic = data.view.builder === 'architect' && !!chosen
  // Смена модели отменяет таймер и незавершённый запрос прежнего пояснения.
  const key = JSON.stringify([target.body, automatic, data.explanationModel])
  return <SelectionAnswer key={key} data={data} automatic={automatic} {...target} />
}

function AnswerSources({ sources, data, body }) {
  const files = Map.groupBy(sources, (source) => source.file)
  return Array.from(files, ([file, rows]) => (
    <div key={file} className="answerSources" role="group" aria-label={file}>
      <small title={file}>{short(file)}</small>
      {rows.map(({ line }) => (
        <button
          key={line}
          aria-label={'Стр. ' + line + ' · ' + file}
          title={file + ':' + line}
          onClick={() =>
            data.inspect('code', {
              file,
              line,
              snapshot: body.snapshot,
              signature: body.signature,
              version: body.version,
            })
          }
        >
          Стр. {line}
        </button>
      ))}
    </div>
  ))
}

function SelectionAnswer({ data, automatic, body, name, purpose }) {
  const [mode, setMode] = useState(automatic ? 'auto' : 'cache')
  const [answer, show] = useState()
  const [error, fail] = useState('')
  const panel = useRef()
  const pending = mode === 'auto' || mode === 'ask'
  useLayoutEffect(() => {
    const dock = panel.current.closest('.dockBody')
    if (dock) dock.scrollTop = 0
  }, [])
  useEffect(() => {
    if (mode === 'idle') return
    const channel = latestRequest()
    const payload = {
      action: 'explain-selection',
      ...body,
      settings: data.explanationModel,
      generate: pending,
    }
    // При быстром переходе по дереву отправляем только последний выбор.
    const timer = setTimeout(
      () => {
        channel.start(
          (signal) => request('/hierarchy', payload, signal),
          show,
          (message) => pending && fail(message),
          () => setMode('idle'),
        )
      },
      mode === 'auto' ? 550 : 0,
    )
    return () => {
      clearTimeout(timer)
      channel.cancel()
    }
  }, [mode])
  return (
    <section ref={panel} className="selectionAnswer" aria-label="Пояснение ИИ">
      <div className={data.codeInCenter ? 'archLine' : undefined}>
        <h2>
          <Sparkles aria-hidden />
          {name}
        </h2>
        {data.codeInCenter && (
          <Tool icon={X} label="Закрыть подробности" onClick={data.back || data.close} />
        )}
      </div>
      {purpose && !answer?.what && <p>{purpose}</p>}
      {answer?.what && (
        <div aria-live="polite">
          <p>{answer.what}</p>
          <p>
            <strong>Зачем здесь</strong> {answer.why}
          </p>
          {answer.connections && (
            <p>
              <strong>Связи</strong> {answer.connections}
            </p>
          )}
          <AnswerSources sources={answer.sources} data={data} body={body} />
          <AnswerModel runtime={answer.runtime} />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {pending && (
        <div className="archLine">
          <span role="status">Codex готовит пояснение…</span>
          <button onClick={() => setMode('idle')}>Отменить</button>
        </div>
      )}
      {!pending && !answer?.what && (
        <>
          {!automatic && <small>Codex получит фрагменты кода и данные о связях.</small>}
          <button
            onClick={() => {
              fail('')
              setMode('ask')
            }}
          >
            {error ? 'Повторить запрос' : 'Объяснить с ИИ'}
          </button>
        </>
      )}
    </section>
  )
}

function Links({ data, expanded = false }) {
  const {
    graph: { current, links: raw },
    view,
  } = data
  const links = useMemo(() => groupConnections(raw), [raw])
  const [filter, narrow] = useState('')
  const [limit, more] = useState(16)
  const relations = new Map(view.analysis?.relations.map((r) => [r.id, r.reason]))
  const rows = links.filter((l) =>
    [
      l.fromName,
      l.toName,
      label(l),
      ...l.refs.flatMap((r) => [r.route?.endpoint, r.source?.file, r.target?.file]),
    ]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  )
  if (!links.length) return <p>В индексе нет связей с другими блоками на этом уровне.</p>
  return (
    <>
      <div className="archLine">
        <h2>Связи · {links.length}</h2>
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
        const boundary = data.dialog?.boundary
        const canShow = view.canvas && !data.dialog?.parent && l.delta !== 'removed'
        const Arrow = (boundary ? boundary === 'outputs' : l.from === current?.id)
          ? ArrowDownRight
          : ArrowUpLeft
        return (
          <details
            className="archLink"
            key={JSON.stringify([l.from, l.to, l.type, l.action, l.id])}
            open={expanded || undefined}
          >
            <summary>
              <Arrow />
              <span>
                {shortName(l.fromName)} <ArrowRight /> {shortName(l.toName)}
              </span>
              <small>
                {l.planned
                  ? 'В плане'
                  : (['READS', 'WRITES'].includes(l.type) ? l.action : label(l)) +
                    ' · ' +
                    number(l.count)}
              </small>
            </summary>
            {canShow && (
              <button
                className="archRef"
                onClick={() => {
                  if (boundary) data.close()
                  const selection = boundary ? (boundary === 'inputs' ? l.to : l.from) : current?.id
                  data.change({
                    selection,
                    code: false,
                    playing: false,
                    position: Infinity,
                    highlight: l.id,
                    revealed: [...new Set([...(data.state.revealed || []), l.from, l.to])],
                  })
                }}
              >
                Показать на схеме <ChevronRight />
              </button>
            )}
            {l.planned && <p>{label(l)} · в плане</p>}
            {l.inferred && l.type === 'ENTRY' && (
              <small>Роль предполагается по коду интерфейса.</small>
            )}
            {l.ids
              .filter((id) => relations.has(id))
              .map((id) => (
                <p key={id}>
                  <strong>ИИ</strong> · {relations.get(id)}
                </p>
              ))}
            {l.delta && (
              <small>
                {
                  {
                    added: 'Новая связь',
                    changed: 'Изменилось число обращений',
                    removed: 'Связь удалена. Номера строк относятся к прежней версии.',
                  }[l.delta]
                }
              </small>
            )}
            {l.delta !== 'removed' &&
              l.refs.map((ref, i) => (
                <div className="archExamples" key={i}>
                  {ref.architect && <small>Вывод ИИ · сверьте по исходникам</small>}
                  {ref.route && (
                    <strong>
                      {ref.route.endpoint}
                      {ref.route.fallback ? ' · общий обработчик Axum' : ''}
                    </strong>
                  )}
                  <Line source={ref.source} data={data} />
                  {ref.statement && (
                    <Line source={ref.statement} data={data}>
                      SQL в константе · {ref.statement.file}:{ref.statement.line}
                    </Line>
                  )}
                  {ref.route &&
                    (ref.route.line !== ref.target?.line ||
                      ref.route.file !== ref.target?.file) && (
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
            {l.delta !== 'removed' && !l.planned && l.count > l.refs.length && (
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

export function Insight({ data, full }) {
  const {
    view: { analysis },
    pick,
  } = data
  if (!analysis) return null
  return (
    <section className="archInsight">
      <strong>
        <Sparkles /> {analysis.tableAreas ? 'Как сгруппированы таблицы' : 'Объяснение связей'}
      </strong>
      {!full && <p>{analysis.summary}</p>}
      {analysis.coverage && (
        <small>
          В выборке ИИ · Блоки {analysis.coverage.nodes} из {data.view.nodes.length} · Связи{' '}
          {analysis.coverage.links} из {data.view.links.length}
        </small>
      )}
      <details>
        <summary>
          {analysis.tableAreas
            ? 'Назначение областей · ' + analysis.tableAreas.length
            : 'Объяснения блоков · ' +
              analysis.blocks.length +
              ' · Вопросы для проверки · ' +
              analysis.hypotheses.length}
        </summary>
        {analysis.blocks.map((b) => (
          <div key={b.id}>
            <button
              onClick={() => {
                data.close()
                if (analysis.tableAreas) data.visit(b.id)
                else pick(b.id)
              }}
            >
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
              { signature: data.view.signature, snapshot: data.snapshot, action: 'search', query },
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
        placeholder="Файл, метод, таблица или маршрут"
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
        <button className="archResult" key={i} onClick={() => data.visit(r.scope, r.method)}>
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

function columnExplanation(view, content) {
  if (!view.tableCount) return
  const fields = []
  for (const table of view.nodes)
    for (const field of table.columns || [])
      if (field.source.file === content.file && field.source.line === content.line) {
        const type = field.type ? ' (' + field.type + ')' : ''
        fields.push(table.name + '.' + field.name + type)
      }
  if (fields.length) return 'Эта строка определяет ' + fields.join(', ') + '.'
}

function CodeExcerpt({ content }) {
  const snippet = useRef(null)
  useLayoutEffect(() => {
    const box = snippet.current
    const target = box?.querySelector('[data-hit="true"]')
    if (!target) return
    const reveal = () => {
      box.scrollTop = target.offsetTop - box.clientHeight / 3
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(box)
    reveal()
    return () => observer.disconnect()
  }, [content])
  return (
    <pre
      ref={snippet}
      className="mapCode"
      tabIndex={0}
      role="region"
      aria-label="Исходный код с выделением"
    >
      {content.lines.map((line, i) => (
        <span
          key={i}
          data-hit={i + content.start >= content.line && i + content.start <= content.end}
        >
          <b>{i + content.start}</b>
          <code>{line}</code>
        </span>
      ))}
    </pre>
  )
}

export function Inspect({ data, report }) {
  const {
    dialog: { action, content, message },
    codeInCenter,
    close,
    view,
  } = data
  return (
    <div className="inspectBody">
      {action === 'find' ? (
        <Find data={data} />
      ) : message ? (
        <p className="danger">{message}</p>
      ) : !content ? (
        <p role="status">Загружаю…</p>
      ) : action === 'destinations' ? (
        <Destinations data={data} rows={content} />
      ) : action === 'packet' ? (
        <>
          <p>
            Срез для этого уровня. Блоки · {content.nodes.length} из {content.totalNodes}. Связи ·{' '}
            {content.links.length} из {content.totalLinks}.
          </p>
          <small>
            К этим данным добавятся инструкции анализа и правила для{' '}
            {view.languages.join(', ') || 'проекта'}.
          </small>
          <pre>{JSON.stringify(content, null, 2)}</pre>
        </>
      ) : (
        <>
          <FocusExplanation data={data} range={content} />
          {content.line === content.end && content.change && (
            <div className="changeLog">
              <ChangeExplanation row={content.change} />
            </div>
          )}
          {content.line === content.end && !content.change && (
            <p>
              {columnExplanation(view, content) ||
                explainLine(content.lines[content.line - content.start], {
                  name: content.file,
                  module: true,
                  language: content.language,
                  continuation: content.lines.slice(content.line - content.start + 1),
                })}
            </p>
          )}
          {!codeInCenter && <CodeExcerpt content={content} />}
          <div className="archLine">
            {!codeInCenter && (
              <button
                onClick={() => {
                  data.fileMode(false)
                  data.visit('file:' + content.file)
                }}
              >
                Открыть файл на схеме
              </button>
            )}
            <button
              className={codeInCenter ? undefined : 'primary'}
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
    </div>
  )
}

export function MapDialog({ data }) {
  const { dialog, view, close, inspect, reload } = data
  const [ai, enable] = useState(dialog.ai ?? view.builder === 'architect')
  const [depth, setDepth] = useState(data.depth)
  if (data.journeys && dialog.action === 'code') {
    const { content, message } = dialog
    return (
      <SheetDialog
        title={content ? content.file + ':' + content.line : 'Исходный код'}
        className="archDialog"
        close={close}
      >
        {message ? (
          <p role="alert">{message}</p>
        ) : content ? (
          <>
            <div className="inspectBody">
              <CodeExcerpt content={content} />
            </div>
            <button
              className="primary"
              onClick={() => {
                data.setViewMode('architecture')
                data.visit('file:' + content.file)
              }}
            >
              Открыть файл на схеме
            </button>
          </>
        ) : (
          <p role="status">Загружаю…</p>
        )}
      </SheetDialog>
    )
  }
  if (dialog.action === 'refresh')
    return (
      <SheetDialog title="Проверить проект" className="archDialog scanProgressDialog" close={close}>
        <p>Контур сверит код со схемой. Вы увидите изменения до их применения.</p>
        <AnalysisOption
          value={ai}
          change={enable}
          depth={depth}
          choose={setDepth}
          previous={view.architect}
        />
        <button className="primary" onClick={() => reload(ai, depth)}>
          {ai ? 'Построить с ИИ-архитектором' : 'Построить без ИИ'}
        </button>
      </SheetDialog>
    )
  if (dialog.action === 'index')
    return (
      <SheetDialog title="Связи для проверки" className="archDialog" close={close}>
        <p>Стрелки показывают места в коде. По ним нельзя определить частоту вызовов.</p>
        <p>
          Не удалось однозначно определить цель · {view.stats.unresolved}. Из них SQL без
          подтверждённого подключения · {view.stats.unboundSQL}. Такие запросы не создают базы на
          схеме.
        </p>
        {view.errors.map((text, i) => (
          <p className="danger" key={i}>
            {text}
          </p>
        ))}
        <small>Правила анализа · {view.languages.join(', ') || 'Общие'}</small>
        <button onClick={() => inspect('packet')}>Выборка для диалога на этом уровне</button>
        <small>
          При сборке схемы ИИ-архитектор может запросить фрагменты других файлов проекта.
        </small>
        <small>Локальный файл · {view.path}</small>
        {view.gaps.map((g, i) => (
          <Line data={data} key={i} source={g}>
            {g.type === 'SQL' ? 'SQL без привязки' : label(g)} · {g.file}:{g.line}
            {g.candidates > 1 ? ' · вариантов ' + g.candidates : ''}
          </Line>
        ))}
      </SheetDialog>
    )
  return null
}

function ForeignKey({ node, relation, data }) {
  const from = relation.incoming ? relation.name : node.name
  const to = relation.incoming ? node.name : relation.name
  const fields = (table, names) => names.map((name) => table + '.' + name).join(', ')
  return (
    <div className="foreignKey">
      <button disabled={!!data.busy} onClick={() => data.visit(relation.scope, relation.id)}>
        <span>{fields(from, relation.fields)}</span>
        <strong>→ {fields(to, relation.keys)}</strong>
      </button>
      <Line source={relation.source} data={data}>
        Внешний ключ · стр. {relation.source.line}
      </Line>
    </div>
  )
}

function TableFields({ node, data }) {
  const outgoing = node.relations?.filter((r) => !r.incoming) || []
  const foreign = new Set(outgoing.flatMap((r) => r.fields))
  const primary = new Set(node.primary)
  return node.columns.map((column) => (
    <Line key={column.name} source={column.source} data={data}>
      <strong>{column.name}</strong>
      {primary.has(column.name) && <abbr title="Первичный ключ">PK</abbr>}
      {foreign.has(column.name) && <abbr title="Внешний ключ">FK</abbr>}
      <small>{column.type}</small>
    </Line>
  ))
}

export function TableColumns({ node, data }) {
  const [links, showLinks] = useState(false)
  const relations = node.relations || []
  const entity = node.entity?.split('.').at(-1)
  const origin = node.origin || 'SQL'
  function showCatalog() {
    if (node.database !== data.view.scope) return data.visit(node.database)
    data.close()
    data.pick('')
  }
  return (
    <section className="tableColumns" aria-label="Структура сущности">
      <button className="catalogBack" onClick={showCatalog}>
        <ArrowLeft /> Все сущности
      </button>
      <h2>{node.name}</h2>
      <small>{[origin, node.schema, entity].filter(Boolean).join(' · ')}</small>
      {node.inferredDatabase && (
        <p>Привязка по структуре проекта. В приложении найдено одно подключение к базе.</p>
      )}
      <div className="tableSections" role="group" aria-label="Сведения о сущности">
        <button aria-pressed={!links} onClick={() => showLinks(false)}>
          Поля · {node.columns.length}
        </button>
        <button aria-pressed={links} onClick={() => showLinks(true)}>
          Связи · {relations.length}
        </button>
      </div>
      {!links && <TableFields node={node} data={data} />}
      {links && !relations.length && <p>Внешних ключей в коде не найдено.</p>}
      {links &&
        relations.map((relation, index) => (
          <ForeignKey key={relation.id + ':' + index} node={node} relation={relation} data={data} />
        ))}
      {origin === 'IndexedDB' && (
        <p>Видны ключи и поля, которые удалось определить по коду записи.</p>
      )}
      <Line source={node.source} data={data}>
        Определение · стр. {node.source.line}
      </Line>
    </section>
  )
}

export function Connections({ data }) {
  const { view, dialog, visit } = data
  const context = dialog?.action === 'links' ? dialog : null
  const frame = data.boundary
  if (!context && frame && !data.state.selection)
    return (
      <>
        <small>
          {view.level} · {scopeTitle(view)}
        </small>
        <h2>{frame.name}</h2>
        <p>
          {view.tableIndex
            ? 'Таблиц · ' + view.tableCount + '. Откройте область или найдите таблицу по имени.'
            : view.tableCount
              ? 'Выберите сущность, чтобы увидеть поля и связи из кода.'
              : 'Выберите входы и выходы или нажмите на стрелку на схеме.'}
        </p>
        <Ports data={data} block={frame} />
        {!view.tableCount && <Outline data={data} />}
      </>
    )
  const graph = context?.id ? neighborhood(view, context.id) : data.graph
  const node = graph.current
  const links =
    context?.items ||
    (node && data.connections
      ? data.connections.filter((l) => l.from === node.id || l.to === node.id)
      : graph.links)
  const parent = context?.parent
  const name =
    context?.title ||
    (parent
      ? 'Связи · ' + parent.name
      : context?.items
        ? links.length
          ? shortName(links[0].fromName) + ' → ' + shortName(links[0].toName)
          : 'Связи'
        : node?.name)
  return (
    <>
      <h2>{name || 'Связи'}</h2>
      {parent && (
        <button onClick={() => visit(parent.scope, parent.id)}>
          На уровень {parent.level} <ChevronRight />
        </button>
      )}
      {!context?.items && node && (
        <>
          {node.inferred && node.kind === 'person' && (
            <p>Роль предполагается по коду интерфейса.</p>
          )}
          {node.inferred && node.kind !== 'person' && <p>Блок предложил ИИ.</p>}
          {node.logical && <p>Использование БД найдено. Конкретный экземпляр не установлен.</p>}
          <p>{node.description || view.analysis?.blocks.find((b) => b.id === node.id)?.purpose}</p>
          <Line source={node.source} data={data} />
          {node.expandable && (
            <button className="primary" onClick={() => visit(node.child || node.id)}>
              {view.design
                ? 'Открыть блок'
                : node.tableCount
                  ? 'Открыть таблицы'
                  : next[view.level]}
            </button>
          )}
        </>
      )}
      <Links
        key={name}
        expanded={!!context?.items && links.length <= 3}
        data={{ ...data, graph: { ...graph, current: parent || graph.current, links } }}
      />
      {view.parents
        ?.filter((p) => p.links.length)
        .map((p) => (
          <button key={p.id} onClick={() => data.inspect('links', { parent: p, items: p.links })}>
            {p.level} · {p.name} · {p.links.length} <ChevronRight />
          </button>
        ))}
    </>
  )
}

export function Ports({ data, block }) {
  return (
    <div className="mapPorts">
      {['inputs', 'outputs'].map((side) => {
        const items = block[side]
        const title = side === 'inputs' ? 'Входы' : 'Выходы'
        const count = new Set(items.map((l) => (side === 'inputs' ? l.to : l.from))).size
        return (
          <button
            key={side}
            disabled={!count}
            onClick={() =>
              data.inspect('links', { items, boundary: side, title: title + ' · ' + block.name })
            }
          >
            {title} · {count}
            <ChevronRight />
          </button>
        )
      })}
    </div>
  )
}
