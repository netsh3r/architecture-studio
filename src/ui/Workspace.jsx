import React, { useEffect, useMemo, useState } from 'react'
import { Download, ExternalLink, FileCode, FolderOpen } from 'lucide-react'
import { projectId, request } from './store.jsx'
import { componentFile, formats, generateFiles } from '../shared/templates.mjs'
import { archive } from './Source.jsx'
import { useStages } from './generation/useStages.jsx'
import { StageList, StagePanel } from './generation/Stages.jsx'
import '../styles/stages.css'

export function useWorkspace(model, live, version) {
  const [generating, generate] = useState(!projectId)
  const staged = generating === 'steps'
  const stages = useStages(staged && version)
  const [file, select] = useState('')
  const [choice, choose] = useState('')
  const [filter, filterBy] = useState('')
  const [query, search] = useState('')
  const entries = live.files ?? []
  const languages = [...Map.groupBy(entries, (entry) => entry.language)].sort(
    (a, b) => b[1].length - a[1].length,
  )
  const detected = languages.map(([name]) => (name === 'TSX' ? 'TypeScript' : name))
  const language = choice || detected.find((name) => Object.hasOwn(formats, name)) || 'JavaScript'
  const output = useMemo(
    () => (generating === true && model ? generateFiles(model, language) : null),
    [generating, model, language],
  )
  const paths = output
    ? Object.keys(output)
    : entries.filter((entry) => !filter || entry.language === filter).map((entry) => entry.file)
  const files = paths.filter((path) => path.toLowerCase().includes(query.toLowerCase()))
  const generatedEntry = output?.['flow.mjs']
    ? 'flow.mjs'
    : paths.find((path) => path.startsWith('components/'))
  const fallback = generating ? generatedEntry : entries.find((entry) => entry.symbols)?.file
  const active = [file, fallback].find((path) => files.includes(path)) || files[0]

  function showFile(path, generated) {
    generate(generated)
    select(path)
    filterBy('')
    search('')
  }

  return {
    active,
    files,
    languages,
    language,
    choose,
    filter,
    filterBy,
    query,
    search,
    generating,
    staged,
    stages,
    output,
    select,
    showFile,
    entries,
    componentFile: (id) => componentFile(id, language),
  }
}

export function ProjectFiles({ browser, close }) {
  if (browser.staged) return <StageList state={browser.stages} close={close} />
  return (
    <section className="projectFiles">
      <h2>Файлы · {browser.files.length}</h2>
      <input
        type="search"
        aria-label="Поиск файлов"
        placeholder="Найти файл"
        value={browser.query}
        onChange={(event) => browser.search(event.target.value)}
      />
      {!browser.generating && (
        <select
          aria-label="Фильтр по языку"
          value={browser.filter}
          onChange={(event) => browser.filterBy(event.target.value)}
        >
          <option value="">Все языки · {browser.languages.length}</option>
          {browser.languages.map(([name, group]) => (
            <option value={name} key={name}>
              {name} · {group.length}
            </option>
          ))}
        </select>
      )}
      <div className="fileList">
        {browser.files.map((path) => (
          <button
            key={path}
            title={path}
            className={path === browser.active ? 'line active' : 'line'}
            onClick={() => {
              browser.select(path)
              close()
            }}
          >
            <FileCode />
            <span>{path}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function useSourceSnapshot(file, version) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    request('/source', { file }, controller.signal)
      .then(({ text, version: actual }) => {
        if (!controller.signal.aborted) setResult({ file, version, actual, text })
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ file, version, error: error.message })
      })
    return () => controller.abort()
  }, [file, version])
  return result?.file === file ? result : null
}

export function useSourceFile(file, version) {
  const result = useSourceSnapshot(file, version)
  return result && result.version === version ? (result.error ?? result.text) : 'Читаю файл…'
}

export function useMethodSource(fn, version) {
  const text = useSourceFile(fn?.deferred ? fn.file : null, version)
  if (!fn?.deferred) return fn?.source
  if (fn.module || text === 'Читаю файл…') return text
  if (fn.range && fn.line === fn.end) return text.slice(...fn.range)
  return text
    .split('\n')
    .slice(fn.line - 1, fn.end)
    .join('\n')
}

const syntax =
  /("[^"\n]*"|'[^'\n]*'|\b(?:import|from|export|const|let|var|def|func|fn|async|await|function|return|class|static|public|private|readonly|case|if|else|for|new|in|type|val|fun|pub|struct|void|using)\b)/g

