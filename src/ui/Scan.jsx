import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, CircleAlert, FileCode, Folder, FolderOpen, ScanSearch, X } from 'lucide-react'
import { Tool } from './Canvas.jsx'
import { modelDescription } from './ModelPicker.jsx'
import '../styles/scan.css'

export function beginScan(start, delay = 0) {
  const controller = new AbortController()
  let state = { controller, stage: 'folders' }
  let pending = delay
    ? setTimeout(() => {
        pending = null
        start(state)
      }, delay)
    : null
  function progress(event) {
    if (controller.signal.aborted) return
    state = { ...state, ...event }
    if (!pending) start(state)
  }
  if (!pending) start(state)
  return { controller, progress, finish: () => clearTimeout(pending) }
}

function QueryRow({ query }) {
  const labels = { read: 'Чтение', tree: 'Пути', search: 'Поиск', references: 'Связи' }
  const path = query.file || query.sample?.file
  const line = query.tool === 'read' ? query.line : query.sample?.line
  const address = query.end > line ? line + '–' + query.end : line
  return (
    <li>
      <span>{labels[query.tool]}</span>
      <span>
        {path || 'Нет совпадений'}
        {!!address && <span className="queryAddress">:{address}</span>}
        {query.sample && query.count > 1 && ' и ещё ' + (query.count - 1)}
      </span>
      <span>
        {query.count}
        {query.tool === 'read' && ' стр.'}
      </span>
    </li>
  )
}

function ArchitectProgress({ job }) {
  const { phase, starts, queries, notes } = job
  const initial = queries.length === 0
  return (
    <section className="indexProgress architectProgress" data-phase={phase}>
      <header>
        <h2>ИИ-архитектор</h2>
        <span>Этап {phase} из 3</span>
      </header>
      <small>
        {job.runtime
          ? 'Codex · ' + modelDescription(job.runtime)
          : 'Запрошено · ' + modelDescription(job.settings || {})}
      </small>
      <progress aria-label="Анализ архитектуры" />
      <strong role="status">{job.detail}</strong>
      <small>
        {job.project} · Файлов в каталоге · {job.paths.toLocaleString('ru-RU')}
      </small>
      {notes
        .slice(-2)
        .reverse()
        .map(({ kind, text, source }, i) => (
          <article key={i}>
            <strong>{kind === 'question' ? 'Нужно проверить' : 'Предварительный вывод'}</strong>
            <p>{text}</p>
            <small>
              {source.file}:{source.line}
            </small>
          </article>
        ))}
      {initial ? (
        <article>
          {!!starts.length && <strong>Возможные точки входа</strong>}
          {starts.slice(0, 5).map(({ file, line }) => (
            <p key={file}>
              {file}:{line}
            </p>
          ))}
          <small>Codex выбирает фрагменты кода. Запросы появятся после ответа модели.</small>
        </article>
      ) : (
        <article>
          <strong>Запросы к индексу · {queries.length}</strong>
          <small>Новые запросы сверху. Справа указано число результатов.</small>
          <ol tabIndex={0} aria-label="Запросы к индексу и число результатов">
            {queries
              .slice()
              .reverse()
              .map((query, i) => (
                <QueryRow query={query} key={queries.length - i} />
              ))}
          </ol>
        </article>
      )}
    </section>
  )
}

export function ScanProgress({ job }) {
  if (job.stage === 'architect' && job.phase) return <ArchitectProgress job={job} />
  const { stage, done, total, project } = job
  const titles = {
    folders: 'Проверяю папки проекта',
    files: 'Индексирую файлы и методы',
    links: 'Сопоставляю импорты и вызовы',
    ai: 'Проверяю связи с помощью ИИ',
    architect: 'ИИ-архитектор',
  }
  return (
    <div className="indexProgress">
      {project && <small>{project}</small>}
      <h2 role="status">{titles[stage] || job.title}</h2>
      <progress aria-label="Индексация проекта" value={total ? done : undefined} max={total || 1} />
      <div>
        {total ? <span>Файлов обработано</span> : <span>{job.detail || 'Готовлю схему'}</span>}
        {!!total && (
          <strong>
            {done.toLocaleString('ru-RU')} из {total.toLocaleString('ru-RU')}
          </strong>
        )}
      </div>
    </div>
  )
}

