import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { analysisDocument, isProjectDocument } from '../analysis.mjs'
import { publishFiles } from './files.mjs'
import { architectureOf, buildStages } from './plan.mjs'
import { contextFor, prepareStage } from './prepare.mjs'
import { verifyStage } from './verify.mjs'

const running = new Set()

function journal(project) {
  const file = join(dirname(project.file), 'code-steps.json')
  const state = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { accepted: [], revision: '' }

  function save() {
    state.revision = randomUUID()
    const tmp = file + '.' + state.revision
    writeFileSync(tmp, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  }
  return { state, save }
}

function overview(project, stages, state, version) {
  const documents = [...project.index.entries.keys()].filter(
    (path) => isProjectDocument(path) && !path.startsWith('kontur-generated/'),
  )
  const accepted = state.accepted.map((entry) => ({
    ...entry,
    files: entry.files.map(({ text, notes, ...meta }) => meta),
  }))
  return { stages, documents, accepted, version, revision: state.revision, draft: state.draft }
}

function checkDocument(index, document) {
  if (!document) return
  const actual = analysisDocument(index, document.file)
  if (JSON.stringify(document) !== JSON.stringify(actual)) {
    throw Error('Требования изменились. Подготовьте этап заново.')
  }
}

export async function codeAction(project, body, job, run) {
  const { state, save } = journal(project)
  const { model, version } = job.current()
  const architecture = architectureOf(model)
  const stages = buildStages(architecture)
  const result = () => overview(project, stages, state, version)
  if (body.action === 'status') return result()
  if (body.action === 'review') {
    const accepted = state.accepted.find((entry) => entry.id === body.step)
    if (!accepted) throw Error('Этап не найден в истории проекта.')
    return accepted
  }
  if (running.has(project.file)) throw Error('Для этого проекта уже идёт подготовка.')
  if (body.revision !== state.revision) throw Error('Обновите план. Ход работ изменился.')
  if (body.action === 'discard') {
    delete state.draft
    save()
    return result()
  }

  const step = stages.find((item) => !state.accepted.some((entry) => entry.id === item.id))
  if (!step || body.step !== step.id || body.version !== version) {
    throw Error('Изменилась схема или очередь работ. Обновите план.')
  }
  running.add(project.file)
  try {
    if (body.action === 'prepare' && !state.draft) {
      const brief = body.brief?.trim() || ''
      if (brief.length > 4000 || (!brief && !body.file))
        throw Error('Укажите требования к этапу.')
      const document = body.file ? analysisDocument(project.index, body.file) : null
      if (document && !document.lines.length) {
        throw Error('В выбранном документе нет доступного текста.')
      }
      const task = { architecture, step, brief, document }
      const draft = await prepareStage(task, state.accepted, job, run)
      state.draft = { ...draft, brief, document, version }
    } else if (body.action === 'verify' && state.draft?.id === step.id) {
      const draft = state.draft
      if (!draft.report?.retryable || draft.version !== version) {
        throw Error('Для этого черновика нужна новая подготовка.')
      }
      // Повторно проверяем только сохранённый код и исходное задание.
      const task = { architecture, step, brief: draft.brief, document: draft.document }
      const context = contextFor(task, state.accepted)
      draft.report = await verifyStage(context, draft.files, job, run)
    } else if (body.action !== 'apply' || state.draft?.id !== step.id) {
      throw Error('Сначала проверьте подготовленный этап.')
    }
    if (state.draft.document) await job.refresh()
    job.signal.throwIfAborted()
    checkDocument(project.index, state.draft.document)
    if (
      job.current().version !== state.draft.version ||
      journal(project).state.revision !== body.revision
    ) {
      throw Error('Проект изменился. Подготовьте этап заново.')
    }
    if (body.action === 'apply') {
      if (state.draft.report?.passed !== true) {
        throw Error('Этап не прошёл автоматическую проверку. Подготовьте его заново.')
      }
      publishFiles(project.root, state.draft, () => {
        state.accepted.push(state.draft)
        delete state.draft
        save()
      })
    } else save()
    return result()
  } finally {
    running.delete(project.file)
  }
}
