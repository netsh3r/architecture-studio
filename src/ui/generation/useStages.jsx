import { useEffect, useRef, useState } from 'react'
import { useAI } from '../ModelPicker.jsx'
import { request } from '../store.jsx'

function appendRow(rows, row) {
  return row ? [...rows, row] : rows
}

export function useStages(version) {
  const { build } = useAI()
  const job = useRef()
  const [data, update] = useState()
  const [chosen, select] = useState()
  const [work, show] = useState()
  const [cursor, pin] = useState()
  const [whole, display] = useState(false)
  const [error, fail] = useState('')
  const next = data?.stages.find(
    (stage) => !data.accepted.some((entry) => entry.id === stage.id),
  )
  const selected = data?.stages.find((stage) => stage.id === chosen)
  const step = selected || next || data?.stages.at(-1)

  async function perform(action, inputs) {
    job.current?.abort()
    const controller = new AbortController()
    job.current = controller
    fail('')
    if (action !== 'review' && action !== 'verify') pin(null)
    show({ action, files: [], rows: [] })
    const body = {
      action,
      ...build,
      step: step?.id,
      version: data?.version,
      revision: data?.revision,
      ...inputs,
    }
    function progress(event) {
      if (controller.signal.aborted) return
      show((last) => ({
        action,
        phase: event.phase,
        rows: event.phase === 'writing' ? [] : appendRow(last.rows, event.row),
        plan: event.plan || last.plan,
        path: event.path || last.path,
        files: event.file ? [...last.files, event.file] : last.files,
      }))
    }
    try {
      const result = await request('/code-stage', body, controller.signal, progress)
      if (controller.signal.aborted) return
      if (action === 'review') {
        const accepted = data.accepted.map((entry) => (entry.id === step.id ? result : entry))
        update({ ...data, accepted })
      } else update(result)
      if (action === 'apply') select(step.id)
    } catch (reason) {
      if (!controller.signal.aborted) fail(reason.message)
    } finally {
      if (job.current === controller) show(null)
    }
  }

  useEffect(() => {
    if (version) perform('status')
    return () => job.current?.abort()
  }, [version])

  function choose(id) {
    display(false)
    pin(null)
    select(id)
  }
  return {
    data,
    next,
    step,
    select: choose,
    perform,
    work,
    error,
    cursor,
    pin,
    whole,
    display,
    stop: () => job.current?.abort(),
  }
}