export function CodePreview({ text, lineNumber, explain, offset = 0, edited, focus, lineStyle }) {
  if (!explain && text.length > 100000) return text
  function current(number) {
    if (focus) return number >= focus.line && number <= focus.end
    return number === lineNumber
  }
  return text.split('\n').map((line, index) => (
    <div
      key={index}
      data-line={offset + index + 1}
      data-edited={edited || undefined}
      data-current={current(offset + index + 1) || undefined}
    >
      {explain ? (
        <button
          aria-label={'Разобрать строку ' + (offset + index + 1)}
          aria-current={lineNumber === offset + index + 1 || undefined}
          onClick={() => explain(offset + index + 1)}
        >
          {offset + index + 1}
        </button>
      ) : (
        <b aria-hidden>{index + 1}</b>
      )}
      <span style={lineStyle?.(line)}>
        {line.split(syntax).map((part, position) => {
          if (position % 2 === 0) return part
          const style = /^['"]/.test(part) ? 'literal' : 'keyword'
          return (
            <span key={position} className={style}>
              {part}
            </span>
          )
        })}
      </span>
    </div>
  ))
}

function CreateComponent({ browser, report }) {
  const [saving, setSaving] = useState(false)
  const target = browser.active.replace('components/', 'kontur-generated/')

  async function create() {
    setSaving(true)
    try {
      const { active: file, language, output } = browser
      const result = await request('/generate', { language, file, preview: output[file] })
      report('Создан файл ' + result.file)
      browser.showFile(result.file, false)
    } catch (error) {
      report(error.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <footer>
      <small>Новый файл · {target} · без перезаписи</small>
      <button disabled={saving} onClick={create}>
        Создать файл
      </button>
    </footer>
  )
}

export function ProjectPane({ browser, live, pickProject, report, copy, onMap }) {
  const { active, output, generating, showFile } = browser
  const source = useSourceFile(generating ? null : active, live.version)
  const entry = browser.entries.find((item) => item.file === active)
  const tabs = (
    <>
      <button aria-pressed={!generating} onClick={() => showFile('', false)}>
        Исходники
      </button>
      <button
        aria-pressed={browser.staged}
        onClick={() => {
          showFile('', 'steps')
          onMap()
        }}
      >
        Генерация
      </button>
      <button aria-pressed={generating === true} onClick={() => showFile('', true)}>
        Шаблоны
      </button>
    </>
  )
  if (browser.staged) {
    return <StagePanel browser={browser} tabs={tabs} Preview={CodePreview} />
  }
  const text = generating ? output[active] : source
  const openEditor = () =>
    request('/open', active ? { file: active } : { folder: true }).catch((error) =>
      report(error.message),
    )

  return (
    <section className="source projectPane">
      <div className="bar">
        <button aria-label="Открыть проект" onClick={pickProject}>
          <FolderOpen />
        </button>
        {projectId && tabs}
        {generating && (
          <select
            aria-label="Язык каркаса"
            value={browser.language}
            onChange={(event) => browser.choose(event.target.value)}
          >
            {Object.keys(formats).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        <i />
        <button disabled={!active} onClick={() => copy(text)}>
          Копировать
        </button>
        {generating ? (
          <button className="primary" onClick={() => archive(output)}>
            <Download /> ZIP
          </button>
        ) : (
          <button className="primary" onClick={openEditor}>
            <ExternalLink /> VS Code
          </button>
        )}
      </div>
      <div className="filePath">
        <select
          aria-label="Файл проекта"
          value={active || ''}
          onChange={(event) => browser.select(event.target.value)}
        >
          {browser.files.map((path) => (
            <option key={path}>{path}</option>
          ))}
        </select>
        {!generating && entry && (
          <small>
            {entry.language} · {entry.symbols ? 'функций ' + entry.symbols : 'файл'}
          </small>
        )}
      </div>
      <pre tabIndex={0} key={active}>
        {active ? (
          <CodePreview text={text} />
        ) : (
          'Нет файлов. Измените фильтр или перейдите к генерации.'
        )}
      </pre>
      {projectId && generating && active?.startsWith('components/') ? (
        <CreateComponent browser={browser} report={report} />
      ) : (
        <footer>
          <small>
            {generating
              ? 'Каркас по текущей схеме. Архив не содержит исходников проекта.'
              : live.errors[0] ||
                'Только чтение. Изменения из VS Code появятся здесь после сохранения.'}
          </small>
        </footer>
      )}
    </section>
  )
}
