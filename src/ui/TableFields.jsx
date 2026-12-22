import React, { useState } from 'react'
import { Search, Table2 } from 'lucide-react'
import { SheetDialog } from './SheetDialog.jsx'
import { columnInfo } from '../diagram/table-layout.mjs'

export function TableFields({ node, full = false }) {
  const rows = full ? node.fields.map(columnInfo) : node.preview
  return (
    <>
      {!full && (
        <span className="tableTitle">
          <Table2 aria-hidden />
          <strong>{node.name}</strong>
          <small>Полей · {node.fields.length}</small>
        </span>
      )}
      <span className={full ? 'columns fullColumns' : 'columns'}>
        {rows.map(({ name, type, keys, required }, i) => (
          <span key={i}>
            {keys.map((key) => (
              <b key={key} title={key === 'PK' ? 'Первичный ключ' : 'Внешний ключ'}>
                {key}
              </b>
            ))}
            <code title={name}>{name}</code>
            <small>{[type, full && required && 'NOT NULL'].filter(Boolean).join(' · ')}</small>
          </span>
        ))}
        {!rows.length && <small>{node.role} · поля не заданы</small>}
      </span>
    </>
  )
}

export function TableTools({ view, visible, locate }) {
  const [query, search] = useState(null)
  const term = query?.trim().toLowerCase()
  const all = visible.nodes.length === view.nodes.length
  return (
    <>
      <button
        onClick={() => search('')}
        aria-label={'Таблицы · ' + view.nodes.length + ' · Поиск таблиц и полей'}
      >
        <Search /> Таблицы · {view.nodes.length}
      </button>
      {visible.center && <button onClick={() => locate('*')}>Все таблицы</button>}
      {!visible.center && visible.canFold && (
        <button aria-pressed={all} onClick={() => locate(all ? '' : '*')}>
          Без связей · {visible.hidden}
        </button>
      )}
      {query !== null && (
        <SheetDialog title="Поиск таблиц и полей" className="symbolSearch" close={() => search(null)}>
          <input
            autoFocus
            type="search"
            aria-label="Таблица или поле"
            placeholder="Таблица или поле"
            value={query}
            onChange={(event) => search(event.target.value)}
          />
          <small>Выберите таблицу, чтобы увидеть её прямые связи.</small>
          <div className="symbolResults tableResults">
            {view.nodes.map((node) => {
              const field = term && node.fields.find((value) => value.toLowerCase().includes(term))
              if (!field && !node.name.toLowerCase().includes(term)) return null
              return (
                <button
                  key={node.id}
                  onClick={() => {
                    search(null)
                    locate(node.id)
                  }}
                >
                  <strong>{node.name}</strong>
                  <small>{field || node.role + ' · полей ' + node.fields.length}</small>
                </button>
              )
            })}
          </div>
        </SheetDialog>
      )}
    </>
  )
}
