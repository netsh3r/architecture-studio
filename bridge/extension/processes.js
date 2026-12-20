const { fork, spawn } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const { existsSync } = require('node:fs')
const { homedir } = require('node:os')
const { createInterface } = require('node:readline')
const { join } = require('node:path')
const { sensitive } = require('./locals')

function command(root, cwd, engine, python) {
  if (engine === 'ruby') {
    const script = join(__dirname, 'trace.rb')
    if (existsSync(join(cwd, 'Gemfile'))) {
      return ['bundle', 'exec', 'ruby', script]
    }
    return ['ruby', script]
  }
  const binary = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
  for (const directory of new Set([cwd, root])) {
    for (const name of ['.venv', 'venv']) {
      const local = join(directory, name, binary)
      if (existsSync(local)) return [local, '-B', join(__dirname, 'trace.py')]
    }
  }
  const fallback = python || (process.platform === 'win32' ? 'python' : 'python3')
  return [fallback, '-B', join(__dirname, 'trace.py')]
}

function traceProcess(root, suite, files, receive, python, detached = false) {
  const cwd = join(root, suite.directory)
  const [binary, ...args] = command(root, cwd, suite.engine, python)
  const child = spawn(binary, args, {
    cwd,
    detached,
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  })
  child.stdin.on('error', () => {})
  const config = {
    root,
    files,
    file: join(root, suite.file),
    framework: suite.framework,
    sensitive: sensitive.source,
  }
  child.stdin.end(JSON.stringify(config))
  const events = createInterface({ input: child.stdio[3] })
  events.on('line', (line) => {
    try {
      receive(JSON.parse(line))
    } catch {
      receive({ truncated: true })
    }
  })
  return child
}

function traceVitest(cwd, file, { endpoint, id, detached } = {}) {
  const pkg = require.resolve('vitest/package.json', { paths: [cwd] })
  const preload = join(homedir(), '.local', 'share', 'kontur', 'node.mjs')
  if (!endpoint || !existsSync(preload)) {
    throw Error('Откройте проект в Контуре и установите модуль терминала для Vitest.')
  }
  const option = '--import=' + pathToFileURL(preload).href
  const options = [option, process.env.NODE_OPTIONS].filter(Boolean)
  const env = {
    ...process.env,
    NODE_OPTIONS: options.join(' '),
    KONTUR_TEST_SOCKET: endpoint,
    KONTUR_VSCODE_RUN: id,
  }
  const args = [join(pkg, '..', 'vitest.mjs'), 'run', '--pool=forks', file]
  return spawn('node', args, { cwd, env, detached })
}

function nativeArguments(suite, file) {
  if (suite.engine === 'flutter') return ['test', file]
  if (suite.engine === 'dotnet') {
    const filter = suite.filter.map((name) => 'FullyQualifiedName~' + name).join('|')
    return ['test', suite.project, '--filter', filter]
  }
  const target = file.match(/^tests\/([^/]+)\.rs$/)
  if (target) return ['test', '--test', target[1]]
  return ['test', '--', ...suite.names]
}

function traceNative(root, suite, { endpoint, id, detached }) {
  const base = join(homedir(), '.local', 'share', 'kontur')
  const runner = join(base, 'runner.mjs')
  if (!endpoint || !existsSync(runner)) {
    throw Error('Откройте проект в Контуре и установите модуль терминала.')
  }
  const cwd = join(root, suite.directory)
  const file = require('node:path').relative(cwd, join(root, suite.file))
  const args = nativeArguments(suite, file)
  const env = { ...process.env, KONTUR_TEST_SOCKET: endpoint, KONTUR_VSCODE_RUN: id }
  return spawn(join(base, 'node'), [runner, suite.engine, ...args], { cwd, env, detached })
}

function traceNode(root, suite, files, receive, recording) {
  if (['dotnet', 'flutter', 'cargo'].includes(suite.engine)) {
    return traceNative(root, suite, recording)
  }
  const cwd = join(root, suite.directory)
  const file = join(root, suite.file)
  if (suite.engine === 'vitest') return traceVitest(cwd, file, recording)
  const preload = pathToFileURL(join(__dirname, 'prepare.mjs')).href
  const execArgv = ['--import', preload]
  if (/\.[cm]?ts$/.test(file)) execArgv.push('--experimental-strip-types')
  let entry = file
  let args = []
  if (suite.engine !== 'node') {
    const pkg = require.resolve(suite.engine + '/package.json', { paths: [cwd] })
    const bin = suite.engine === 'jest' ? 'bin/jest.js' : 'bin/mocha.js'
    entry = join(pkg, '..', bin)
    if (suite.engine === 'jest') args = ['--runInBand', '--runTestsByPath', file]
    if (suite.engine === 'mocha') args = ['--no-parallel', file]
  }
  const child = fork(entry, args, {
    cwd,
    execPath: 'node',
    execArgv,
    silent: true,
    detached: recording?.detached,
  })
  const sources = files.filter((name) => /\.[cm]?[jt]sx?$/.test(name))
  child.on('message', (message) => {
    if (message === 'files') child.send({ root, files: sources, tests: [suite.file] })
    else if (message?.file || message?.truncated) receive(message)
  })
  return child
}

module.exports = { traceProcess, traceNode }
