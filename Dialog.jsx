import React, { useEffect, useRef, useState } from 'react'
import { X, Copy, FilePlus2, Upload, Download } from 'lucide-react'
import { Badge, Tool } from './Canvas.jsx'
import { kinds } from './model.mjs'
import { pretty } from './scaffold.mjs'
import { download } from './Source.jsx'
import { ProjectPicker } from './ProjectPicker.jsx'
export function Dialog({ mode, m, from, close, add, wire, rename, preview, copy, path, report }) {
  const titles = {
    add: 'Добавить компонент',
    link: 'Новая связь',
    settings: 'Управление схемой',
    projects: 'Открыть проект',
    help: 'Работа с другими чатами',
  }
  const ref = useRef(),
    [source, setSource] = useState(from || m.nodes[0]?.id),
    [target, setTarget] = useState(m.nodes.find((n) => n.id !== (from || m.nodes[0]?.id))?.id)
  useEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  const options = m.nodes.map((n) => (
    <option value={n.id} key={n.id}>
      {n.name} · {n.id}
    </option>
  ))
  const prompt =
    'Работаем со схемой «' +
    m.title +
    '». Прочитай ' +
    path +
    '. Редактируй только этот файл модели. ' +
    'По моим описаниям меняй схему, сохраняя остальные id, позиции и связи.'
  return (
    <dialog
      ref={ref}
      aria-labelledby="modal-title"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogBody">
        <div className="row">
          <h2 id="modal-title">{titles[mode]}</h2>
          <i />
          <Tool icon={X} label="Закрыть" onClick={close} />
        </div>
        {mode === 'add' && (
          <div className="palette">
            {Object.entries(kinds).map(([k, name]) => (
              <button key={k} onClick={() => add(k)}>
                <Badge kind={k} />
                {name}
              </button>
            ))}
          </div>
        )}
        {mode === 'link' && (
          <form
            className="fields"
            onSubmit={(e) => {
              e.preventDefault()
              wire({ source, target, label: e.target.elements.protocol.value })
            }}
          >
            <label>
              Откуда
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                {options}
              </select>
            </label>
            <label>
              Куда
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                {options}
              </select>
            </label>
            <label>
              Подпись
              <input name="protocol" maxLength={64} placeholder="Например, REST" />
            </label>
            <button className="primary" disabled={source === target}>
              Соединить
            </button>
          </form>
        )}
        {mode === 'projects' && <ProjectPicker />}
        {mode === 'settings' && (
          <>
            <form
              className="fields"
              onSubmit={(e) => {
                e.preventDefault()
                rename(e.target.elements.titleText.value)
              }}
            >
              <label>
                Название
                <input
                  name="titleText"
                  defaultValue={m.title}
                  maxLength={80}
                  required
                  pattern=".*\S.*"
                />
              </label>
              <button className="primary">Сохранить</button>
            </form>
            <button onClick={() => download('architecture.json', pretty(m))}>
              <Download />
              Сохранить копию JSON
            </button>
            <button onClick={(e) => e.currentTarget.nextSibling.click()}>
              <Upload />
              Открыть файл JSON
            </button>
            <input
              type="file"
              hidden
              accept=".json"
              onChange={async (e) => {
                try {
                  preview(JSON.parse(await e.target.files[0].text()))
                } catch (err) {
                  report(err.message)
                }
              }}
            />
            <button onClick={() => preview({ title: 'Новая схема', nodes: [], edges: [] })}>
              <FilePlus2 />
              Начать с пустой схемы
            </button>
            <small>
              После применения текущая схема будет заменена. Сохраните копию, если хотите открыть её
              позже.
            </small>
          </>
        )}
        {mode === 'help' && (
          <>
            <p>
              В чате Codex с доступом к этой папке отправьте инструкцию и опишите изменения. Схема
              обновится автоматически.
            </p>
            <code>{path}</code>
            <button className="primary" onClick={() => copy(prompt)}>
              <Copy />
              Копировать инструкцию
            </button>
            <p>
              Если у чата нет доступа к файлам, передайте модель. Вставьте ответ во вкладку «Модель» и
              нажмите «Применить».
            </p>
            <button
              onClick={() =>
                copy(
                  'Измени эту архитектуру по моему описанию. Верни целиком JSON того же формата без Markdown. Сохрани id и координаты неизменённых блоков.\n' +
                    pretty(m),
                )
              }
            >
              <Copy />
              Копировать модель для чата
            </button>
          </>
        )}
      </div>
    </dialog>
  )
}
