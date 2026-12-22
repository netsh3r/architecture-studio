import React from 'react'
import { zipSync, strToU8 } from 'fflate'
import { Copy, Download, FileCode, Check } from 'lucide-react'
import { pretty } from '../shared/scaffold.mjs'
import { reconcile } from '../shared/reconcile.mjs'
export function download(name, data) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data]))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export const archive = (files) =>
  download(
    'architecture-project.zip',
    zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))),
  )

export function Source({ m, draft, setDraft, edit, report, copy }) {
  const key = 'architecture.json'
  const text = draft?.text ?? pretty(m)
  function apply() {
    try {
      if (edit(reconcile(draft.base, JSON.parse(text), m))) setDraft(null)
    } catch (e) {
      report(e.message)
    }
  }
  return (
    <section className="source">
      <div className="bar">
        <FileCode />
        <code>{key}</code>
        <i />
        <button title="Скопировать код" aria-label="Скопировать код" onClick={() => copy(text)}>
          <Copy />
          <span>Копировать</span>
        </button>
        <button className="primary" onClick={() => download(key, text)}>
          <Download /> JSON
        </button>
      </div>
      <textarea
        className="editor"
        aria-label="Код архитектуры"
        value={text}
        spellCheck={false}
        onChange={(event) => setDraft({ base: draft?.base || m, text: event.target.value })}
      />
      <footer>
        <small>{draft ? 'Черновик JSON' : 'Модель связана со схемой'}</small>
        <i />
        <button disabled={!draft} onClick={() => setDraft(null)}>
          Сбросить
        </button>
        <button disabled={!draft} className="primary" onClick={apply}>
          <Check /> Применить
        </button>
      </footer>
    </section>
  )
}
