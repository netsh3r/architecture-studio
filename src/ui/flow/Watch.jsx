import React, { useState } from 'react'
import { Activity, CircleCheck, CircleX, Clock, FlaskConical, OctagonPause } from 'lucide-react'
import { SheetDialog } from '../SheetDialog.jsx'
import { request } from '../store.jsx'

const states = {
  off: [FlaskConical, 'Автотесты'],
  pending: [Clock, 'В очереди'],
  running: [Activity, 'Проверяю'],
  passed: [CircleCheck, 'Тесты прошли'],
  partial: [OctagonPause, 'Есть пропуски'],
  failed: [CircleX, 'Тест упал'],
  stopped: [OctagonPause, 'Прервано'],
}

function Setup({ suites, pending }) {
  if (!suites.length) {
    return (
      <p>
        Доступных тестов без устройства нет. Когда они появятся в проекте, здесь можно будет включить их
        автоматический запуск.
      </p>
    )
  }
  const integration = suites.filter((suite) => suite.level === 'Интеграционный')
  return (
    <div className="fields">
      <label>
        Что запускать
        <select name="choice" defaultValue={integration.length ? '@integration' : suites[0].file}>
          {!!integration.length && (
            <option value="@integration">Интеграционные · {integration.length}</option>
          )}
          <option value="@all">Все доступные без E2E · {suites.length}</option>
          {suites.map((suite) => (
            <option key={suite.file} value={suite.file}>
              {suite.framework} · {suite.file}
            </option>
          ))}
        </select>
      </label>
      <label>
        Интервал при непрерывных правках
        <select name="interval" defaultValue="30">
          {[15, 30, 60].map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds} секунд
            </option>
          ))}
        </select>
      </label>
      <p>
        Проверка пройдёт сейчас, после паузы в правках и после генерации. Без изменений запусков нет.
      </p>
      <small>
        Тесты выполняют код проекта и могут обращаться к его сервисам. Включайте в доверенной папке.
      </small>
      <button className="primary" disabled={pending}>
        Включить на время работы
      </button>
    </div>
  )
}

function Progress({ watch, inspect, pending }) {
  const { point } = watch
  const location = point?.exact ? 'Строка из стека' : 'Последний записанный шаг'
  return (
    <div className="fields">
      <p>
        {watch.reason} · интервал {watch.interval} с
      </p>
      {watch.total > 0 && (
        <strong>
          Пройдено файлов · {watch.passed} из {watch.total}
        </strong>
      )}
      {watch.file && watch.status !== 'partial' && <code>{watch.file}</code>}
      {!!watch.skipped?.length && <p>Есть пропущенные тесты · {watch.skipped.join(', ')}</p>}
      {watch.status === 'stopped' && <p>Проверьте среду запуска. Лимит на файл — 5 минут.</p>}
      {point && (
        <button type="button" className="line" onClick={() => inspect(point)}>
          {location} ↗
          <code>
            {point.file}:{point.line}
          </code>
        </button>
      )}
      <button className="danger" disabled={pending}>
        Остановить автотесты
      </button>
    </div>
  )
}

export function Watch({ live, model, inspect }) {
  const [open, show] = useState(false)
  const [pending, busy] = useState(false)
  const [error, warn] = useState('')
  const watch = live.editor?.watch
  const status = watch?.status || 'off'
  const [Icon, label] = states[status]
  const suites = (live.suites || []).filter(
    (suite) => suite.level !== 'E2E' && suite.engine !== 'debug',
  )

  function jump(point) {
    show(false)
    inspect(point)
  }

  async function submit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    busy(true)
    warn('')
    try {
      await request('/watch', {
        action: watch ? 'stop' : 'start',
        choice: data.get('choice'),
        interval: Number(data.get('interval')),
      })
      show(false)
    } catch (error) {
      warn(error.message)
    } finally {
      busy(false)
    }
  }

  return (
    <>
      <button
        className="watch"
        data-status={status}
        aria-label={'Фоновые тесты · ' + label}
        title={label}
        onClick={() => show(true)}
      >
        <Icon />
        <span aria-live="polite">{label}</span>
      </button>
      {open && (
        <SheetDialog title="Фоновые тесты" close={() => show(false)}>
          <p>
            Структура схемы проверена · блоков {model.nodes.length}, связей {model.edges.length}.
          </p>
          <form onSubmit={submit}>
            {watch ? (
              <Progress watch={watch} pending={pending} inspect={jump} />
            ) : (
              <Setup suites={suites} pending={pending} />
            )}
          </form>
          {error && <p role="alert">{error}</p>}
        </SheetDialog>
      )}
    </>
  )
}
