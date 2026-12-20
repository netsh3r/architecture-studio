import { bundledLanguages, codeToTokens } from 'shiki'

export async function syntaxTokens({ source, file = '', language = 'javascript' }) {
  if (typeof source !== 'string' || source.length > 80000) return []
  const extension = file.split('.').pop().toLowerCase()
  const candidates = [extension, language.toLowerCase()]
  const lang = candidates.find((id) => Object.hasOwn(bundledLanguages, id))
  if (!lang) return []

  // Разбираем весь метод один раз, даже если на экране пока видна только его часть.
  const { tokens } = await codeToTokens(source, {
    lang,
    themes: { light: 'light-plus', dark: 'dark-plus' },
    defaultColor: false,
  })
  return tokens.map((line) => line.map(({ content, htmlStyle }) => ({ content, htmlStyle })))
}
