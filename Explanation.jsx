import React, { useLayoutEffect, useRef, useState } from 'react'
import { BookOpen } from 'lucide-react'
import { SheetDialog } from './SheetDialog.jsx'
import { projectId } from './store.jsx'

function overview({ nodes, edges }, name) {
  const links = edges.filter((edge) => edge.basis !== 'Мок-ответ')
  if (!links.length) return 'Связи между блоками пока не заданы.'
  const targets = new Set(links.map((edge) => edge.target))
  const first = links.find((edge) => !targets.has(edge.source)) || links[0]
  const stores = new Set(nodes.filter((node) => node.kind === 'database').map((node) => node.id))
  const text = [`«${name(first.source)}» передаёт данные в «${name(first.target)}».`]
  for (const edge of links.filter((item) => item !== first && stores.has(item.target))) {
    text.push(`С базой «${name(edge.target)}» работает «${name(edge.source)}».`)
  }
  if (links.some((edge) => edge.estimated))
    text.push('Пунктиром показаны предполагаемые связи с соседними компонентами.')
  return [...new Set(text)].join(' ')
}

function decisionKey(unit) {
  return ['kontur.decision', projectId || 'demo', unit || ''].join('.')
}

export function rememberDecision(proposal) {
  const review = proposal.review
  try {
    const key = decisionKey(proposal.inner?.unit)
    if (!review) return localStorage.removeItem(key)
    const { author, rationale, tradeoff, alternative } = review
    localStorage.setItem(key, JSON.stringify({ author, rationale, tradeoff, alternative }))
  } catch {
    // Закрытое хранилище не должно блокировать применение схемы.
  }
}

function lastDecision(unit) {
  try {
    return JSON.parse(localStorage.getItem(decisionKey(unit)))
  } catch {
    return null
  }
}

function SummaryButton({ text, open }) {
  const ref = useRef()
  useLayoutEffect(() => {
    const button = ref.current
    const sheet = button.closest('.sheet')
    const toolbar = button.parentElement.querySelector('.actions')
    const observer = new ResizeObserver(() => {
      const bottom = toolbar ? toolbar.offsetTop + toolbar.offsetHeight : 0
      sheet.style.setProperty('--overview-top', Math.max(68, bottom + 8) + 'px')
      sheet.style.setProperty('--overview-space', button.offsetTop + button.offsetHeight + 10 + 'px')
    })
    observer.observe(button)
    if (toolbar) observer.observe(toolbar)
    return () => {
      observer.disconnect()
      sheet.style.removeProperty('--overview-top')
      sheet.style.removeProperty('--overview-space')
    }
  }, [])
  return (
    <button ref={ref} className="explain tools" onClick={open}>
      <BookOpen />
      <strong>Как устроена схема</strong>
      {text && <span>{text}</span>}
    </button>
  )
}

export function Explanation({ scene, unit, proposal }) {
  const [open, show] = useState(false)
  const name = (id) => scene.nodes.find((node) => node.id === id)?.name
  const decision = proposal ? proposal.review : lastDecision(unit?.id)
  const exchange = overview(scene, name)
  const summary = decision?.rationale || exchange
  const connected = new Set(scene.edges.flatMap((edge) => [edge.source, edge.target]))
  const [section, choose] = useState(0)
  const tabs = ['Обзор', 'Связи · ' + scene.edges.length, 'Блоки · ' + scene.nodes.length]
  if (!scene.nodes.length) return null
  return (
    <>
      <SummaryButton text={proposal && summary} open={() => show(true)} />
      {open && (
        <SheetDialog title="Как устроена схема" close={() => show(false)}>
          <div className="readingNav">
            <strong>{unit?.name || scene.title}</strong>
            <div role="group" aria-label="Раздел описания">
              {tabs.map((label, index) => (
                <button key={label} aria-pressed={section === index} onClick={() => choose(index)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="readingBody" key={section} tabIndex={0}>
            {section === 0 && (
              <>
                <h3>Назначение</h3>
                <p>{unit?.description || scene.c4?.description || scene.title}</p>
                <h3>Путь данных</h3>
                <p>{exchange}</p>
                {decision && (
                  <section>
                    <h3>{proposal ? 'Почему так' : 'Последнее принятое решение'}</h3>
                    <p>{decision.rationale}</p>
                    <small>{decision.author}</small>
                    <details>
                      <summary>Компромисс</summary>
                      <p>{decision.tradeoff}</p>
                    </details>
                    <details>
                      <summary>Альтернатива</summary>
                      <p>{decision.alternative}</p>
                    </details>
                  </section>
                )}
              </>
            )}
            {section === 1 && (
              <section>
                {!scene.edges.length && <p>Пока нет связей.</p>}
                {scene.edges.map((edge, index) => (
                  <article key={index}>
                    <strong>
                      {name(edge.source)} → {name(edge.target)}
                    </strong>
                    <p>{edge.label || 'Передача данных'}</p>
                    <small>{edge.basis || (edge.inferred ? 'Из кода' : 'На схеме')}</small>
                  </article>
                ))}
              </section>
            )}
            {section === 2 &&
              scene.nodes.map((node) => (
                <article key={node.id}>
                  <strong>{node.name}</strong>
                  <p>{node.description || node.tech}</p>
                  {!connected.has(node.id) && <small>Без связей</small>}
                </article>
              ))}
          </div>
        </SheetDialog>
      )}
    </>
  )
}
