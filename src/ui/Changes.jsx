import React, { useState, useEffect } from 'react'
import { Radio, LocateFixed } from 'lucide-react'
import { explainLine } from './code/Replay.jsx'
import { request } from './store.jsx'
import { latestRequest } from './hierarchy.mjs'

const labels = { added: 'Создан файл', deleted: 'Удалён файл', changed: 'Изменён код' }
const clock = new Intl.DateTimeFormat('ru', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
function Diff({ lines, total, start, sign }) {
  if (!total) return null
  return (
    <div className={sign === '+' ? 'insertions' : 'deletions'}>
      {lines.map((text, i) => (
        <div key={i}>
          <b>
            {sign}
            {start + i}
          </b>
          <code>{text || ' '}</code>
        </div>
      ))}
      {total > lines.length && <small>Ещё строк · {total - lines.length}</small>}
    </div>
  )
}

function ChangeDetail({ data, row }) {
  const [note, show] = useState(row.note)
  const [error, fail] = useState('')
  const [reason, setReason] = useState(row.hypothesis)
  const [busy, wait] = useState(false)
  const [analysis] = useState(latestRequest)
  function analyze() {
    wait(true)
    fail('')
    analysis.start(
      (signal) =>
        request(
          '/hierarchy',
          { action: 'explain-change', id: row.id, signature: data.view.signature },
          signal,
        ),
      setReason,
      fail,
      () => wait(false),
    )
  }
  useEffect(() => () => analysis.cancel(), [analysis, data.view.signature])
  const actual = data.view.version === row.version
  useEffect(() => {
    if (!actual || !row.added) return
    const channel = latestRequest()
    channel.start(
      (signal) => request('/hierarchy', { action: 'note', id: row.id }, signal),
      show,
      fail,
    )
    return () => channel.cancel()
  }, [row.id, actual])
  const place = [
    row.unitName,
    row.origin
      ?.replace(/^@part:/, '')
      .split('/')
      .at(-1),
    row.type,
    row.method && row.method + '()',
  ].filter(Boolean)
  const added = row.after[row.focusLine - row.line]
  const interpretation =
    added &&
    added !== '•••' &&
    explainLine(added, {
      module: !row.method,
      name: row.method || row.file,
      language: row.language,
    })
  return (
    <>
      <h3>Где</h3>
      {place.length > 0 && <p>{place.join(' → ')}</p>}
      <strong>
        {row.file}:{row.line}
        {row.end > row.line ? '–' + row.end : ''}
      </strong>
      {actual && row.kind !== 'deleted' && (
        <div className="archLine">
          {row.added > 0 && (
            <button onClick={() => data.inspect('code', { file: row.file, line: row.focusLine })}>
              К строке
            </button>
          )}
          <button
            onClick={() =>
              data.locate(
                row.added ? row.scope : 'file:' + row.file,
                row.added ? row.selection : '',
              )
            }
          >
            <LocateFixed />
            На схеме
          </button>
        </div>
      )}
      {!actual && <small>Снимок предыдущей версии</small>}
      <h3>Что изменилось</h3>
      {note?.what && <p>{note.what}</p>}
      {row.range && <small>Показан диапазон замены с первой до последней изменённой строки.</small>}
      <div className="mapDiff">
        <Diff lines={row.before} total={row.removed} start={row.oldLine} sign="−" />
        <Diff lines={row.after} total={row.added} start={row.line} sign="+" />
      </div>
      <h3>Зачем</h3>
      {note ? (
        <small>Follow Codex · совпадение по строке</small>
      ) : (
        <p>
          {error ||
            (actual && row.added && note === undefined
              ? 'Ищу пояснение к строке…'
              : 'Нет пояснения агента к этой правке.')}
        </p>
      )}
      {note?.why && (
        <p>
          <strong>Техническая причина</strong>
          <br />
          {note.why}
        </p>
      )}
      {!note?.why && interpretation && (
        <p>
          <strong>Как работает строка · по коду</strong>
          <br />
          {interpretation}
        </p>
      )}
      <p>
        <strong>Продуктовая цель</strong>
        <br />
        {note?.goal || 'Не указана.'}
      </p>
      {reason ? (
        <div className="blockDetails">
          <strong>Предположение ИИ</strong>
          <p>{reason.technical}</p>
          <p>{reason.product}</p>
        </div>
      ) : (
        actual &&
        (!note?.why || !note?.goal) && (
          <div className="reasonRequest">
            {busy ? (
              <button
                onClick={() => {
                  analysis.cancel()
                  wait(false)
                }}
              >
                Отменить объяснение
              </button>
            ) : (
              <button onClick={analyze}>Объяснить правку с ИИ</button>
            )}
            <small>
              Codex получит путь, имена и показанные строки до и после. Его вывод будет отмечен как
              предположение.
            </small>
          </div>
        )
      )}
    </>
  )
}

export function Changes({ data, pinned, pin }) {
  const rows = data.changes
  const row = rows.find((r) => r.id === pinned) || rows[0]
  return (
    <div className="changeLog">
      <div className="archLine">
        <strong>
          <Radio /> Изменения кода
        </strong>
        {pinned && <button onClick={() => pin()}>К последней</button>}
      </div>
      {!row ? (
        <p>
          Слежу за сохранениями в папке проекта. Здесь появятся изменённые строки, их место на схеме
          и доступные пояснения агента.
        </p>
      ) : (
        <>
          <small>За время работы · последние {rows.length}</small>
          <div className="changeList">
            {rows.map((r) => (
              <button
                key={r.id}
                aria-pressed={row.id === r.id}
                title={r.file}
                onClick={() => pin(r.id)}
              >
                <span>
                  {r.file.split('/').at(-1)}:{r.focusLine}
                </span>
                <small>{clock.format(r.time)}</small>
                <small>
                  {labels[r.kind]} · +{r.added} −{r.removed}
                </small>
              </button>
            ))}
          </div>
          <ChangeDetail key={row.id} data={data} row={row} />
        </>
      )}
    </div>
  )
}
