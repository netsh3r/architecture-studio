import { validate } from './model.mjs'
export const pretty = (obj) => JSON.stringify(obj, null, 2) + '\n'
export function scaffold(model) {
  const { nodes, edges } = validate(model)
  const files = {}
  files['package.json'] = pretty({
    name: 'architecture-demo',
    private: true,
    type: 'module',
    scripts: { start: 'node server.mjs', test: 'node --test' },
  })
  files['architecture.json'] = pretty(model)
  files['README.md'] =
    '# ' +
    model.title +
    '\n\nNode.js 22+. Запустите npm test и npm start. Откройте http://127.0.0.1:3100/ или добавьте ?from=' +
    (nodes[0]?.id || 'id') +
    '.\n\nКаждый модуль получает сообщение один раз за обход. Реальные интеграции, БД и бизнес-логику добавьте в handle. Технологии и протоколы служат спецификацией.\n'
  for (const { x, y, ...node } of nodes) {
    const links = edges
      .filter((e) => e.source === node.id)
      .map(({ target, label }) => ({ target, label }))
    files['components/' + node.id + '.mjs'] = [
      'export const component = ' + pretty(node),
      'export const connections = ' + pretty(links),
      'export async function handle(message) {',
      '  return { message, connections }',
      '}\n',
    ].join('\n')
  }
  files['flow.mjs'] = [
    ...nodes.map((n, i) => 'import * as unit' + i + ' from "./components/' + n.id + '.mjs"'),
    '',
    'export const units = new Map([',
    ...nodes.map((node, index) => `  ["${node.id}", unit${index}],`),
    '])\n',
    'export async function run(start, initial = {}) {',
    '  const queue = [[start, initial]]',
    '  const seen = new Set()',
    '  const steps = []',
    '',
    '  while (queue.length) {',
    '    const [id, input] = queue.shift()',
    '    if (seen.has(id)) continue',
    '    const { message, connections } = await units.get(id).handle(input)',
    '    seen.add(id)',
    '    steps.push({ id, message, connections })',
    '',
    '    for (const link of connections) {',
    '      queue.push([link.target, message])',
    '    }',
    '  }',
    '  return steps',
    '}\n',
  ].join('\n')
  files['server.mjs'] = [
    'import { createServer } from "node:http"',
    'import { run, units } from "./flow.mjs"',
    '',
    'const port = Number(process.env.PORT || 3100)',
    '',
    'createServer(async (request, response) => {',
    '  const url = new URL(request.url, "http://localhost")',
    '  const id = url.searchParams.get("from") ?? units.keys().next().value',
    '  const found = units.has(id)',
    '  const result = found ? await run(id) : { error: "Нет такого компонента" }',
    '',
    '  response.writeHead(found ? 200 : 404, {',
    '    "Content-Type": "application/json; charset=utf-8",',
    '  })',
    '  response.end(JSON.stringify(result, null, 2))',
    '}).listen(port, "127.0.0.1", () => {',
    '  console.log("http://127.0.0.1:" + port)',
    '})\n',
  ].join('\n')
  files['flow.test.mjs'] = `import assert from "node:assert/strict"
import { run, units } from "./flow.mjs"

for (const id of units.keys()) {
  const steps = await run(id)
  const visited = steps.map((step) => step.id)

  assert.equal(visited[0], id)
  assert.equal(new Set(visited).size, steps.length)
}
`
  return files
}
