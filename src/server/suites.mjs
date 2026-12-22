import { basename, dirname, join } from 'node:path'

const conventions = [
  ['Go', /_test\.go$/m, 'go test'],
  ['Rust', /#\[(?:\w+::)?test\]/, 'Cargo test'],
  ['C#', /\[(?:Xunit\.)?\w*(?:Fact|Theory)\b/, 'xUnit'],
  ['C#', /\[(?:Test|TestCase|TestFixture|TestCaseSource)\b/, 'NUnit'],
  ['C#', /\[(?:TestClass|TestMethod|DataTestMethod)\b/, 'MSTest'],
  ['Java|Kotlin', /org\.testng\./, 'TestNG'],
  ['Java|Kotlin', /@(?:ParameterizedTest|RepeatedTest|Test)\b/, 'JUnit'],
  ['PHP', /PHPUnit\\Framework|Test\.php$/m, 'PHPUnit'],
  ['C++|C', /\bTEST(?:_F|_P)?\s*\(/, 'GoogleTest'],
  ['C++', /\b(?:SCENARIO|TEST_CASE)\s*\(/, 'Catch2'],
  ['Swift', /@Test\b/, 'Swift Testing'],
  ['Swift', /\bXCTestCase\b/, 'XCTest'],
]

function nearest(entries, file, names) {
  let directory = dirname(file)
  while (true) {
    for (const name of names) {
      const path = join(directory, name)
      const entry = entries.get(path)
      if (entry) return { directory, text: entry.text, name }
    }
    if (directory === '.') break
    directory = dirname(directory)
  }
  return { directory: '.', text: '' }
}

function javascriptSuite(entries, file, text) {
  const { directory, text: dependencies } = nearest(entries, file, ['package.json'])
  if (/(?:from\s*|import\s*\(?|require\s*\()\s*['"]node:test['"]/.test(text)) {
    const direct = /\.[cm]?[jt]s$/.test(file)
    return { directory, framework: 'node:test', engine: direct ? 'node' : 'debug' }
  }
  const named = /(?:^|\/|\.)(?:tests?|spec|__tests__|e2e|cy)(?:[./]|$)/i.test(file)
  const cases = /^\s*(?:it|test|describe)(?:\.\w+)?\s*\(/m.test(text)
  if (!named && !cases) return
  const packages = [
    ['@playwright/test', 'Playwright'],
    ['@jest/globals', 'Jest'],
    ['vitest', 'Vitest'],
    ['cypress', 'Cypress'],
    ['mocha', 'Mocha'],
    ['jest', 'Jest'],
  ]
  const explicit = packages.find(
    ([name]) => text.includes("'" + name + "'") || text.includes('"' + name + '"'),
  )
  const configs = ['vitest.config.ts', 'vitest.config.js', 'jest.config.js', 'jest.config.ts']
  const config = nearest(entries, file, configs)
  const tool = config.name?.split('.')[0]
  const configured = packages.find(([name]) => name === tool)
  const installed = packages.filter(([name]) => dependencies.includes('"' + name + '"'))
  const tools = new Set(installed.map(([, tool]) => tool))
  const unique = tools.size === 1 ? installed[0] : undefined
  const framework = (explicit ?? configured ?? unique)?.[1]
  let engine = 'debug'
  if (framework === 'Jest' && /\.[cm]?js$/.test(file)) engine = 'jest'
  if (framework === 'Mocha' && /\.[cm]?js$/.test(file)) engine = 'mocha'
  if (framework === 'Vitest' && process.platform === 'darwin') engine = 'vitest'
  return { directory, framework: framework || 'VS Code', engine }
}

function pythonSuite(entries, file, text) {
  const unittest = /^\s*(?:from unittest|import unittest)\b|\bTestCase\b/m.test(text)
  const cases = /^\s*(?:async\s+)?def test\w*\s*\(/m.test(text)
  if (!cases && !/^(?:test_.*|.*_test|tests)\.py$/.test(basename(file))) return
  const names = ['pytest.ini', 'pyproject.toml', 'setup.cfg', 'tox.ini', 'requirements.txt']
  const { directory } = nearest(entries, file, names)
  const pytest = /^\s*(?:from pytest|import pytest)\b/m.test(text)
  const framework = unittest && !pytest ? 'unittest' : 'pytest'
  return { directory, framework, engine: 'python' }
}

function compiledSuite(entries, file, text, framework) {
  if (file.endsWith('.dart')) {
    if (!file.endsWith('_test.dart')) return
    const project = nearest(entries, file, ['pubspec.yaml'])
    if (!/^\s*flutter\s*:/m.test(project.text)) return
    return { directory: project.directory, framework: 'Flutter', engine: 'flutter' }
  }
  if (framework === 'Cargo test') {
    const project = nearest(entries, file, ['Cargo.toml'])
    if (!project.name) return
    const tests = /#\[(?:\w+::)?test(?:\([^\]]*\))?\]\s*(?:#\[[^\]]+\]\s*)*(?:async\s+)?fn\s+(\w+)/g
    const names = Array.from(text.matchAll(tests), (match) => match[1])
    if (names.length) return { directory: project.directory, framework, engine: 'cargo', names }
  }
  if (!file.endsWith('.cs')) return
  const projects = Array.from(entries.keys()).filter((path) => path.endsWith('.csproj'))
  const project = nearest(
    entries,
    file,
    projects.map((path) => basename(path)),
  )
  const classes = text.split(/\bclass\s+(\w+)/)
  const types = []
  for (let i = 1; i < classes.length; i += 2) {
    if (!/\[(?:Xunit\.)?(?:\w*(?:Fact|Theory)|Test\w*|DataTestMethod)\b/.test(classes[i + 1])) continue
    types.push(classes[i])
  }
  const namespace = text.match(/\bnamespace\s+([\w.]+)/)?.[1]
  if (!project.name || !types.length) return
  const filter = types.map((type) => [namespace, type].filter(Boolean).join('.') + '.')
  return { directory: project.directory, framework, engine: 'dotnet', project: project.name, filter }
}

function testLevel(file, suite) {
  if (/integration_test\/|e2e|end[._-]?to[._-]?end/i.test(file)) return 'E2E'
  if (['Cypress', 'Playwright'].includes(suite.framework)) return 'E2E'
  if (/integration|[._-]int[._-]test/i.test(file)) return 'Интеграционный'
  if (suite.engine === 'cargo' && /(^|\/)tests\//.test(file)) return 'Интеграционный'
}

function detectSuite(entries, { file, language }) {
  const { text } = entries.get(file)
  if (language === 'Dart') return compiledSuite(entries, file, text)
  if (['JavaScript', 'TypeScript', 'TSX'].includes(language)) {
    return javascriptSuite(entries, file, text)
  }
  if (language === 'Python') return pythonSuite(entries, file, text)
  if (language === 'Ruby') {
    const { directory } = nearest(entries, file, ['Gemfile'])
    if (/_spec\.rb$/.test(file) || /\bRSpec\.describe\b/.test(text)) {
      return { directory, framework: 'RSpec', engine: 'ruby' }
    }
    if (/_test\.rb$/.test(file) || /\bMinitest::Test\b/.test(text)) {
      return { directory, framework: 'Minitest', engine: 'ruby' }
    }
  }
  for (const [languages, pattern, framework] of conventions) {
    if (!languages.split('|').includes(language)) continue
    if (!pattern.test(file + '\n' + text)) continue
    return compiledSuite(entries, file, text, framework) ?? { framework, engine: 'debug' }
  }
  const generic = /(?:^|\/)(?:tests?|spec)\/|(?:^|[._-])(?:test|spec)\.\w+$/i.test(file)
  if (generic) return { framework: 'VS Code', engine: 'debug' }
}

export function discoverTests(index) {
  const suites = []
  for (const item of index.files) {
    if (!item.unit) continue
    const suite = detectSuite(index.entries, item)
    if (!suite) continue
    const level = testLevel(item.file, suite)
    suites.push({ file: item.file, language: item.language, level, ...suite })
  }
  return suites
}

export function debugPlan(index, file) {
  const entry = index.entries.get(file)
  if (!entry) return []
  const tests = new Set((index.suites ?? discoverTests(index)).map((suite) => suite.file))
  const functions = index.functions
  const selected = functions.filter((fn) => fn.file === file)
  const calls = new Set(selected.flatMap((fn) => fn.calls))
  const linked = functions.filter((fn) => calls.has(fn.id)).map((fn) => fn.file)
  const candidates = index.files.filter(
    (item) => item.unit && item.language === entry.language && !tests.has(item.file),
  )
  const files = new Set([file, ...linked, ...candidates.map((item) => item.file)])
  const plan = []
  let remaining = 480
  for (const path of files) {
    if (!remaining || (tests.has(path) && path !== file)) continue
    const source = index.entries.get(path).text.split('\n')
    const lines = []
    for (const [offset, line] of source.entries()) {
      if (/^\s*(?:$|[{};]+$|\/\/|\/\*|\*|#|@)/.test(line)) continue
      if (/^\s*(?:import|namespace|package|using|from)\s/.test(line)) continue
      lines.push(offset + 1)
      if (lines.length >= Math.min(remaining, path === file ? 120 : 60)) break
    }
    if (lines.length) plan.push({ file: path, lines })
    remaining -= lines.length
  }
  return plan
}