function folders(paths, records, query) {
  const folder = (path) => ({ path, children: new Map(), total: 0, done: 0 })
  const root = folder('')
  for (const path of paths) {
    if (query && !path.toLowerCase().includes(query.toLowerCase())) continue
    let node = root
    const segments = path.split('/')
    const name = segments.pop()
    for (const part of segments) {
      if (!node.children.has(part)) {
        const key = node.path ? node.path + '/' + part : part
        node.children.set(part, folder(key))
      }
      node = node.children.get(part)
      node.total++
      if (records.has(path)) node.done++
    }
    node.children.set(name, { path, record: records.get(path) })
  }
  return root
}

export const statuses = {
  read: 'Прочитан',
  cached: 'Из индекса',
  partial: 'Прочитан без разбора кода',
  filtered: 'Пропущен по содержимому',
  error: 'Ошибка чтения',
  ai: 'Разобран Codex',
}

export function FileTree({ project, paths, results, active, inspect, onSearch, browsing = false }) {
  const [query, search] = useState('')
  const [manual, toggle] = useState({})
  const list = useRef()
  const records = useMemo(() => new Map(results.map((row) => [row.file, row])), [results])
  const tree = useMemo(() => folders(paths, records, query), [paths, records, query])
  useLayoutEffect(() => {
    if (active && !active.toLowerCase().includes(query.toLowerCase())) search('')
    if (active && browsing)
      toggle((old) => {
        const closed = Object.keys(old).filter(
          (path) => !old[path] && active.startsWith(path + '/'),
        )
        if (!closed.length) return old
        const next = { ...old }
        for (const path of closed) delete next[path]
        return next
      })
  }, [active])
  useLayoutEffect(() => {
    if (!browsing) toggle({})
  }, [active, query])
  useLayoutEffect(() => {
    const reveal = () =>
      list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
    if (!browsing) return reveal()
    if (!active) return
    const observer = new ResizeObserver(reveal)
    observer.observe(list.current)
    return () => observer.disconnect()
  }, [active, browsing ? paths : manual])

  function branch(node, depth) {
    return [...node.children]
      .sort(([a, x], [b, y]) => Number(!!y.children) - Number(!!x.children) || a.localeCompare(b))
      .map(([name, item]) => {
        const { path, record } = item
        const directory = !!item.children
        const follows = active?.startsWith(path + '/')
        const expanded = Object.hasOwn(manual, path) ? manual[path] : !!query || follows
        let Icon = FileCode
        if (directory) Icon = expanded ? FolderOpen : Folder
        const issue = ['partial', 'filtered', 'error'].includes(record?.status)
        function choose() {
          if (!directory) return inspect(path)
          toggle({ ...manual, [path]: !expanded })
        }
        return (
          <React.Fragment key={path}>
            <button
              title={record && !browsing ? path + ' · ' + statuses[record.status] : path}
              aria-expanded={directory ? !!expanded : undefined}
              aria-current={active === path}
              disabled={!directory && (!inspect || !record)}
              style={{ paddingLeft: 8 + Math.min(depth, 6) * 12 }}
              onClick={choose}
            >
              <Icon />
              <span>{name}</span>
              {directory && (
                <small>
                  {!browsing && item.done + '/'}
                  {item.total}
                </small>
              )}
              {issue && <CircleAlert className="danger" aria-label={statuses[record.status]} />}
              {!browsing && record && !issue && <Check aria-label={statuses[record.status]} />}
            </button>
            {directory && expanded && branch(item, depth + 1)}
          </React.Fragment>
        )
      })
  }
  return (
    <section className="scanTree" aria-label="Файлы проекта">
      {!browsing && (
        <>
          <strong title={project}>{project || 'Файлы проекта'}</strong>
          <small>
            Файлы · {results.length} из {paths.length}
          </small>
        </>
      )}
      <input
        type="search"
        aria-label="Найти файл в дереве"
        placeholder="Найти файл или папку"
        onFocus={onSearch}
        value={query}
        onChange={(event) => search(event.target.value)}
      />
      <div className="scanList" ref={list}>
        {branch(tree, 0)}
        {query && !tree.children.size && <p>Совпадений нет</p>}
      </div>
    </section>
  )
}

