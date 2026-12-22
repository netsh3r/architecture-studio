import { Language, Parser } from 'kontur-parser'
import { studioPath } from './paths.mjs'

const grammarCache = new Map()
const grammarFiles = {
  bash: './node_modules/tree-sitter-bash/tree-sitter-bash.wasm',
  c_sharp: './node_modules/tree-sitter-c-sharp/tree-sitter-c_sharp.wasm',
}
await Parser.init()

function loadGrammar(name) {
  if (!grammarCache.has(name)) {
    const file =
      grammarFiles[name] ?? './node_modules/tree-sitter-wasms/out/tree-sitter-' + name + '.wasm'
    grammarCache.set(name, Language.load(studioPath(file)))
  }
  return grammarCache.get(name)
}

// Дерево освобождает вызывающий код после чтения всех нужных узлов.
export async function parseTree(grammar, source) {
  const parser = new Parser()
  try {
    parser.setLanguage(await loadGrammar(grammar))
    return parser.parse(source)
  } finally {
    parser.delete()
  }
}
