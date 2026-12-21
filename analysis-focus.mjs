const intents = [
  [/^(анализ|индекс|analys|scan)/u, ['analys', 'analyz', 'scan', 'refresh', 'suggest']],
  [/^(сохран|запис|save|persist)/u, ['save', 'persist', 'flush', 'write', 'rename']],
  [
    /^(предпрос|утверж|примен|провер|preview|approve)/u,
    ['preview', 'accept', 'review', 'apply', 'reconcile'],
  ],
  [/^(генер|формир|generat)/u, ['generat', 'suggest', 'draft']],
  [/^(отправ|переда|submit)/u, ['submit', 'dispatch']],
  [/^(запуск|launch)/u, ['start', 'launch']],
  [/^(ошиб|сбой|конфликт|conflict)/u, ['conflict']],
]
const filler =
  /^(архитектур|схем|контур|покаж|опиш|объяс|проект|важн|пользоват|после|чтобы|точн|происход|обращ|ошиб|the$|and$|for$|with$)/u
const transport =
  /\b(?:request|fetch|axios|(?:app|router)\.\w+)\s*\(|\b(?:req|request)\.(?:url|path)\b/
const address = /['"`](\/[\w/-]+)['"`]/g
const effectLine =
  /\b(?:spawn|execFile|(?:read|write)(?:File)?(?:Sync)?|rename(?:Sync)?|commit|reconcile)\s*\(|\.once\(\s*['"](?:close|error)/
const branchLine = /\b(?:catch|throw|reject|return)\b|\b(?:409|500|503)\b/

function words(text) {
  return (
    text
      .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
      .toLowerCase()
      .match(/[\p{L}\d]+/gu) || []
  )
}

function buildMatch(focus) {
  const requested = words(focus).filter((word) => word.length >= 3)
  const exact = new Set(requested.filter((word) => !filler.test(word)))
  const stems = intents.flatMap(([cue, aliases]) =>
    requested.some((word) => cue.test(word)) ? aliases : [],
  )
  return (text) => {
    const tokens = [...new Set(words(text))]
    const direct = tokens.filter((word) => exact.has(word)).length
    const related = stems.filter((stem) => tokens.some((word) => word.startsWith(stem))).length
    return Math.min(9, direct * 3 + related * 2)
  }
}

function fileAnchors(entry, symbols, match) {
  const named = symbols.filter((symbol) => !symbol.module && match(symbol.name))
  const starts = new Map(named.map((symbol) => [symbol.line, match(symbol.name)]))
  const boundary = new Set(
    symbols.flatMap((symbol) =>
      symbol.operations.filter((op) => op.to !== symbol.unit).map((op) => op.line),
    ),
  )
  const anchors = []
  for (const [index, raw] of entry.text.split('\n').entries()) {
    const line = index + 1
    const addresses = transport.test(raw) ? [...raw.matchAll(address)] : []
    const pathScore = addresses.reduce((maximum, [, path]) => Math.max(maximum, match(path)), 0)
    const weight = match(raw)
    const effect = effectLine.test(raw)
    const start = starts.get(line) || 0
    const outcome =
      (effect || branchLine.test(raw)) &&
      named.some((symbol) => symbol.line <= line && line <= symbol.end)
    const call = boundary.has(line)
    if (!weight && !start && !outcome) continue
    const score =
      weight + start * 2 + pathScore * 5 + Number(effect) * 5 + Number(call || outcome) * 2
    anchors.push({ line, score, route: pathScore > 0 })
  }
  return anchors
}

function chooseWindows(anchors) {
  anchors.sort((a, b) => b.score - a.score || a.line - b.line)
  const selected = new Set()
  let score = 0
  for (const anchor of anchors) {
    if (selected.has(anchor.line) && !anchor.route) continue
    const reach = anchor.route ? 12 : 5
    const previousSize = selected.size
    for (let offset = -2; offset <= reach; offset++) selected.add(anchor.line + offset)
    if (selected.size > previousSize) score += anchor.score
    if (selected.size >= 70) break
  }
  return { selected, score }
}

export function focusedCode(entries, files, focus) {
  if (!focus) return []
  const match = buildMatch(focus)
  const candidates = []
  for (const [file, members] of files) {
    const entry = entries.get(file)
    const anchors = fileAnchors(entry, members, match)
    if (!anchors.length) continue
    const { selected, score } = chooseWindows(anchors)
    const routeScore = anchors.find((anchor) => anchor.route)?.score || 0
    candidates.push({
      file,
      unit: members[0].unit,
      selected,
      score: score + routeScore * 3 + match(file) * 2,
    })
  }
  candidates.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
  return candidates.slice(0, 14)
}
