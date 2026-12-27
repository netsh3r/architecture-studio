import { parseTree } from '../grammar.mjs'

// Исходник приходит как обычный текст, его содержимое не выполняется.
process.stdin.setEncoding('utf8')
let source = ''
for await (const chunk of process.stdin) source += chunk

const tree = await parseTree(process.argv[2], source)
try {
  if (tree.rootNode.hasError) {
    const first = tree.rootNode.descendantsOfType('ERROR')[0]
    const row = first?.startPosition.row
    const location = row === undefined ? '' : ' в строке ' + (row + 1)
    process.stdout.write('Ошибка синтаксиса' + location)
  }
} finally {
  tree.delete()
}
