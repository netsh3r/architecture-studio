import React, { memo, useEffect, useState } from 'react'
import { request } from '../store.jsx'

export function useSyntax({ file, language, source } = {}) {
  const [result, setResult] = useState()
  useEffect(() => {
    const controller = new AbortController()
    request('/syntax', { file, language, source }, controller.signal)
      .then((tokens) => setResult({ source, tokens }))
      .catch(() => {})
    return () => controller.abort()
  }, [file, language, source])
  return result?.source === source ? result?.tokens : undefined
}

export const CodeText = memo(function CodeText({ text, tokens }) {
  if (!tokens?.length) return text
  let remaining = text.length
  return tokens.map(({ content, htmlStyle }, index) => {
    if (remaining <= 0) return null
    const part = content.slice(0, remaining)
    remaining -= part.length
    return (
      <span key={index} style={htmlStyle}>
        {part}
      </span>
    )
  })
})