export function Coverage({ inventory, results }) {
  if (!inventory) return null
  const { paths, filters, excluded, inaccessible } = inventory
  const count = (status) => results.filter((row) => row.status === status).length
  const issues = results.filter((row) => ['error', 'filtered', 'partial'].includes(row.status))
  const pending = paths.length - results.length
  return (
    <details className="scanCoverage">
      <summary>
        Прочитано {count('read') + count('partial')} · Ошибок разбора {count('partial')}
        {' · '}Пропущено {count('error') + count('filtered')}
        {pending > 0 && ' · Осталось ' + pending}
      </summary>
      {issues.map(({ file, status, reason }) => (
        <p key={file}>
          {reason || statuses[status]} · {file}
        </p>
      ))}
      {excluded.map(({ path }) => (
        <p key={path}>Вне основной архитектуры · {path}/</p>
      ))}
      {inaccessible.map((path) => (
        <p key={path}>Нет доступа · {path}</p>
      ))}
      <p>Вне очереди считаю записи, без содержимого исключённых папок.</p>
      <p>
        Зависимости и сборки · {filters.dependencies} · По .gitignore · {filters.ignored}
        {' · '}Скрытые и ссылки · {filters.hidden} · По имени и формату · {filters.protected}
      </p>
    </details>
  )
}

export function Findings({ record, inspect, pause }) {
  if (!record) return null
  if (!record.language) return <p>{record.reason || statuses[record.status]}</p>
  if (record.status === 'partial') return <p>Синтаксис не разобран. Доступен только текст.</p>
  if (inspect) {
    const imports = record.imports || []
    const summary = record.language + ' · Определений ' + record.count
    if (!imports.length) return <small>{summary}</small>
    return (
      <details onToggle={(event) => event.currentTarget.open && pause(true)}>
        <summary>
          {summary} · Локальных импортов {imports.length}
        </summary>
        <small>Импорт связывает файлы. Сам по себе он не подтверждает вызов.</small>
        {imports.map(({ target, line }, index) => (
          <button key={index} disabled={!target} onClick={() => inspect(target)}>
            Строка {line} → {target || 'Путь не найден'}
          </button>
        ))}
      </details>
    )
  }
  const link = record.imports?.find((item) => item.target)
  return (
    <div className="scanFindings">
      <small>
        {record.language} · Найдено определений {record.count}
      </small>
      {record.name && (
        <p>
          Первое определение · {record.name}, строка {record.line}.
        </p>
      )}
      {link && (
        <p>
          Строка {link.line} подключает {link.target}. Импорт сам по себе не доказывает вызов.
        </p>
      )}
    </div>
  )
}

export function ScanLayout({ title, tree, stage, close, children }) {
  const [files, showFiles] = useState(false)
  const dock = useRef()
  useLayoutEffect(() => {
    const header = dock.current.closest('.app').querySelector('header')
    header.inert = true
    const previous = document.activeElement
    dock.current.focus()
    return () => {
      header.inert = false
      previous?.focus()
    }
  }, [])
  useEffect(() => {
    function escape(event) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) close()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [close])

  return (
    <div className="scanWorkspace" data-files={files}>
      <FileTree {...tree} />
      <main className="sheet">{stage}</main>
      <section ref={dock} tabIndex={-1} className="dock scanDock" aria-label={title}>
        <div className="row">
          <strong className="sourceTab">
            <ScanSearch />
            {title}
          </strong>
          <button className="scanSwitch" onClick={() => showFiles(!files)}>
            {files ? 'Схема' : 'Файлы'}
          </button>
          <Tool icon={X} label="Закрыть анализ" onClick={close} />
        </div>
        {children}
      </section>
    </div>
  )
}
