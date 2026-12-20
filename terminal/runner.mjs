import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { collect } from './events.mjs'
import { findParent, prepareWorkspace } from './workspace.mjs'

const [engine, ...args] = process.argv.slice(2)
const cwd = process.cwd()
if (!['dotnet', 'flutter', 'cargo'].includes(engine)) process.exit(2)

async function connect() {
  const socket = createConnection(process.env.KONTUR_TEST_SOCKET)
  socket.on('error', () => socket.destroy())
  socket.setTimeout(8000, () => socket.destroy())
  const input = createInterface({ input: socket })
  const response = once(input, 'line')
  socket.write(JSON.stringify({ cwd, editorRun: process.env.KONTUR_VSCODE_RUN }) + '\n')
  const [line] = await Promise.race([response, once(input, 'close')])
  if (!line) return
  socket.setTimeout(0)
  const config = JSON.parse(line)
  if (cwd === config.root || cwd.startsWith(config.root + sep)) {
    return { socket, config }
  }
  socket.destroy()
}

function repairGitEnvironment(env) {
  if (!env.KONTUR_VSCODE_RUN) return
  const count = Number(env.GIT_CONFIG_COUNT)
  for (let index = 0; index < count; index++) {
    if (env['GIT_CONFIG_KEY_' + index] == null || env['GIT_CONFIG_VALUE_' + index] == null) {
      env.GIT_CONFIG_COUNT = String(index)
      break
    }
  }
}

function environment(root, directory) {
  const env = { ...process.env, KONTUR_EVENTS: join(directory, 'events') }
  repairGitEnvironment(env)
  delete env.KONTUR_TEST_SOCKET
  delete env.KONTUR_VSCODE_RUN
  const dotnet = join(homedir(), '.dotnet')
  if (engine === 'dotnet') {
    const folder = findParent(cwd, root, (dir) => existsSync(join(dir, 'global.json')))
    const version = folder && JSON.parse(readFileSync(join(folder, 'global.json'), 'utf8')).sdk?.version
    if (version && existsSync(join(dotnet, 'sdk', version))) {
      env.DOTNET_ROOT = dotnet
      env.PATH = dotnet + ':' + env.PATH
    }
  }
  if (engine === 'cargo' && !env.PATH.split(':').some((dir) => existsSync(join(dir, 'cargo')))) {
    const local = findParent(cwd, root, (dir) => existsSync(join(dir, '.toolchain/cargo/bin/cargo')))
    if (local) {
      env.CARGO_HOME = join(local, '.toolchain/cargo')
      env.RUSTUP_HOME = join(local, '.toolchain/rustup')
      env.PATH = join(env.CARGO_HOME, 'bin') + ':' + env.PATH
    }
  }
  if (engine === 'cargo') {
    const id = createHash('sha256').update(cwd).digest('hex').slice(0, 20)
    env.CARGO_TARGET_DIR = join(homedir(), 'Library/Caches/kontur', id)
  }
  return env
}

async function execute(parameters, folder, env, events) {
  const filter = events && engine === 'flutter'
  const stdio = filter ? ['inherit', 'pipe', 'inherit'] : 'inherit'
  const child = spawn(engine, parameters, { cwd: folder, env, stdio })
  if (filter) events.flutter(child.stdout)
  const stop = () => child.kill('SIGTERM')
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  try {
    const [code, signal] = await once(child, 'close')
    return code ?? (signal === 'SIGINT' ? 130 : 143)
  } catch (error) {
    console.error(error.message)
    return 127
  }
}

async function run() {
  const original = () => execute(args, cwd, process.env)
  if (args[0] !== 'test' || args.includes('--no-build')) return original()
  const session = await connect().catch(() => null)
  if (!session) return original()
  const { socket, config } = session
  const directory = await mkdtemp('/private/tmp/kontur-run-')
  const mirror = join(directory, 'source')
  let workspace
  try {
    try {
      workspace = await prepareWorkspace(engine, config, cwd, mirror)
    } catch (error) {
      console.error('Контур · без записи:', error.message)
      return await original()
    }
    const env = environment(config.root, directory)
    const { folder } = workspace
    const dartPackage =
      engine === 'flutter'
        ? readFileSync(join(folder, 'pubspec.yaml'), 'utf8').match(/^name:\s*(\w+)/m)?.[1]
        : undefined
    const events = collect(directory, socket, {
      engine,
      folder,
      mirror,
      dartPackage,
      files: config.files,
    })
    const parameters = args.map((arg) =>
      arg.startsWith(config.root + sep) ? join(mirror, relative(config.root, arg)) : arg,
    )
    const timer = setInterval(events.flush, 160)
    const code = await execute(parameters, workspace.cwd, env, events)
    clearInterval(timer)
    events.flush()
    if (!socket.destroyed) {
      socket.end(JSON.stringify({ done: true, code }) + '\n')
      await once(socket, 'close').catch(() => {})
    }
    if (!events.count()) console.error('Контур · нет выполненных строк для записи.')
    return code
  } finally {
    socket.destroy()
    await rm(directory, { recursive: true, force: true })
  }
}

process.exitCode = await run()
