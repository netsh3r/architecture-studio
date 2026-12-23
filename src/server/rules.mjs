import { readFileSync } from 'node:fs'
import { studioPath } from './paths.mjs'

// Читаем только доверенный каталог самой установки, независимо от выбранного репозитория.
export const rulesPath = studioPath('docs/language-rules.md')
const sections = readFileSync(rulesPath, 'utf8')
  .split(/^## /m)
  .slice(1)
  .map((section) => {
    const [title, ...body] = section.trim().split('\n')
    return { languages: title.split(', '), body: body.join('\n') }
  })

export function rulesFor(index) {
  const detected = new Set(index.files.map((f) => f.language))
  const active = sections.filter(
    (s) => s.languages[0] === 'Общие' || s.languages.some((l) => detected.has(l)),
  )
  return {
    languages: active.flatMap((s) => s.languages.filter((l) => detected.has(l))),
    text: active.map((s) => s.languages.join(', ') + '\n' + s.body).join('\n\n'),
  }
}
