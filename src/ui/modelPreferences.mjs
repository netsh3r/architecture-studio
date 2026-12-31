export const preferenceKey = 'kontur.aiModels'
const automatic = { engine: '', effort: '' }
const roles = ['build', 'explanation', 'chat']

function profile(value) {
  if (typeof value?.engine !== 'string') return
  if (typeof value.effort !== 'string' && value.effort !== undefined) return
  return { engine: value.engine, effort: (value.engine && value.effort) || '' }
}

function read(storage, key) {
  try {
    return JSON.parse(storage.getItem(key))
  } catch {
    return null
  }
}

export function readPreferences(storage, projectId) {
  const saved = read(storage, preferenceKey)
  const overrides = {}
  for (const role of roles) {
    const value = profile(saved?.[role])
    if (value) overrides[role] = value
  }
  const explanation = profile(read(storage, 'kontur.explanationModel.' + projectId))
  const editor = profile({
    engine: storage.getItem('konturEngine') || '',
    effort: storage.getItem('konturEffort') || '',
  })
  return { overrides, explanation, editor }
}

export function activeModels({ overrides, explanation, editor }, previous) {
  return {
    build: overrides.build || profile(previous) || editor || automatic,
    explanation: overrides.explanation || explanation || automatic,
    chat: overrides.chat || automatic,
  }
}

export function changedModels(current, draft) {
  // Не переносим прежние настройки одного проекта на остальные при правке соседней строки.
  return roles.filter((role) => {
    const before = current[role]
    const after = draft[role]
    return before.engine !== after.engine || before.effort !== after.effort
  })
}

export function saveConnection(storage, projectId, build, refresh = false) {
  // В окне открытия может быть указана модель прошлой сборки, ещё не сохранённая для всех проектов.
  const task = build ? { builder: 'architect', settings: build } : { builder: 'local' }
  if (refresh) task.refresh = true
  storage.setItem('kontur.analyze.' + projectId, JSON.stringify(task))
}

export function takeConnection(storage, projectId) {
  const key = 'kontur.analyze.' + projectId
  const legacy = storage.getItem(key)
  const task = read(storage, key)
  storage.removeItem(key)
  if (legacy === 'architect' || legacy === 'local') return { builder: legacy }
  if (task?.builder !== 'local' && task?.builder !== 'architect') return {}
  const connection = { builder: task.builder, settings: profile(task.settings) }
  if (task.refresh === true) connection.refresh = true
  return connection
}
