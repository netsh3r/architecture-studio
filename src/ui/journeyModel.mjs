export const blankStep = () => ({
  title: '',
  detail: '',
  components: [],
  refs: [],
  uncertain: true,
})

export function emptyJourney({ signature, version }) {
  return {
    signature,
    version,
    origin: 'manual',
    id: crypto.randomUUID(),
    title: '',
    actor: 'Пользователь',
    description: '',
    steps: [blankStep()],
    paths: [{ name: 'Основной путь', order: [1], outcome: '' }],
  }
}

// Варианты используют общие шаги. Удаляем только те, которых больше нет ни в одном варианте.
export function compactJourney(item) {
  const used = new Set(item.paths.flatMap((p) => p.order))
  const numbers = new Map()
  const steps = item.steps.filter((step, i) => {
    if (!used.has(i + 1)) return false
    numbers.set(i + 1, numbers.size + 1)
    return true
  })
  return {
    ...item,
    steps,
    paths: item.paths.map((p) => ({ ...p, order: p.order.map((n) => numbers.get(n)) })),
  }
}

export function divergence(a, b) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

export function stepComponents(item) {
  return new Set(item.steps.flatMap((s) => s.components))
}
export function matchesJourney(item, term, components) {
  const parts = [...stepComponents(item)].map((id) => components.get(id)?.name)
  const words = [
    item.title,
    item.description,
    item.actor,
    ...parts,
    ...item.steps.flatMap((step) => [
      step.title,
      step.detail,
      step.question,
      step.when,
      ...step.refs.map((r) => r.file),
    ]),
    ...item.paths.flatMap((p) => [p.name, p.outcome]),
  ]
    .join(' ')
    .toLowerCase()
  return term
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => words.includes(word))
}

// Объединяем соседние строки одного файла в одну ссылку, сохраняя исходные привязки.
export function sourceSpans(refs) {
  const spans = []
  for (const ref of refs.toSorted((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
    const prev = spans.at(-1)
    if (prev?.file === ref.file && ref.line <= prev.end + 1) prev.end = ref.line
    else spans.push({ ...ref, end: ref.line })
  }
  return spans
}

// Резервируем место под масштаб. При нехватке места холст прокручивается без уменьшения текста.
export function boardLayout(count, width, height) {
  const normal = Math.max(1, Math.min(4, count, Math.floor((width - 12) / 337)))
  const compact = width >= 720 && Math.ceil(count / normal) * 302 + 75 > height
  const gap = compact ? (height < 710 ? 8 : 12) : width < 650 ? 14 : 20
  const cols = compact ? Math.max(1, Math.min(count, 5, Math.floor((width - gap) / 248))) : normal
  const rows = Math.max(1, Math.ceil(count / cols))
  const w = Math.min(420, Math.max(236, Math.floor((width - gap) / cols - gap)))
  const h = compact
    ? Math.max(138, Math.min(202, Math.floor((height - 54 - gap) / rows - gap)))
    : 282
  return { cols, gap, w, h, compact, x0: Math.round((width - cols * w - (cols - 1) * gap) / 2) }
}
