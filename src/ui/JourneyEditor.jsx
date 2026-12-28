import React, { useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Plus, Trash2, X } from 'lucide-react'
import { Tool } from './Canvas.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { blankStep, compactJourney } from './journeyModel.mjs'

export function JourneyEditor({ source, components, save, close, busy, error, cursor }) {
  const [item, set] = useState(source)
  const [variant, choose] = useState(Math.min(cursor.variant, source.paths.length - 1))
  const [index, select] = useState(() =>
    Math.min(cursor.position, source.paths[variant].order.length - 1),
  )
  const [notice, warn] = useState('')
  const atLimit = new Set(item.paths.flatMap((p) => p.order)).size >= 60
  const [file, selectFile] = useState('')
  const [number, line] = useState('1')
  const path = item.paths[variant]
  const id = path.order[index]
  const step = item.steps[id - 1]
  const shared = item.paths.flatMap((p) => p.order).filter((n) => n === id).length > 1
  const patch = (fields) => set({ ...item, ...fields, origin: 'manual' })
  const changePath = (fields, extra = {}) =>
    patch({ ...extra, paths: item.paths.map((p, i) => (i === variant ? { ...p, ...fields } : p)) })
  const changeStep = (fields) =>
    patch({ steps: item.steps.map((s, i) => (i === id - 1 ? { ...s, ...fields } : s)) })
  function point(i) {
    select(i)
    selectFile('')
    line('1')
  }
  function go(i) {
    choose(i)
    point(0)
  }
  function copy() {
    patch({ paths: [...item.paths, { ...path, name: 'Вариант ' + (item.paths.length + 1) }] })
    go(item.paths.length)
  }
  function move(delta) {
    const order = path.order.slice()
    order.splice(index, 1)
    order.splice(index + delta, 0, id)
    changePath({ order })
    point(index + delta)
  }
  function insert(replace) {
    const order = path.order.slice()
    order.splice(index + (replace ? 0 : 1), replace ? 1 : 0, item.steps.length + 1)
    changePath({ order }, { steps: [...item.steps, replace ? structuredClone(step) : blankStep()] })
    point(index + (replace ? 0 : 1))
  }
  function remove() {
    if (!confirm('Убрать шаг из этого варианта?')) return
    changePath({ order: path.order.filter((_, i) => i !== index) })
    point(Math.max(0, index - 1))
  }
  function removePath() {
    if (confirm('Удалить вариант «' + path.name + '» вместе с его уникальными шагами?')) {
      patch({ paths: item.paths.filter((_, i) => i !== variant) })
      go(0)
    }
  }
  function dismiss() {
    if (busy) return false
    if (item !== source && !confirm('Закрыть без сохранения изменений?')) return false
    close()
  }
  function submit(e) {
    e.preventDefault()
    warn('')
    const result = compactJourney(item)
    for (const [i, p] of result.paths.entries()) {
      const bad = p.order.findIndex(
        (n) => !result.steps[n - 1].title.trim() || !result.steps[n - 1].detail.trim(),
      )
      if (bad >= 0 || !p.name.trim() || !p.outcome.trim()) {
        go(i)
        point(Math.max(0, bad))
        warn('Заполните действие, описание и результат выбранного варианта.')
        return
      }
    }
    save(result, { variant, position: index })
  }
  const selectedParts = step.components.map((id) => components.get(id)).filter(Boolean)
  const knownFiles = selectedParts.flatMap((c) => c.files).sort()
  const ready =
    file &&
    knownFiles.includes(file) &&
    Number.isSafeInteger(+number) &&
    +number > 0 &&
    !step.refs.some((r) => r.file === file && r.line === +number)
  return (
    <SheetDialog
      title={source.title ? 'Изменить пользовательский путь' : 'Новый пользовательский путь'}
      className="journeyDialog"
      close={dismiss}
    >
      <form onSubmit={submit} className="journeyForm">
        <fieldset disabled={!!busy}>
          <div className="journeyPair">
            <label>
              Название
              <input
                required
                maxLength={140}
                value={item.title}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <label>
              Кто проходит путь
              <input
                required
                maxLength={140}
                value={item.actor}
                onChange={(e) => patch({ actor: e.target.value })}
              />
            </label>
          </div>
          <label>
            Описание
            <textarea
              required
              rows="2"
              maxLength={900}
              value={item.description}
              onChange={(e) => patch({ description: e.target.value })}
            />
          </label>
          <div className="row">
            <select
              value={variant}
              aria-label="Редактируемый вариант"
              onChange={(e) => go(+e.target.value)}
            >
              {item.paths.map((p, i) => (
                <option key={i} value={i}>
                  {i + 1}. {p.name}
                </option>
              ))}
            </select>
            <button type="button" onClick={copy} disabled={item.paths.length >= 60}>
              <Copy /> Ветвление
            </button>
            <Tool
              label="Удалить вариант"
              icon={Trash2}
              disabled={item.paths.length === 1}
              onClick={removePath}
            />
          </div>
          <label>
            Условие или вариант пути
            <input
              required
              value={path.name}
              maxLength={140}
              onChange={(e) => changePath({ name: e.target.value })}
            />
          </label>
          <div className="journeyTabs">
            {path.order.map((n, i) => (
              <button
                key={i}
                type="button"
                aria-current={index === i ? 'step' : undefined}
                title={item.steps[n - 1].title}
                onClick={() => point(i)}
              >
                {i + 1}
              </button>
            ))}
            <button
              type="button"
              disabled={atLimit || path.order.length >= 80}
              onClick={() => insert(false)}
            >
              <Plus /> Шаг
            </button>
          </div>
          <div className="journeyEditStep">
            <div className="row">
              <strong>Шаг {index + 1}</strong>
              <i />
              <Tool
                label="На шаг раньше"
                icon={ArrowUp}
                disabled={!index}
                onClick={() => move(-1)}
              />
              <Tool
                label="На шаг позже"
                icon={ArrowDown}
                disabled={index === path.order.length - 1}
                onClick={() => move(1)}
              />
              <Tool
                label="Убрать шаг"
                icon={Trash2}
                disabled={path.order.length === 1}
                onClick={remove}
              />
            </div>
            {shared && (
              <div className="row">
                Этот шаг встречается несколько раз.
                <button type="button" disabled={atLimit} onClick={() => insert(true)}>
                  Отделить шаг
                </button>
              </div>
            )}
            <label>
              Действие
              <input
                required
                maxLength={140}
                value={step.title}
                onChange={(e) => changeStep({ title: e.target.value })}
              />
            </label>
            <label>
              Что происходит
              <textarea
                required
                rows="3"
                maxLength={900}
                value={step.detail}
                onChange={(e) => changeStep({ detail: e.target.value })}
              />
            </label>
            <details className="processFields">
              <summary>Условия BPMN</summary>
              <label>
                Условие входа в этот шаг
                <input
                  value={step.when || ''}
                  maxLength={90}
                  placeholder="Например, очередь выбрана"
                  onChange={(e) => changeStep({ when: e.target.value })}
                />
              </label>
              <label>
                Вопрос на развилке после шага
                <input
                  value={step.question || ''}
                  maxLength={90}
                  placeholder="Например, удалось сохранить?"
                  onChange={(e) => changeStep({ question: e.target.value })}
                />
              </label>
            </details>
            {selectedParts.map((c) => (
              <div className="row" key={c.id}>
                {c.name}
                <i />
                <Tool
                  icon={X}
                  label={'Отвязать ' + c.name}
                  onClick={() => {
                    if (
                      step.refs.some((r) => c.files.includes(r.file)) &&
                      !confirm('Отвязать компонент и его ссылки на код?')
                    )
                      return
                    changeStep({
                      components: step.components.filter((id) => id !== c.id),
                      refs: step.refs.filter((r) => !c.files.includes(r.file)),
                    })
                  }}
                />
              </div>
            ))}
            <select
              aria-label="Привязать компонент"
              value=""
              disabled={step.components.length >= 12}
              onChange={(e) => changeStep({ components: [...step.components, e.target.value] })}
            >
              <option value="" disabled>
                Привязать компонент…
              </option>
              {[...components.values()]
                .filter((c) => !step.components.includes(c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parent} · {c.name}
                  </option>
                ))}
            </select>
            {step.refs.map((r, i) => (
              <div className="row" key={i}>
                <span>
                  {r.file}:{r.line}
                </span>
                <i />
                <Tool
                  icon={X}
                  label={'Убрать ссылку ' + (i + 1)}
                  onClick={() => changeStep({ refs: step.refs.filter((_, k) => k !== i) })}
                />
              </div>
            ))}
            {!!knownFiles.length && step.refs.length < 5 && (
              <div className="row">
                <select
                  aria-label="Файл шага"
                  value={file}
                  onChange={(e) => selectFile(e.target.value)}
                >
                  <option value="">Файл…</option>
                  {knownFiles.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
                <input
                  aria-label="Номер строки"
                  type="number"
                  min="1"
                  value={number}
                  onChange={(e) => line(e.target.value)}
                />
                <Tool
                  label="Добавить ссылку на код"
                  icon={Plus}
                  disabled={!ready}
                  onClick={() => {
                    changeStep({ refs: [...step.refs, { file, line: +number }] })
                    selectFile('')
                  }}
                />
              </div>
            )}
            {step.refs.length > 0 && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={step.uncertain}
                  onChange={(e) => changeStep({ uncertain: e.target.checked })}
                />{' '}
                Требует проверки
              </label>
            )}
          </div>
          <label>
            Чем заканчивается вариант
            <textarea
              required
              rows="2"
              maxLength={900}
              value={path.outcome}
              onChange={(e) => changePath({ outcome: e.target.value })}
            />
          </label>
        </fieldset>
        {atLimit && <small>Достигнут предел в 60 разных шагов для одного пути.</small>}
        {(error || notice) && <p role="alert">{error || notice}</p>}
        <div className="row journeyActions">
          <button type="button" disabled={!!busy} onClick={dismiss}>
            Отмена
          </button>
          <button disabled={!!busy} className="primary">
            {busy ? 'Сохраняю…' : 'Сохранить путь'}
          </button>
        </div>
      </form>
    </SheetDialog>
  )
}
