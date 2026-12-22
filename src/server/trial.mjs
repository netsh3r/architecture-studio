import { parseTree } from './grammar.mjs'

const grammars = { 'C#': 'c_sharp', JavaScript: 'javascript', TypeScript: 'typescript', TSX: 'tsx' }
const emptyGuid = '00000000-0000-0000-0000-000000000000'
const field = (node, key) => node?.childForFieldName(key)
const lineOf = (node) => node.startPosition.row + 1
const parts = (node) => node.namedChildren.filter((child) => child.type !== 'comment')
const maxSteps = 80

// Не вычисляем вызовы и обращения к окружению. undefined означает «недостаточно данных».
function valueOf(node, values) {
  if (!node) return
  const { text, type } = node
  if (type === 'identifier') return values.get(text)
  if (text === 'Guid.Empty') return emptyGuid
  if (type === 'string' && /^'[^'\\]*'$/.test(text)) return text.slice(1, -1)
  if (
    /^(true|false|null|number|integer_literal|boolean_literal|string|string_literal)$/.test(type)
  ) {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  }
  const children = parts(node)
  if (type === 'parenthesized_expression' || type === 'argument')
    return valueOf(children.at(-1), values)
  if (type === 'member_expression' || type === 'member_access_expression') {
    const obj = valueOf(children[0], values)
    const key = children.at(-1).text
    if (Array.isArray(obj) && ['Count', 'Length', 'length'].includes(key)) return obj.length
    if (obj != null && Object.hasOwn(obj, key)) return obj[key]
  }
  if (text.startsWith('!') && /^(prefix_unary_expression|unary_expression)$/.test(type)) {
    const value = valueOf(children[0], values)
    if (typeof value === 'boolean') return !value
  }
  if (type !== 'binary_expression') return
  const a = valueOf(field(node, 'left'), values)
  const b = valueOf(field(node, 'right'), values)
  const op = field(node, 'operator')?.text || node.children[1]?.text
  if (op === '&&' && a === false) return false
  if (op === '||' && a === true) return true
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    if (op === '&&') return a && b
    if (op === '||') return a || b
  }
  if (a === undefined || b === undefined) return
  if (typeof a !== typeof b && a !== null && b !== null) return
  if (op === '==' || op === '===') return a === b
  if (op === '!=' || op === '!==') return a !== b
  if (typeof a !== 'number' || typeof b !== 'number') return
  if (op === '>') return a > b
  if (op === '<') return a < b
  if (op === '>=') return a >= b
  if (op === '<=') return a <= b
}

function parameterValues(method, args, mock) {
  const params = field(method, 'parameters')
  const single = field(method, 'parameter')
  const parameters = params ? parts(params) : []
  if (single) parameters.push(single)
  const values = new Map()
  for (const [index, param] of parameters.entries()) {
    const name = field(param, 'name') || field(param, 'pattern') || field(param, 'left') || param
    if (name.type !== 'identifier') continue
    let value = args ? args[index] : mock.get(name.text)
    if (value === undefined && param.text.includes('=') && (!args || index >= args.length)) {
      value = valueOf(parts(param).at(-1), values)
    }
    if (value !== undefined) values.set(name.text, value)
  }
  return values
}

