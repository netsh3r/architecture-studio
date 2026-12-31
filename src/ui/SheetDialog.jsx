import React, { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Tool } from './Canvas.jsx'

export function SheetDialog({ title, heading, className, close, children }) {
  const ref = useRef()
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function dismiss(event) {
    event.preventDefault()
    event.stopPropagation()
    if (close() !== false) ref.current?.close()
  }
  return (
    <dialog ref={ref} className={className} aria-label={title} onCancel={dismiss}>
      <div className="dialogBody">
        <div className="row">
          {heading || <h2>{title}</h2>}
          <i />
          <Tool icon={X} label="Закрыть" onClick={dismiss} />
        </div>
        {children}
      </div>
    </dialog>
  )
}
