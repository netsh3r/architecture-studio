import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { transformSync } from 'esbuild'

const setup =
  /^(README\.md|Dockerfile|Makefile|go\.mod|go\.work|Gemfile|CMakeLists\.txt|Package\.swift|[\w.-]+\.(?:json|toml|ya?ml|ini|cfg|xml|props|csproj|gradle(?:\.kts)?|properties|txt))$/i

export function inspectPaths(stage, files, occupied = []) {
  const used = new Set(occupied.map((path) => path.toLowerCase()))
  for (const { path } of files) {
    const parts = path.split('/')
    const name = parts.pop()
    const normal = (part) =>
      /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,99}$/u.test(part) && !part.endsWith('.')
    const config = ['.gitignore', '.env.example'].includes(name)
    const valid = parts.every(normal) && (config || normal(name))
    if (path.length > 240 || !valid || used.has(path.toLowerCase())) {
      throw Error('Недопустимый или повторный путь · ' + path)
    }
    if (stage === 'base' && !config && !setup.test(name)) {
      throw Error('В основу входят только файлы настройки и запуска · ' + path)
    }
    used.add(path.toLowerCase())
  }
}

export function inspectCode(path, text) {
  if (!text.trim() || text.includes('\0') || text.length > 64000) {
    throw Error('Нужен непустой текст до 64 000 знаков · ' + path)
  }
  const extension = path.split('.').at(-1)
  const loader = ['mjs', 'cjs'].includes(extension) ? 'js' : extension
  if (!['js', 'jsx', 'ts', 'tsx', 'json'].includes(loader)) return 'Проверен текст'
  transformSync(text, { loader, sourcefile: path })
  return 'Синтаксис проверен'
}

export function publishFiles(root, draft, commit) {
  inspectPaths(draft.id, draft.files)
  if (realpathSync(root) !== root) throw Error('Папка проекта перемещена')
  const created = []
  try {
    for (const file of draft.files) {
      const parts = ['kontur-generated', ...file.path.split('/')]
      const name = parts.pop()
      let directory = root
      for (const part of parts) {
        directory = join(directory, part)
        if (!existsSync(directory)) mkdirSync(directory)
        if (!lstatSync(directory).isDirectory()) throw Error('Нужна обычная папка без ссылок')
      }
      const path = join(directory, name)
      const fd = openSync(path, 'wx', 0o600)
      created.push(path)
      try {
        writeFileSync(fd, file.text)
      } finally {
        closeSync(fd)
      }
    }
    commit()
  } catch (error) {
    for (const path of created.reverse()) unlinkSync(path)
    if (error.code === 'EEXIST')
      throw Error('Файл уже существует. Этап не записан · ' + error.path)
    throw error
  }
}