export async function simulate(index, { version, entry, input }) {
  if (version !== index.version) throw Error('Код изменился. Выберите точку входа заново.')
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Error('Введите объект JSON с параметрами.')
  }
  if (JSON.stringify(input).length > 8192) throw Error('Сократите запрос до 8192 символов.')
  const functions = new Map(index.functions.map((fn) => [fn.id, fn]))
  const root = functions.get(entry)
  if (!root || root.module) throw Error('Выберите функцию или метод проекта.')
  const trees = new Map()
  const steps = []
  let stop = ''
  try {
    await visit(root, null, [], new Map(Object.entries(input)))
    return { steps, stop }
  } finally {
    for (const tree of trees.values()) tree.delete()
  }

  async function declaration(fn) {
    const grammar = grammars[fn.language]
    if (!grammar || !fn.range) return
    if (!trees.has(fn.file)) {
      const { text } = index.entries.get(fn.file)
      trees.set(fn.file, await parseTree(grammar, text))
    }
    return trees.get(fn.file).rootNode.descendantForIndex(...fn.range)
  }

  async function visit(fn, args, stack, mock) {
    const method = await declaration(fn)
    const assigned = field(method, 'value')
    const definition = field(assigned, 'body') ? assigned : method
    const values = parameterValues(definition, args, mock)
    const body = field(definition, 'body')
    const cycle = stack.includes(fn.id) || stack.length >= 12
    if (!body || cycle) stop = cycle ? 'Повтор или предел глубины.' : 'Синтаксис пока не поддержан.'
    emit(method, 'Вход · ' + (fn.endpoint || fn.name))
    if (stop) return
    await walk(body)

    function emit(node, title, target) {
      if (steps.length >= maxSteps) {
        stop = 'Показаны первые ' + maxSteps + ' шагов.'
        return
      }
      const line = node ? lineOf(node) : fn.line
      const source = index.entries.get(fn.file).text.split('\n')[line - 1]?.trim().slice(0, 360)
      steps.push({
        id: fn.id,
        line,
        source,
        title,
        target,
        values: Object.fromEntries(values),
        stack,
      })
    }

    async function walk(node) {
      if (!node || stop) return
      const { type } = node
      if (
        /^(arrow_function|lambda_expression|function_declaration|local_function_statement)$/.test(
          type,
        )
      )
        return
      if (/^(for|foreach|for_in|while|do|switch|try)_statement$/.test(type) || node.isError) {
        stop = 'Сложный участок требует отладки в приложении.'
        emit(node, 'Граница разбора')
        return true
      }
      if (['if_statement', 'conditional_expression', 'ternary_expression'].includes(type)) {
        const test = field(node, 'condition')
        const result = valueOf(test, values)
        if (typeof result !== 'boolean') {
          stop = 'Не хватает данных для выбора ветки или условие слишком сложное.'
          emit(node, 'Не определено · ' + test?.text)
          return true
        }
        emit(node, (result ? 'Да · ' : 'Нет · ') + test.text)
        const branch = field(node, result ? 'consequence' : 'alternative')
        return walk(branch)
      }
      const operator = type === 'binary_expression' && field(node, 'operator')?.text
      if (operator === '&&' || operator === '||') {
        const left = field(node, 'left')
        const result = valueOf(left, values)
        if (typeof result !== 'boolean') {
          stop = 'Не хватает данных для выбора ветки или условие слишком сложное.'
          emit(node, 'Не определено · ' + left.text)
          return true
        }
        const proceed = operator === '&&' ? result : !result
        emit(node, (result ? 'Да · ' : 'Нет · ') + left.text)
        return proceed && walk(field(node, 'right'))
      }
      for (const child of parts(node)) {
        if ((await walk(child)) || stop) return true
      }
      if (type === 'variable_declarator' || type === 'assignment_expression') {
        const name = field(node, 'name') || field(node, 'left')
        const expression = parts(node).at(-1)
        if (name?.type === 'identifier' && expression.id !== name.id) {
          let value = valueOf(expression, values)
          if (value === undefined && mock.has(name.text)) {
            value = mock.get(name.text)
            values.set(name.text, value)
            emit(node, 'Подставлен мок · ' + name.text)
          } else if (value === undefined) values.delete(name.text)
          else values.set(name.text, value)
        }
      }
      if (type === 'invocation_expression' || type === 'call_expression') await follow(node)
      if (type === 'return_statement' || type === 'throw_statement') {
        if (type === 'throw_statement') stop = 'Путь прерван исключением.'
        emit(node, 'Выход · ' + node.text.slice(0, 130))
        return true
      }
    }

    async function follow(node) {
      const callee = field(node, 'function')
      const name = callee?.text.split('.').at(-1)
      const operations = fn.operations.filter((op) => op.line === lineOf(node))
      const direct = operations.find((op) => op.label === name + '()')
      const external = operations.filter((op) => op.to !== fn.unit)
      const op = direct || (external.length === 1 ? external[0] : null)
      if (!op) return
      const target = functions.get(op.next)
      emit(node, 'Вызов · ' + op.label, target?.id || op.to)
      if (!target || target.module || op.to !== fn.unit) {
        stop = 'Граница процесса. Внешний запрос не выполнялся.'
        return
      }
      const params = field(node, 'arguments')
      const inputs = params ? parts(params).map((arg) => valueOf(arg, values)) : []
      await visit(target, inputs, [...stack, fn.id], mock)
    }
  }
}
