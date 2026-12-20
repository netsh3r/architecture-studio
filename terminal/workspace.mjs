import {
  appendFile,
  cp,
  copyFile,
  lstat,
  readFile,
  realpath,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { createObserver } from './probes.mjs'

const folders =
  /^(?:\.git|\.gradle|\.kotlin|\.toolchain|\.venv|\.idea|\.vscode|node_modules|target|bin|build|dist|Pods)$/
const extensions = { dotnet: '.cs', cargo: '.rs', flutter: '.dart' }
const base = import.meta.dirname

async function attachObserver(engine, folder, mirror, manifests, sources) {
  if (engine === 'flutter') {
    await copyFile(join(base, 'observer.dart'), join(folder, 'lib/kontur_observer.dart'))
  } else if (engine === 'dotnet') {
    for (const project of manifests) {
      if (!project.endsWith('.csproj') || !existsSync(join(mirror, project))) continue
      await copyFile(join(base, 'Observer.cs'), join(mirror, dirname(project), 'KonturObserver.cs'))
    }
  } else {
    await copyFile(join(base, 'observer.rs'), join(folder, 'kontur_observer.rs'))
    for (const path of sources) {
      if (!/^(src\/(lib|main)|tests\/[^/]+)\.rs$/.test(relative(folder, path))) continue
      const module = '#[path = "../kontur_observer.rs"] mod kontur_trace;'
      const use = 'use kontur_trace::kontur_step;'
      await appendFile(path, '\n' + module + '\n' + use + '\n')
    }
  }
}

export function findParent(folder, root, matches) {
  while (folder.startsWith(root + sep)) {
    if (matches(folder)) return folder
    folder = dirname(folder)
  }
  if (folder === root && matches(root)) return root
}

async function copyPackage(from, to) {
  await cp(from, to, {
    recursive: true,
    async filter(path) {
      const name = basename(path)
      if (folders.test(name) || (await lstat(path)).isSymbolicLink()) return false
      if (/^\.env\b|\.(?:jks|keystore|pfx|pem|key)$|^key\.properties$/.test(name)) return false
      if (basename(dirname(path)) === '.dart_tool') return /^package_.*\.json$/.test(name)
      return true
    },
  })
}

async function copyReferences({ root, manifests }, mirror) {
  for (const project of manifests.filter((path) => path.endsWith('.csproj'))) {
    const target = join(mirror, project)
    if (!existsSync(target)) continue
    const xml = await readFile(target, 'utf8')
    for (const [, ref] of xml.matchAll(/<(?:ProjectReference|None|Content)\s+Include="([^"]+)"/g)) {
      const dest = resolve(dirname(target), ref.replaceAll('\\', '/'))
      if (!dest.startsWith(mirror + sep) || existsSync(dest)) continue
      const source = join(root, relative(mirror, dest))
      if (!existsSync(source)) continue
      if ((await realpath(source)) !== source) continue
      if (source.endsWith('.csproj')) await copyPackage(dirname(source), dirname(dest))
      else if ((await lstat(source)).isFile()) await cp(source, dest)
    }
  }
}

async function copyFixtures(text, origin, root, mirror, engine) {
  const rust = /include(?:_str|_bytes)?!\(\s*"([^"]+)"/g
  const dart = /\bFile\(\s*['"](\.\.\/[^'"\n$]+)['"]\s*\)/g
  const include = engine === 'cargo' ? rust : dart
  for (const [, ref] of text.matchAll(include)) {
    const target = resolve(origin, ref)
    if (!target.startsWith(mirror + sep) || existsSync(target)) continue
    const source = join(root, relative(mirror, target))
    if (!existsSync(source) || (await realpath(source)) !== source) continue
    if ((await lstat(source)).isFile()) await cp(source, target)
  }
}

export async function prepareWorkspace(engine, config, cwd, mirror) {
  const { root, files, manifests } = config
  const manifest = engine === 'cargo' ? 'Cargo.toml' : 'pubspec.yaml'
  const solutions = manifests
    .filter((file) => /\.slnx?$/.test(file))
    .map((file) => dirname(join(root, file)))
  const found =
    engine === 'dotnet'
      ? findParent(cwd, root, (dir) => solutions.includes(dir) || existsSync(join(dir, 'global.json')))
      : findParent(cwd, root, (dir) => existsSync(join(dir, manifest)))
  const source = found ?? cwd
  const folder = join(mirror, relative(root, source))
  await copyPackage(source, folder)
  if (engine === 'dotnet') await copyReferences(config, mirror)
  if (engine === 'flutter' && source !== root) {
    const gradle = join(folder, 'android/app')
    const candidates = ['build.gradle', 'build.gradle.kts'].map((name) => join(gradle, name))
    const file = candidates.find((candidate) => existsSync(candidate))
    const build = file ? await readFile(file, 'utf8') : ''
    for (const file of config.packages) {
      const sibling = dirname(join(root, file))
      if (dirname(sibling) !== dirname(source) || sibling === source) continue
      if (!build.includes('../../' + basename(sibling))) continue
      if ((await realpath(sibling)) !== sibling) continue
      await symlink(sibling, join(mirror, relative(root, sibling)))
    }
  }
  const sensitive = new RegExp(config.sensitive, 'i')
  const observe = await createObserver(engine, sensitive)
  const sources = []
  for (const file of files) {
    if (!file.endsWith(extensions[engine])) continue
    const path = join(mirror, file)
    if (!existsSync(path) || (await realpath(path)) !== path) continue
    const dartImport = relative(dirname(path), join(folder, 'lib/kontur_observer.dart'))
    const text = await readFile(path, 'utf8')
    const origin = engine === 'flutter' ? folder : dirname(path)
    if (engine !== 'dotnet') await copyFixtures(text, origin, root, mirror, engine)
    const next = observe(file, text, dartImport)
    if (text !== next) await writeFile(path, next)
    sources.push(path)
  }
  await attachObserver(engine, folder, mirror, manifests, sources)
  return { cwd: join(mirror, relative(root, cwd)), folder }
}
