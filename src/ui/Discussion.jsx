import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, ChevronUp, Sparkles, Square } from 'lucide-react'
import { latestRequest } from './hierarchy.mjs'
import { request, projectId } from './store.jsx'
import { Tool } from './Canvas.jsx'
import { Line } from './MapPanels.jsx'
import { AnswerModel, useAI } from './ModelPicker.jsx'

function read(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key)) || {}
  } catch {
    return {}
  }
}

export function Discussion({ data, context, selection, draft, preview, stopFollow, report }) {
  const { view, busy, change } = data
  const { chat } = useAI()
  const key = 'kontur.discuss.' + JSON.stringify([projectId, view.scope, selection])
  const [saved] = useState(() => read(key))
  const [text, edit] = useState(saved.text || '')
  const [turns, update] = useState(saved.turns || [])
  const [error, fail] = useState('')
  const [sending, wait] = useState(false)
  const [channel] = useState(latestRequest)
  const [open, show] = useState(!!draft)
  const body = useRef()
  const input = useRef()
  const selected = view.nodes.find((n) => n.id === selection)
  const title = (selected?.name || view.trail.at(-1).name).replace(/^(backend|frontend) · /, '')
  function persist(text, turns) {
    try {
      sessionStorage.setItem(key, JSON.stringify({ text, turns }))
    } catch {
      report('Не удалось сохранить переписку в этой вкладке.')
    }
  }
  useLayoutEffect(
    () => () => {
      channel.cancel()
    },
    [channel],
  )
  useEffect(() => {
    if (open && body.current) body.current.scrollTop = body.current.scrollHeight
  }, [open, turns, sending, error, draft])
  function cancel() {
    channel.cancel()
    wait(false)
  }
  function ask() {
    if (sending || !text.trim() || busy || draft || view.outdated) return
    show(true)
    stopFollow()
    change({ playing: false, position: Infinity })
    fail('')
    wait(true)
    const question = text.trim()
    channel.start(
      (signal) =>
        request(
          '/hierarchy',
          {
            action: 'discuss',
            scope: view.scope,
            signature: view.signature,
            version: view.liveVersion,
            snapshot: data.snapshot,
            selection,
            request: question,
            settings: chat,
            mode: 'auto',
            history: turns.slice(-4).map(({ question, answer }) => ({ question, answer })),
          },
          signal,
        ),
      (result) => {
        const next = [
          ...turns,
          {
            question,
            answer: result.text,
            sources: result.sources,
            signature: view.signature,
            mode: result.mode,
            settings: result.settings,
            runtime: result.runtime,
          },
        ].slice(-16)
        persist('', next)
        update(next)
        edit('')
        if (result.proposal) preview({ ...result.proposal, context })
      },
      fail,
      () => wait(false),
    )
  }
  function resolve(applied) {
    const next = turns.map((t, i) =>
      i === turns.length - 1
        ? { ...t, outcome: applied ? 'Изменения внесены в план' : 'Предложение отклонено' }
        : t,
    )
    update(next)
    persist(text, next)
    preview(null)
  }
  return (
    <section className="discussion" aria-label="Диалог с ИИ">
      <button
        className="chatHeading"
        aria-expanded={open}
        onClick={() => {
          show(!open)
          if (!open) input.current?.focus()
        }}
      >
        <Sparkles />
        <strong>ИИ</strong>
        <span title={title}>{title}</span>
        {open ? <ChevronDown /> : <ChevronUp />}
      </button>
      {open && (
        <div className="chatMessages" ref={body} aria-live="polite">
          {!turns.length && !sending && (
            <p>
              Спросите, как работает блок, или опишите, что хотите добавить. Изменения появятся на
              схеме для проверки.
            </p>
          )}
          {turns.map((turn, i) => (
            <div key={i}>
              <p className="question">{turn.question}</p>
              <p>{turn.answer}</p>
              {turn.signature === view.signature ? (
                turn.sources.map((source, i) => <Line key={i} source={source} data={data} />)
              ) : (
                <small>Ответ к прежней версии схемы</small>
              )}
              {turn.settings && <AnswerModel settings={turn.settings} runtime={turn.runtime} />}
              {turn.outcome && <small>{turn.outcome}</small>}
            </div>
          ))}
          {sending && <p>Разбираю вопрос…</p>}
          {error && <p role="alert">{error}</p>}
          {draft && (
            <>
              <strong>Предпросмотр плана</strong>
              {draft.edits.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
              <small>Изменится только план в Контуре. Код и связи из индекса сохранятся.</small>
            </>
          )}
        </div>
      )}
      {draft ? (
        <div className="chatConfirm">
          <button
            className="primary"
            disabled={!!busy}
            onClick={() => data.applyPlan(draft.token, draft.focus, () => resolve(true))}
          >
            Применить к схеме
          </button>
          <button disabled={!!busy} onClick={() => resolve(false)}>
            Отклонить
          </button>
        </div>
      ) : (
        <>
          <div className="chatInput">
            <textarea
              rows="2"
              ref={input}
              maxLength={4000}
              value={text}
              readOnly={sending}
              aria-label="Вопрос или изменение архитектуры"
              placeholder="Спросите об архитектуре или опишите изменение…"
              onChange={(event) => {
                edit(event.target.value)
                persist(event.target.value, turns)
              }}
              onFocus={() => {
                stopFollow()
                show(true)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  ask()
                }
              }}
            />
            {sending ? (
              <Tool icon={Square} label="Остановить ответ" onClick={cancel} />
            ) : (
              <Tool
                className="primary"
                icon={ArrowUp}
                label="Отправить ИИ"
                onClick={ask}
                disabled={!!busy || !text.trim() || view.outdated}
              />
            )}
          </div>
          {open && (
            <small>
              {view.outdated
                ? 'Обновите сравнение перед отправкой.'
                : view.review && !view.preview
                  ? 'Codex получит вопрос и принятую схему без фрагментов изменённого кода.'
                  : 'Codex получит вопрос, связи и фрагменты кода этого уровня.'}
            </small>
          )}
        </>
      )}
    </section>
  )
}
