import React, { useLayoutEffect, useRef } from 'react'
import { FileCode } from 'lucide-react'

export function FileSummary({ file, meta }) {
  const split = file.lastIndexOf('/')
  return (
    <summary className="fileSummary" title={file}>
      <FileCode aria-hidden="true" />
      <strong>{file.slice(split + 1)}</strong>
      <small>{meta}</small>
      {split > 0 && <span>{file.slice(0, split)}</span>}
    </summary>
  )
}

export function AutoTextarea(props) {
  const ref = useRef()
  useLayoutEffect(() => {
    if (CSS.supports('field-sizing: content')) return
    const field = ref.current
    let width = field.clientWidth
    function fit() {
      field.style.height = '0px'
      const border = field.offsetHeight - field.clientHeight
      field.style.height = field.scrollHeight + border + 'px'
    }
    // Собственное изменение высоты не должно запускать повторное измерение.
    const observer = new ResizeObserver(() => {
      if (width === field.clientWidth) return
      width = field.clientWidth
      fit()
    })
    field.addEventListener('input', fit)
    observer.observe(field)
    fit()
    return () => {
      observer.disconnect()
      field.removeEventListener('input', fit)
    }
  }, [props.value, props.defaultValue])
  return <textarea {...props} ref={ref} />
}
