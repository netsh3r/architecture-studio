import React, { useState } from 'react'
import { ArrowRight, Check, FileCode, Play } from 'lucide-react'
import { modelDescription, useAI } from '../ModelPicker.jsx'
import { Draft, Files, Report, Writing } from './Review.jsx'

function Requirements({ data, perform, brief, setBrief, file, setFile }) {
  const { build } = useAI()
  return (
    <div className="stepInputs">
      <label>
        Требования к этапу
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          maxLength={4000}
          placeholder="Что должно работать и как вы это проверите?"
        />
      </label>
      {data.documents.length > 0 && (
        <label>
          Документ проекта
          <select value={file} onChange={(e) => setFile(e.target.value)}>
            <option value="">Без документа</option>
            {data.documents.map((path) => (
              <option key={path}>{path}</option>
            ))}
          </select>
        </label>
      )}
      <small>
        Codex получит схему, требования, принятые решения и фрагменты кода. Из документа
        возьмём до 60 строк и 3 200 знаков.
      </small>
      <small>{modelDescription(build)}</small>
      <button
        className="primary"
        disabled={!brief.trim() && !file}
        onClick={() => perform('prepare', { brief, file })}
      >
        <Play /> Подготовить этап
      </button>
      <small>Сначала вы увидите код. В папке проекта пока ничего не изменится.</small>
    </div>
  )
}

export function Step({ state, Preview }) {
  const { step, data, work, perform, next, select } = state
  const accepted = data.accepted.find((entry) => entry.id === step.id)
  const draft = data.draft?.id === step.id && data.draft
  const [brief, setBrief] = useState(draft?.brief || '')
  const [selected, setFile] = useState(
    draft?.document?.file || data.accepted.at(-1)?.document?.file || '',
  )
  const file = data.documents.includes(selected) ? selected : ''
  return (
    <div className="stepBody">
      {accepted && (
        <section className="stepReceipt">
          <h3>
            <Check /> Записано в kontur-generated
          </h3>
          <p>{accepted.brief || accepted.document?.file}</p>
          {accepted.report && <Report report={accepted.report} />}
          {accepted.files[0]?.text ? (
            <Files plan={accepted} files={accepted.files} state={state} Preview={Preview} />
          ) : (
            <button disabled={!!work} onClick={() => perform('review')}>
              <FileCode /> Показать записанный код · {accepted.files.length}
            </button>
          )}
          <p>{accepted.verify}</p>
        </section>
      )}
      {!accepted && next !== step && (
        <p>
          К этому этапу можно приступить после записи предыдущих. Сейчас доступен этап «
          {next?.name}».
        </p>
      )}
      {next && step !== next && (
        <button onClick={() => select(next.id)}>
          К этапу «{next.name}» <ArrowRight />
        </button>
      )}
      {next === step && (
        <>
          {!data.draft && !work && (
            <Requirements {...{ data, perform, brief, setBrief, file, setFile }} />
          )}
          {work?.action === 'prepare' && <Writing state={state} Preview={Preview} />}
          {draft && <Draft state={state} draft={draft} Preview={Preview} />}
        </>
      )}
    </div>
  )
}
