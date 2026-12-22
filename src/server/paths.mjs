import { join, resolve } from 'node:path'

// Данные и демо принадлежат установке Контура, даже при запуске из другой папки.
export const studioRoot = resolve(import.meta.dirname, '../..')

export function studioPath(relativePath) {
  return join(studioRoot, relativePath)
}
