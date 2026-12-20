import React, { useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { SheetDialog } from './SheetDialog.jsx'

const guide = [
  [
    'C2 · Контейнеры',
    'Приложения, сервисы, очереди и базы. Здесь видно, где хранятся данные и как запрос проходит между системами.',
  ],
  [
    'C3 · Компоненты',
    'Внутренние части одного контейнера и их соседи. Здесь можно найти, кто проверяет запрос, применяет правила и сохраняет результат.',
  ],
  [
    'C4 · Классы и данные',
    'Стрелки показывают связи классов с другими классами и внешними источниками. Нажмите на класс или модуль, чтобы увидеть его методы и вызовы. Для базы сразу открываются таблицы, поля и ключи.',
  ],
]

export function LevelHelp({ level }) {
  const [visible, show] = useState(false)
  return (
    <>
      <button
        className="levelHelp"
        aria-label={'Подсказка об уровнях · C' + level}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <CircleHelp aria-hidden size={17} />
      </button>
      {visible && (
        <SheetDialog title="Как читать схему" close={() => show(false)}>
          {guide.map(([title, text], index) => (
            <section key={title} className="guideRow" aria-current={index + 2 === level || undefined}>
              <h3>{title}</h3>
              <p>{text}</p>
            </section>
          ))}
        </SheetDialog>
      )}
    </>
  )
}
