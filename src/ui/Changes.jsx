import React, { useState, useEffect } from 'react'
import { Radio, LocateFixed, ArrowRight, ArrowLeft } from 'lucide-react'
import { Tool } from './Canvas.jsx'
import { AnswerModel } from './ModelPicker.jsx'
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

function ChangeDetail({ data, row, automatic }) {
  const [note, show] = useState(row.note)
  const [error, fail] = useState('')
  const settings = data.explanationModel
  const saved = row.hypothesis?.settings
  const matches = saved?.engine === settings.engine && saved?.effort === settings.effort
  const actual = data.view.liveVersion === row.version
  const [reason, setReason] = useState(matches || !actual ? row.hypothesis : null)
  const [busy, wait] = useState(false)
  const [analysis] = useState(latestRequest)
  const [attempted, markAttempt] = useState(false)
  function analyze() {
    markAttempt(true)
    wait(true)
    fail('')
    analysis.start(
      (signal) => request('/hierarchy', { action: 'explain-change', id: row.id, settings }, signal),
      setReason,
      fail,
      () => wait(false),
    )
  }
  useEffect(() => {
    wait(false)
    return () => analysis.cancel()
  }, [analysis, data.view.liveVersion, automatic])
  useEffect(() => {
    if (!actual || !row.added || row.note) return
    const channel = latestRequest()
    channel.start(
      (signal) => request('/hierarchy', { action: 'note', id: row.id }, signal),
      show,
      (message) => {
        show(null)
        fail(message)
      },
    )
    return () => channel.cancel()
  }, [row.id, actual])
  const formatting = row.meaning?.formatting
  const canExplain = actual && !formatting && (!note?.why || !note?.goal) && !reason
  const waitingForNote = actual && row.added > 0 && note === undefined
  // При серии сохранений разбираем только остановившийся на экране участок.
  useEffect(() => {
    if (!automatic || !canExplain || attempted || waitingForNote || document.hidden) return
    const timer = setTimeout(() => {
      if (!document.hidden) analyze()
    }, 1800)
    return () => clearTimeout(timer)
  }, [automatic, canExplain, attempted, waitingForNote, row.id])
  const place = [
    row.unitName,
    row.origin
      ?.replace(/^@part:/, '')
      .split('/')
      .at(-1),
    row.type,
    row.method && row.method + '()',
  ].filter(Boolean)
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
            <button
              onClick={() =>
                data.inspect('code', {
                  file: row.file,
                  line: row.focusLine,
                  snapshot: 'preview',
                  signature: undefined,
                  version: row.version,
                })
              }
            >
              К строке
            </button>
          )}
          <button
            onClick={() => {
              if (data.state.code) data.fileMode('split')
              data.locate(
                row.added ? row.scope : 'file:' + row.file,
                row.added ? row.selection : '',
                row.version,
              )
            }}
          >
            <LocateFixed />
            На схеме
          </button>
        </div>
      )}
      {!actual && <small>Снимок предыдущей версии</small>}
      <ChangeExplanation row={row} note={note} reason={reason} />
      {error && <p role="alert">{error}</p>}
      {row.range && <small>Показан диапазон замены с первой до последней изменённой строки.</small>}
      <div className="mapDiff">
        <Diff lines={row.before} total={row.removed} start={row.oldLine} sign="−" />
        <Diff lines={row.after} total={row.added} start={row.line} sign="+" />
      </div>
      {canExplain && (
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
          {!data.following && (
            <small>
              Codex получит путь, имена и показанные строки до и после. Вывод ИИ будет отмечен как
              предположение.
            </small>
          )}
        </div>
      )}
    </>
  )
}

