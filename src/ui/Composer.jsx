import React, { useEffect, useState } from 'react'
import { ArrowUp, Square, Check, Waypoints, Sparkles, SlidersHorizontal } from 'lucide-react'
import { chain, differences } from '../shared/graph.mjs'
import { projectId, request } from './store.jsx'
import { AnalysisSheet, Verification } from './Analysis.jsx'
import { download } from './Source.jsx'
import { pretty } from '../shared/scaffold.mjs'
import { SheetDialog } from './SheetDialog.jsx'
import { ModelPicker } from './ModelPicker.jsx'
import { AutoTextarea } from './Controls.jsx'
import { TrialButton } from './flow/Trial.jsx'

function Changes({ proposal: { base, next, review }, evidence }) {
  const dialog = React.useRef()
  return (
    <>
      <button className="compare" onClick={() => dialog.current.showModal()}>
        <strong>Предпросмотр</strong>
        <small>{review ? 'Обоснование и изменения ↗' : 'Список изменений ↗'}</small>
      </button>
      <dialog aria-label="Список изменений" ref={dialog}>
        <div className="dialogBody">
          {review && (
            <>
              <h2>Почему так · {review.author}</h2>
              <p>{review.rationale}</p>
              <p>
                <strong>Компромисс. </strong>
                {review.tradeoff}
              </p>
              <p>
                <strong>Альтернатива. </strong>
                {review.alternative}
              </p>
            </>
          )}
          <Verification model={next} evidence={evidence} />
          <h2>Изменения схемы</h2>
          {differences(base, next).map((text, i) => (
            <p key={i}>{text}</p>
          ))}
          <button onClick={() => download('preview.json', pretty(next))}>
            Скачать предпросмотр · JSON
          </button>
          <button className="primary" onClick={() => dialog.current.close()}>
            Готово
          </button>
        </div>
      </dialog>
    </>
  )
}
export function Composer(props) {
  const slot = React.useRef(null)
  React.useLayoutEffect(() => {
    const panel = slot.current
    const detail = panel.closest('.levelFour')
    if (!detail) return
    // На C4 последний блок можно прокрутить выше поля без обрезки самого холста.
    const measure = () => detail.style.setProperty('--chat-space', panel.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    return () => {
      observer.disconnect()
      detail.style.removeProperty('--chat-space')
    }
  }, [])
  return (
    <div className="requestSlot" ref={slot}>
      <RequestForm {...props} />
    </div>
  )
}

function RequestForm({
  m,
  preview,
  proposal,
  accept,
  cancel,
  report,
  container,
  detail,
  evidence,
  rebuild,
  player,
}) {
  const [mode, choose] = useState('codex'),
    [text, type] = useState(''),
    [job, busy] = useState(null),
    ai = mode === 'codex'
  useEffect(() => () => job?.abort(), [job])
  const [catalog, list] = useState([])
  const [engine, setEngine] = useState(localStorage.konturEngine || '')
  const [effort, setEffort] = useState(localStorage.konturEffort || '')
  const canAnalyze = projectId && !container && ai
  const [panel, show] = useState('')
  const [reason, comment] = useState('')
  const [failure, warn] = useState('')
  useEffect(() => {
    request('/models')
      .then(list)
      .catch(() => list([]))
  }, [])
  const selected = catalog.find((item) => item.id === engine)
  const depth = selected?.levels.includes(effort) ? effort : ''
  let placeholder = 'Опишите, как изменить архитектуру…'
  if (container) placeholder = 'Опишите компоненты и связи внутри «' + container.name + '»…'
  if (detail) placeholder = 'Какие блоки и связи добавить в «' + container.name + '»?'
  if (detail === 'classes') placeholder = 'Какие классы и связи добавить в «' + container.name + '»?'
  if (detail === 'methods') placeholder = 'Какие методы нужны в «' + container.name + '»?'
  const fieldLabel = container ? 'Описание компонентов' : 'Описание изменений'
  if (!ai) placeholder = container ? 'Приём → Проверка → Запись' : 'Витрина → Заказы → Redis'
  let context = container ? 'Компоненты и связи · без кода' : 'В Codex уйдут запрос и схема'
  if (detail === 'classes') context = 'Классы и связи · без кода'
  if (detail === 'methods') context = 'Методы и связи · без кода'
  const idle = ai ? context : 'Локально · один путь на строку'
  const status = job ? 'Готовлю схему…' : idle

  function configure(id, level) {
    localStorage.konturEngine = id
    localStorage.konturEffort = level
    setEngine(id)
    setEffort(level)
  }
  const picker = <ModelPicker catalog={catalog} engine={engine} effort={depth} select={configure} />
  async function send(e, selection) {
    e?.preventDefault()
    const analysis = selection || proposal?.review?.analysis
    const fallback = analysis ? 'Предложи архитектуру проекта по выбранным материалам.' : ''
    const prompt =
      proposal?.review?.prompt ||
      (analysis ? analysis.focus || fallback : text.trim() || reason.trim())
    if (!prompt || job) return
    if (proposal && !reason.trim()) return
    warn('')
    const task = new AbortController()
    busy(task)
    const explain = analysis && player && !proposal
    if (explain) {
      player.configure(false)
      show('')
      player.start({
        title: 'Codex анализирует архитектуру',
        detail: 'Выбрано файлов · ' + analysis.files.length,
        files: analysis.files,
        controller: task,
      })
    }
    try {
      if (!ai && !proposal) {
        return preview(chain(m, text), m)
      }
      const feedback = [...(proposal?.review?.feedback || [])]
      if (proposal) feedback.push(reason.trim())
      const body = {
        model: m,
        request: prompt,
        review: true,
        analysis,
        detail,
        container: container
          ? { name: container.name, description: container.description, tech: container.tech }
          : undefined,
        engine: selected?.id,
        effort: depth,
        rejected: proposal?.next,
        feedback,
      }
      const { model, ...review } = await request('/suggest', body, task.signal)
      if (task.signal.aborted) return
      const author = selected?.name || 'Codex'
      preview(model, m, { ...review, author, feedback, prompt, analysis })
      if (explain) player.start({ play: true, readings: review.readings })
      show('')
      comment('')
    } catch (e) {
      if (task.signal.aborted) return
      if (explain) {
        player.finish()
        show('analysis')
      }
      if (proposal || analysis) warn(e.message)
      else report(e.message)
    } finally {
      busy(null)
    }
  }
  function closePanel() {
    player?.configure(false)
    job?.abort()
    show('')
    warn('')
  }
  if (proposal)
    return (
      <div className="proposal">
        <Changes proposal={proposal} evidence={evidence} />
        <i />
        <button onClick={cancel}>Отменить</button>
        <button onClick={() => show('revision')}>На доработку</button>
        {panel === 'revision' && (
          <SheetDialog title="Отклонить и доработать" close={closePanel}>
            <form className="fields" onSubmit={send}>
              <label>
                Что не подходит и как изменить?
                <AutoTextarea
                  required
                  rows={4}
                  maxLength={4000}
                  value={reason}
                  disabled={!!job}
                  onChange={(e) => comment(e.target.value)}
                />
              </label>
              {picker}
              <small>Codex получит схему, отклонённый вариант и замечания.</small>
              {failure && <p role="alert">{failure}</p>}
              <button className="primary" disabled={!!job || !reason.trim()}>
                {job ? 'Готовлю вариант…' : 'Отправить на доработку'}
              </button>
            </form>
          </SheetDialog>
        )}
        <button
          className="primary"
          onClick={() => {
            if (accept()) type('')
          }}
        >
          <Check />
          Применить
        </button>
      </div>
    )
  return (
    <form className="composer" aria-busy={!!job} onSubmit={send}>
      <AutoTextarea
        rows={2}
        title={placeholder}
        maxLength={4000}
        aria-label={detail ? 'Описание блоков C4' : fieldLabel}
        value={text}
        onChange={(e) => type(e.target.value)}
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.target.form.requestSubmit()
          }
        }}
      />
      <div className="row">
        {ai ? <Sparkles /> : <Waypoints />}
        <select
          aria-label="Способ ввода"
          value={mode}
          disabled={!!job}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="codex">Codex</option>
          <option value="local">Стрелки</option>
        </select>
        {ai && (
          <button
            type="button"
            aria-label="Модель и рассуждение"
            title={[selected?.name || 'Модель Codex', depth].filter(Boolean).join(' · ')}
            disabled={!!job}
            onClick={() => show('model')}
          >
            <SlidersHorizontal />
          </button>
        )}
        {canAnalyze && !job ? (
          <>
            {rebuild && (
              <button type="button" onClick={rebuild}>
                Анализ архитектуры
              </button>
            )}
            <button type="button" title="Анализ проекта в Codex" onClick={() => show('analysis')}>
              С ИИ
            </button>
            {player && <TrialButton model={m} live={player.live} />}
          </>
        ) : (
          <small aria-live="polite">{status}</small>
        )}
        <i />
        {job ? (
          <button key="stop" type="button" onClick={() => job.abort()} aria-label="Остановить">
            <Square />
          </button>
        ) : (
          <button
            key="go"
            className="primary send"
            disabled={!text.trim()}
            aria-label="Показать изменения"
          >
            <ArrowUp />
          </button>
        )}
      </div>
      {(panel === 'analysis' || player?.setup) && (
        <AnalysisSheet
          model={m}
          engine={selected?.id}
          effort={depth}
          initialFocus={text.trim()}
          evidence={evidence}
          picker={picker}
          busy={!!job}
          failure={failure}
          start={(selection) => send(null, selection)}
          close={closePanel}
        />
      )}
      {panel === 'model' && (
        <SheetDialog title="Настройки Codex" close={closePanel}>
          {picker}
          <button type="button" className="primary" onClick={closePanel}>
            Готово
          </button>
        </SheetDialog>
      )}
    </form>
  )
}
