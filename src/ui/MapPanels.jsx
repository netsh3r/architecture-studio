import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowDownRight,
  ArrowUpLeft,
  ChevronRight,
  CodeXml,
  ExternalLink,
  FileCode,
  FolderTree,
  Search,
  Info,
  Sparkles,
} from 'lucide-react'
import { request } from './store.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { Badge, Tool } from './Canvas.jsx'
import { FileTree } from './Scan.jsx'
import { AnalysisOption } from './ProjectPicker.jsx'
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

export function LevelNavigation({ data }) {
  const { view, busy, visit, inspect } = data
  function select(level) {
    if (level === 'C1') return data.overview('@context')
    if (level === 'C2') return data.overview('')
    if (level === 'C3' && view.trail[2] && view.trail[2].id !== '@support')
      return data.overview(view.trail[2].id)
    inspect('destinations', { level })
  }
  return (
    <nav className="levelNavigation" aria-label="Уровни схемы">
      {levels.map(([level, name]) => (
        <button
          key={level}
          disabled={!view || !!busy}
          aria-label={level + ' · ' + name}
          title={level + ' · ' + name}
          aria-current={view?.level === level ? 'step' : undefined}
          onClick={() => select(level)}
        >
          {level}
          <span>{name}</span>
        </button>
      ))}
    </nav>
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
  const finding = !!view.tableIndex && !!filter.trim()
  const rows = (finding ? view.tableIndex : view.nodes)
    .filter((n) => !view.tableCount || !n.body)
    .filter((n) =>
      [n.name, n.source?.file, n.tech, n.area]
        .join(' ')
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    )
    .sort((a, b) => Number(!!shown?.has(b.id)) - Number(!!shown?.has(a.id)))
  return (
    <section className="archSide">
      {view.canGroupTables && (
        <button
          disabled={!!busy || !!view.review}
          className="regroupTables"
          onClick={data.regroup}
          title="ИИ получит список таблиц, имена миграций и файлы с запросами без содержимого базы"
        >
          <Sparkles />
          {view.analysis?.tableAreas ? 'Уточнить области с ИИ' : 'Сгруппировать с ИИ'}
        </button>
      )}
      <h2>
        {view.tableIndex && !finding
          ? 'Области данных'
          : view.tableCount
            ? 'Таблицы'
            : view.level === 'C4' && !view.design
              ? view.methods
                ? view.className
                  ? 'Методы'
                  : 'Объявления в файле'
                : 'Файлы компонента'
              : 'Блоки уровня'}{' '}
        <span>{view.tableIndex ? rows.length : view.tableCount || view.nodes.length}</span>
      </h2>
      {(view.nodes.length > 9 || view.canGroupTables) && (
        <input
          type="search"
          placeholder={view.tableCount ? 'Найти таблицу' : 'Фильтр по уровню'}
          aria-label={view.tableCount ? 'Найти таблицу' : 'Фильтр по уровню'}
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
              if (n.kind === 'area') return visit(n.id)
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
            {finding && <small>{n.area}</small>}
            {n.kind === 'area' && <small>{n.tableCount}</small>}
            {!finding && n.kind !== 'area' && shown?.has(n.id) && !n.delta && !n.planned && (
              <small className="shownOnMap">На схеме</small>
            )}
            {n.delta && (
              <small>{{ added: 'Новый', removed: 'Удалён', changed: 'Изменён' }[n.delta]}</small>
            )}
            {n.planned && <small>В плане</small>}
          </button>
          {n.expandable && (
            <Tool
              icon={ChevronRight}
              label={
                (view.design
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
                visit(n.id)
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
            {l.inferred && <small>Роль предполагается по коду интерфейса.</small>}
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
      if (field.source.file === content.file && field.source.line === content.line)
        fields.push(table.name + '.' + field.name + ' (' + field.type + ')')
  if (fields.length) return 'Эта строка миграции определяет ' + fields.join(', ') + '.'
}

export function Inspect({ data, report }) {
  const {
    dialog: { action, content, message },
    close,
    view,
  } = data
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
          <strong>
            {content.file}:{content.line}
          </strong>
          {content.change ? (
            <div className="changeLog">
              <ChangeExplanation row={content.change} />
            </div>
          ) : (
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
          <pre ref={snippet} className="mapCode">
            {content.lines.map((line, i) => (
              <span key={i} data-hit={i + content.start === content.line}>
                <b>{i + content.start}</b>
                <code>{line}</code>
              </span>
            ))}
          </pre>
          <div className="archLine">
            <button
              onClick={() => {
                data.fileMode(false)
                data.visit('file:' + content.file)
              }}
            >
              Открыть файл на схеме
            </button>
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
    </div>
  )
}

export function MapDialog({ data }) {
  const { dialog, view, close, inspect, reload } = data
  const [ai, enable] = useState(data.explain)
  const [depth, setDepth] = useState(data.depth)
  if (dialog.action === 'refresh')
    return (
      <SheetDialog title="Проверить проект" className="archDialog scanProgressDialog" close={close}>
        <p>
          Контур сверит файлы с принятой схемой. Вы останетесь в текущем блоке. Изменения можно
          будет посмотреть до применения.
        </p>
        <AnalysisOption value={ai} change={enable} depth={depth} choose={setDepth} />
        <button className="primary" onClick={() => reload(ai, depth)}>
          {ai ? 'Проверить и объяснить уровень' : 'Проверить файлы'}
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
        <button onClick={() => inspect('packet')}>Какие данные получит ИИ</button>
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

export function TableColumns({ node, data }) {
  if (node.kind !== 'table') return null
  return (
    <section className="tableColumns">
      <p>Структура по миграциям проекта. Контур не подключался к базе.</p>
      <h2>Столбцы · {node.columns.length}</h2>
      {node.columns.map((column) => (
        <Line key={column.name} source={column.source} data={data}>
          <strong>{column.name}</strong>
          <small>{column.type}</small>
        </Line>
      ))}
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
            ? 'Таблиц по миграциям · ' +
              view.tableCount +
              '. Откройте область или найдите таблицу по имени.'
            : view.tableCount
              ? 'Выберите таблицу, чтобы увидеть столбцы и запросы. Схема собрана по миграциям проекта.'
              : 'Выберите входы и выходы или нажмите на стрелку на схеме.'}
        </p>
        <Ports data={data} block={frame} />
        <Outline data={data} />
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
          {node.inferred && <p>Роль предполагается по наличию интерфейса в проекте.</p>}
          <p>{node.description || view.analysis?.blocks.find((b) => b.id === node.id)?.purpose}</p>
          <Line source={node.source} data={data} />
          <TableColumns node={node} data={data} />
          {node.expandable && (
            <button className="primary" onClick={() => visit(node.id)}>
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