export function ChangeExplanation({ row, note = row.note, reason = row.hypothesis }) {
  const { text, effect, formatting } = row.meaning || {}
  const hint = !text && !note?.what && !reason && !!row.hints?.length
  const comment =
    !row.range && row.after.map((s) => s.match(/^\s*(?:\/\/|#|--)\s+(.+)$/)?.[1]).find(Boolean)
  return (
    <>
      {(text || note?.what || hint) && (
        <h3>{formatting ? 'Только форматирование' : 'Что изменилось'}</h3>
      )}
      {note?.what && <p>{note.what}</p>}
      {text && !note?.what && <p>{text}</p>}
      {effect && (
        <p>
          <strong>{formatting ? 'Как работает код' : 'Что это даёт'}</strong>
          <br />
          {effect}
        </p>
      )}
      {hint && <LogicHint hints={row.hints} row={row} />}
      {note?.why || note?.goal ? (
        <div className="changeReason">
          <h3>Зачем</h3>
          <small>
            {note.source === 'cli'
              ? 'Пояснение агента · CLI'
              : 'Follow Codex · совпадение по строке'}
          </small>
          {note.why && <p>{note.why}</p>}
          {note.goal && note.goal !== note.why && (
            <p>
              <strong>Для пользователя</strong>
              <br />
              {note.goal}
            </p>
          )}
        </div>
      ) : (
        comment && (
          <p>
            <strong>Комментарий в коде</strong>
            <br />
            {comment}
          </p>
        )
      )}
      {reason && (
        <div className="changeReason">
          <h3>Возможная причина · версия ИИ</h3>
          <p>{reason.technical}</p>
          <p>{reason.product}</p>
          <AnswerModel runtime={reason.runtime} />
        </div>
      )}
    </>
  )
}

const behavior = {
  formula: 'Изменился расчёт. Для тех же исходных данных результат может оказаться другим.',
  condition: 'Изменилось условие. Проверьте, когда выполняется эта ветка.',
  filter: 'Изменился отбор данных. Проверьте, какие записи попадут в результат.',
  result: 'Изменилось выражение, которое возвращает результат или завершает операцию.',
}

function LogicHint({ hints, row }) {
  const before = row?.before[0]?.trim()
  const after = row?.after[0]?.trim()
  const subtraction = before?.match(/^return\s+(\w+)\s*-\s*(\w+)\s*;?$/)
  const removed = subtraction && after?.replace(/;$/, '') === 'return ' + subtraction[1]
  return (
    <div className="logicHint">
      <strong>Возможно, изменилось поведение</strong>
      <p>
        {removed ? (
          <>
            Из расчёта убрали вычитание <code>{subtraction[2]}</code>. При положительном значении
            результат может вырасти.
          </>
        ) : (
          behavior[hints[0]]
        )}
      </p>
    </div>
  )
}

function Review({ data, leave }) {
  const { view, review, later, accept, busy } = data
  const { preview, outdated } = view
  const { files, blocks, links, structural, logic, technical, legacy } = view.review
  const [selected, select] = useState('')
  const row = files.find((r) => r.file === selected)
  const [diff, setDiff] = useState()
  const [error, fail] = useState('')
  useEffect(() => {
    if (!row || outdated) return
    const channel = latestRequest()
    fail('')
    setDiff(null)
    channel.start(
      (signal) =>
        request(
          '/hierarchy',
          { action: 'review-file', token: view.review.token, file: row.file },
          signal,
        ),
      setDiff,
      fail,
    )
    return () => channel.cancel()
  }, [selected, view.review.token, outdated])
  const edited = blocks.added || blocks.removed || links.added || links.removed || structural
  return (
    <section className="snapshotReview" aria-label="Изменения относительно схемы">
      <h2>
        {outdated
          ? 'Код снова изменился'
          : preview
            ? 'Предпросмотр изменений'
            : 'С последнего обновления'}
      </h2>
      {outdated ? (
        <p>Обновите сравнение перед применением. Схема сохранена.</p>
      ) : (
        <>
          {legacy && (
            <p>
              В старом индексе нет контрольных сумм. Видны различия структуры, часть правок внутри
              методов могла остаться незамеченной.
            </p>
          )}
          {view.review.localPreview ? (
            <>
              <p>
                Список показывает изменения файлов. Локальная проверка не повторяет группировку ИИ и
                может пропустить внешние связи.
              </p>
              <button disabled={!!busy} onClick={() => data.inspect('refresh', { ai: true })}>
                Проверить с ИИ-архитектором
              </button>
            </>
          ) : edited ? (
            <p>
              {structural > 0 && (
                <>
                  Изменилась структура файлов · {structural}
                  <br />
                </>
              )}
              Блоки C2–C3 · +{blocks.added} −{blocks.removed}
              <br />
              Связи · +{links.added} −{links.removed}
            </p>
          ) : (
            !legacy && <p>Состав блоков и связей прежний.</p>
          )}
          {!!logic && <p className="possible">Возможно, изменилась логика · {logic}</p>}
          {!!technical && <small>Прочие правки в файлах · {technical}</small>}
          {preview && (
            <>
              {files.length > 0 && (
                <div className="reviewFiles">
                  {files.map((f) => (
                    <button
                      key={f.file}
                      title={f.file}
                      onClick={() => select(f.file === selected ? '' : f.file)}
                      aria-expanded={selected === f.file}
                    >
                      <span>{f.file}</span>
                      <small>
                        {f.kind === 'added'
                          ? 'Новый файл'
                          : f.kind === 'removed'
                            ? 'Удалён'
                            : f.hints.length
                              ? {
                                  formula: 'Расчёт',
                                  filter: 'Фильтр',
                                  condition: 'Условие',
                                  result: 'Результат',
                                }[f.hints[0]]
                              : f.formatting
                                ? 'Оформление'
                                : f.structure
                                  ? 'Структура'
                                  : 'Правка'}
                      </small>
                    </button>
                  ))}
                </div>
              )}
              {row && (
                <div className="reviewDetail">
                  <strong>{row.file}</strong>
                  {row.method && (
                    <p>
                      {[row.method.type, row.method.name + '()'].filter(Boolean).join('.')} · строка{' '}
                      {row.method.line}
                      {row.methodCount > 1 ? ' и ещё ' + (row.methodCount - 1) : ''}
                    </p>
                  )}
                  {row.kind !== 'removed' && (
                    <button onClick={() => review(row.method?.scope || row.scope, row.method?.id)}>
                      <ArrowRight />
                      Перейти к блоку
                    </button>
                  )}
                  {error ? (
                    <p role="alert">{error}</p>
                  ) : diff?.file !== row.file ? (
                    <small>Сверяю строки…</small>
                  ) : diff.rows ? (
                    <div className="mapDiff">
                      {diff.rows.map((h, i) => (
                        <React.Fragment key={i}>
                          <Diff lines={h.before} total={h.removed} start={h.oldLine} sign="−" />
                          <Diff lines={h.after} total={h.added} start={h.line} sign="+" />
                        </React.Fragment>
                      ))}
                      {diff.more && <small>Показаны первые 10 правок файла.</small>}
                    </div>
                  ) : (
                    <small>
                      Прежний текст не сохранился. После перезапуска доступны структура и отпечатки
                      кода.
                    </small>
                  )}
                  {!!row.hints.length && (
                    <LogicHint
                      hints={row.hints}
                      row={diff?.file === row.file && diff.rows?.length === 1 ? diff.rows[0] : null}
                    />
                  )}
                </div>
              )}
              <small>Обновится только схема. Файлы проекта останутся как есть.</small>
            </>
          )}
        </>
      )}
      <div className="reviewActions">
        {preview && !outdated ? (
          <button className="primary" disabled={!!busy} onClick={accept}>
            {busy === 'accept'
              ? 'Сверяю файлы…'
              : view.review.localPreview
                ? 'Заменить локальной схемой'
                : 'Актуализировать'}
          </button>
        ) : (
          <button className="primary" disabled={!!busy} onClick={() => review()}>
            {outdated ? 'Обновить сравнение' : 'Посмотреть изменения'}
          </button>
        )}
        <button
          disabled={!!busy}
          onClick={() => {
            later()
            leave()
          }}
        >
          Позже
        </button>
      </div>
    </section>
  )
}

export function Changes({ data, leave, automatic, setAutomatic }) {
  const { pinned, pin, following, track, cursor } = data
  const rows = data.changes
  const row = rows.find((r) => r.id === pinned) || rows[0]
  const detailKey = JSON.stringify([row?.id, data.explanationModel])
  const batch = rows.filter((r) => r.version === data.view.liveVersion)
  const index = batch.indexOf(row)
  const log = React.useRef()
  React.useLayoutEffect(() => {
    if (following && log.current) log.current.parentElement.scrollTop = 0
  }, [following, row?.id, pinned, cursor?.file])
  return (
    <div className="changeLog" ref={log}>
      {data.root && (
        <div className="trackedFolder">
          <small>
            {data.checkedAt
              ? 'Проверено в ' + clock.format(data.checkedAt)
              : 'Проверяю папку проекта'}
          </small>
          <strong>{data.root}</strong>
          {data.scanError && (
            <p role="alert">Слежение прервано. Повторяю подключение. {data.scanError}</p>
          )}
        </div>
      )}
      {data.view.review && !following && (
        <Review key={data.view.review.token} data={data} leave={leave} />
      )}
      <div className="archLine">
        <strong>
          <Radio />{' '}
          {following ? (pinned ? 'Слежение на паузе' : 'Слежу за кодом') : 'Изменения кода'}
        </strong>
        {pinned && <button onClick={() => pin()}>К последней</button>}
      </div>
      {following && (
        <div className="reasonRequest">
          <label>
            <input
              type="checkbox"
              checked={automatic}
              onChange={(e) => setAutomatic(e.target.checked)}
              aria-describedby="explainNote"
            />
            Объяснять правки с ИИ автоматически
          </label>
          <small id="explainNote">
            Codex получит путь, имена и видимые строки до и после. Его вывод — предположение.
          </small>
        </div>
      )}
      {!following && (
        <button className="trackStart" onClick={() => track(true)}>
          Следить на схеме
        </button>
      )}
      {following && !cursor && index >= 0 && batch.length > 1 && (
        <div className="archLine changeSteps">
          <Tool
            icon={ArrowLeft}
            label="Предыдущий участок правки"
            disabled={!index || !!data.busy}
            onClick={() => pin(batch[index - 1].id)}
          />
          <span>
            Участок {index + 1} из {batch.length}
          </span>
          <Tool
            icon={ArrowRight}
            label="Следующий участок правки"
            disabled={index + 1 === batch.length || !!data.busy}
            onClick={() => pin(batch[index + 1].id)}
          />
        </div>
      )}
      {cursor && (
        <section>
          <h3>Открыто в VS Code</h3>
          <p>
            {[cursor.unitName, cursor.type, cursor.method && cursor.method + '()']
              .filter(Boolean)
              .join(' → ')}
          </p>
          <strong>
            {cursor.file}:{cursor.line}
          </strong>
          <button
            className="archRef"
            onClick={() =>
              data.inspect('code', {
                file: cursor.file,
                line: cursor.line,
                snapshot: 'preview',
                signature: undefined,
                version: cursor.version,
              })
            }
          >
            Разобрать строку
          </button>
        </section>
      )}
      {!row ? (
        cursor ? null : (
          <p>
            {following
              ? 'Жду сохранений в этой папке. Если агент работает в другой копии проекта, откройте её через «Открыть проект».'
              : 'Здесь появятся сохранённые правки и пояснения агента. Включите слежение, чтобы сразу переходить к месту изменения.'}
          </p>
        )
      ) : (
        <>
          {following && !cursor && (
            <ChangeDetail key={detailKey} data={data} row={row} automatic={automatic} />
          )}
          <h3>Сохранения · {rows.length}</h3>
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
                  {r.meaning?.formatting ? 'Форматирование' : labels[r.kind]} · +{r.added} −
                  {r.removed}
                </small>
              </button>
            ))}
          </div>
          {!following && <ChangeDetail key={detailKey} data={data} row={row} />}
        </>
      )}
      {following && data.view.review && (
        <Review key={data.view.review.token} data={data} leave={leave} />
      )}
    </div>
  )
}
