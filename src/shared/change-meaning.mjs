import { parse } from 'acorn'
import { simple } from 'acorn-walk'

// Разбираем только тот фрагмент, который показан в панели. Текст проекта
// не выполняется. Незаконченные выражения в разнице встречаются часто.
function syntax(text) {
  try {
    return parse(text, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowReturnOutsideFunction: true,
    })
  } catch {
    return null
  }
}

const js = new Set(['JavaScript', 'TypeScript', 'JSX', 'TSX', 'Vue'])
const styles = new Set(['CSS', 'SCSS', 'Less'])
const compact = (text) => text.trim().replace(/[\r\n]+\s*/g, ' ')

// В разницу часто попадает только условие, без тела оператора.
function statement(text) {
  const head = /^\s*(?:if|while)\s*\([\s\S]*\)\s*(\{)?\s*$/.exec(text)
  return syntax(text) || (head && syntax(text + (head[1] ? '}' : '{}')))
}

function sameExpression(before, after, language) {
  if (
    !before ||
    !after ||
    !js.has(language) ||
    before.replace(/\s/g, '') !== after.replace(/\s/g, '')
  )
    return false
  // Пробел внутри строки и перенос после return могут менять результат.
  const a = statement(before),
    b = statement(after)
  const ignorePosition = (key, value) =>
    key === 'start' || key === 'end' ? undefined : typeof value === 'bigint' ? String(value) : value
  return (
    !!a &&
    !!b &&
    a.body.length > 0 &&
    JSON.stringify(a, ignorePosition) === JSON.stringify(b, ignorePosition)
  )
}

const comparisons = {
  '!==': 'отличается от',
  '===': 'совпадает с',
  '!=': 'не равно',
  '==': 'равно',
  '>': 'больше',
  '<': 'меньше',
  '>=': 'не меньше',
  '<=': 'не больше',
}
function predicate(node, arg, code) {
  const name = (n) => (n.type === 'Identifier' && n.name === arg ? 'элемент' : code(n))
  if (node.type === 'LogicalExpression' && ['&&', '||'].includes(node.operator)) {
    const join = node.operator === '&&' ? ' и ' : ' или '
    return [node.left, node.right]
      .map((n) =>
        n.type === 'LogicalExpression' && n.operator !== node.operator
          ? '(' + predicate(n, arg, code) + ')'
          : predicate(n, arg, code),
      )
      .join(join)
  }
  if (node.type === 'BinaryExpression' && comparisons[node.operator])
    return name(node.left) + ' ' + comparisons[node.operator] + ' ' + name(node.right)
  if (node.type === 'UnaryExpression' && node.operator === '!')
    return 'условие ' + code(node.argument) + ' не выполняется'
  if (node.type === 'CallExpression') {
    const input = node.arguments[0]
    if (['has', 'includes'].includes(node.callee.property?.name) && input)
      return code(node.callee.object) + ' содержит ' + name(input)
    const property =
      input?.type === 'ObjectExpression' && input.properties.length === 1 && input.properties[0]
    const lookup = property?.value
    if (
      node.arguments.length === 1 &&
      lookup?.callee?.property?.name === 'get' &&
      lookup.arguments.length === 1
    )
      return (
        'пройдена проверка ' +
        code(node.callee) +
        ' (значение ' +
        code(property.key) +
        ' берётся из ' +
        code(lookup.callee.object) +
        ' по ключу ' +
        code(lookup.arguments[0]) +
        ')'
      )
    return 'проходит проверка ' + code(node)
  }
  return 'выполняется условие ' + code(node)
}

function collection(text) {
  if (!/\.(filter|some|every|find|map)\s*\(/.test(text)) return
  const ast = syntax(text)
  if (!ast) return
  const code = (n) => compact(text.slice(n.start, n.end))
  let best
  simple(ast, {
    CallExpression(node) {
      const op = node.callee.property?.name
      if (!['filter', 'find', 'some', 'every', 'map'].includes(op) || node.callee.computed) return
      const fn = node.arguments[0]
      if (!fn) return
      const source = code(node.callee.object)
      if (source.length > 85) return
      const expression =
        fn.body?.type === 'BlockStatement'
          ? fn.body.body.length === 1 &&
            fn.body.body[0].type === 'ReturnStatement' &&
            fn.body.body[0].argument
          : fn.body
      if (!expression && fn.type !== 'Identifier' && fn.type !== 'MemberExpression') return
      const arg = fn.params?.[0]?.name
      const left = op === 'filter' && expression?.operator === '&&' && expression.left
      const excluded = left?.operator === '!==' && left.left.name === arg && arg
      const condition = expression
        ? predicate(excluded ? expression.right : expression, arg, code)
        : 'пройдена проверка ' + code(fn)
      if (condition.length > 240) return
      const result = text.slice(0, node.start).match(/(?:const|let|var)\s+([\w$]+)\s*=\s*$/)?.[1]
      const output = result ? 'В ' + result + ' попадают' : 'Фильтр оставляет'
      const description = {
        filter:
          (excluded
            ? (result ? 'При отборе в ' + result : 'При отборе') +
              ' из ' +
              source +
              ' исключается ' +
              code(left.right) +
              '. Из остальных подходят только те элементы, для которых '
            : output + ' только те элементы из ' + source + ', для которых ') +
          condition +
          '.',
        find: 'В ' + source + ' ищется первый элемент, для которого ' + condition + '.',
        some:
          'Проверяет, есть ли в ' +
          source +
          ' хотя бы один элемент, для которого ' +
          condition +
          '.',
        every: 'Проверяет, для каждого ли элемента ' + source + ' ' + condition + '.',
        map:
          'Для каждого элемента ' +
          source +
          ' вычисляет ' +
          code(expression || fn) +
          ' и собирает результаты в новый массив.',
      }[op]
      if (!best || op === 'filter') best = description
    },
  })
  return best
}

function styleRule(text) {
  const property = text.match(/(?:^|[;{])\s*([\w-]+)\s*:\s*([^;{}]+)(?:;|$)/m)
  if (!property) return
  const [, key, value] = property
  const target = text.slice(0, property.index).trim().split('}').at(-1).trim()
  const scope = target ? ' для ' + compact(target) : ''
  const effects = {
    'hyphens:none':
      'При переносе длинного слова браузер не будет вставлять дефис. Так проще отличить символы исходного текста от переноса.',
    'white-space:nowrap': 'Текст остаётся на одной строке, даже если он шире блока.',
    'white-space:normal': 'Длинный текст можно переносить по словам на следующую строку.',
    'overflow-wrap:anywhere': 'Длинное имя можно разбить на строки, чтобы оно поместилось в блок.',
    'pointer-events:none': 'Щелчки проходят к элементам под этим слоем.',
    'display:none': 'Элемент скрывается и перестаёт занимать место на странице.',
    'visibility:hidden': 'Элемент скрывается, но место в раскладке сохраняется.',
    'text-overflow:ellipsis': 'В конце обрезанного текста появляется многоточие.',
  }
  return {
    text: 'Правило' + scope + ' задаёт ' + key + ' = ' + value.trim() + '.',
    effect: effects[key + ':' + value.trim()],
  }
}

function describe(text, language) {
  if (!text || text.includes('•••')) return
  if (styles.has(language)) return styleRule(text)
  const operation = js.has(language) && collection(text)
  if (operation) return { text: operation }
  const row = compact(text)
  if (row.length > 210) return
  if (js.has(language) && /^(if|while)\s*\(/.test(row)) {
    const branch = statement(text)?.body[0]
    if (branch?.test) {
      const code = (n) => compact(text.slice(n.start, n.end))
      const test = predicate(branch.test, null, code)
      const loop = branch.type === 'WhileStatement'
      const action = loop ? branch.body : branch.consequent
      const body =
        action.type === 'BlockStatement'
          ? 'выполняется вложенный блок'
          : 'выполняется ' + code(action)
      return { text: (loop ? 'Пока ' : 'Если ') + test + ', ' + body.replace(/;$/, '') + '.' }
    }
  }
  const rule = row.match(/^(?:if|elif|while)\s*(?:\((.+?)\)\s*\{|(.+?):)\s*(.*)$/)
  if (rule)
    return {
      text:
        'При условии ' +
        (rule[1] || rule[2]) +
        (rule[3] ? ' выполняется ' + rule[3] : ' выполняется вложенный блок') +
        '.',
    }
  const value = row.match(/^return\s+(.+?);?$/)
  if (value) return { text: 'Возвращает ' + value[1] + '.' }
  const assign = row.match(
    /^(?:(?:const|let|var|final)\s+)?([\w.$]+)\s*=\s*(?:await\s+)?([\w.$]+)\((.*)\);?$/,
  )
  if (assign)
    return {
      text:
        'В ' + assign[1] + ' сохраняется результат вызова ' + assign[2] + '(' + assign[3] + ').',
    }
}

// Отличаем назначение операции от эффекта именно этой правки.
export function changeMeaning({ before, after, language, range, added, removed }) {
  const from = before.join('\n'),
    to = after.join('\n')
  if (range || from.includes('•••') || to.includes('•••')) return {}
  const old = describe(from, language),
    next = describe(to, language)
  const complete =
    added === after.length &&
    removed === before.length &&
    ![...before, ...after].some((s) => s.length >= 400)
  if (complete && sameExpression(from, to, language)) {
    const spacing =
      before.length === after.length && before.every((s, i) => s.trim() === after[i].trim())
    return {
      formatting: true,
      text:
        (spacing
          ? 'Изменились отступы по краям строк.'
          : before.length === 1 && after.length === 1
            ? 'Поменялись только пробелы внутри строки.'
            : 'Изменились пробелы или переносы строк.') + ' Логика выражения осталась прежней.',
      effect: next?.text,
    }
  }
  if (!added && old)
    return { text: 'Удалён фрагмент кода. Раньше ' + old.text[0].toLowerCase() + old.text.slice(1) }
  if (old && next && old.text !== next.text) {
    const subtraction = from.trim().match(/^return\s+(\w+)\s*-\s*(\w+)\s*;?$/)
    if (subtraction && to.trim().replace(/;$/, '') === 'return ' + subtraction[1])
      return {
        text: 'Из ' + subtraction[1] + ' больше не вычитается ' + subtraction[2] + '.',
        effect:
          'При положительном значении ' + subtraction[2] + ' результат вырастет на эту величину.',
      }
    const lower = (s) => s[0].toLowerCase() + s.slice(1)
    return {
      text: 'Раньше ' + lower(old.text) + ' Теперь ' + lower(next.text),
      effect: next.effect,
    }
  }
  if (next) return next
  return {}
}

export function lineMeaning(text, language, continuation = []) {
  if (js.has(language) && /\.(filter|some|every|find|map)\s*\(/.test(text)) {
    for (const line of continuation.slice(0, 11)) {
      if (syntax(text) || text.length + line.length > 4800) break
      text += '\n' + line
    }
  }
  const detail = describe(text, language)
  return detail?.effect || detail?.text
}
