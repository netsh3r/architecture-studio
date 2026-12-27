import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { architectureChanged, streamArchitecture } from '../src/server/architecture-events.mjs'

function subscribe(t, file) {
  const client = new PassThrough({ encoding: 'utf8' })
  client.writeHead = (status, headers) => {
    assert.equal(status, 200)
    assert.equal(headers['Content-Type'], 'text/event-stream')
  }
  t.after(() => client.destroy())
  streamArchitecture(file, client)
  assert.match(client.read(), /data: sync/)
  return client
}

test('Подписчики одной модели видят сохранение и замену файла', { timeout: 5000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kontur-events-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'architecture.json')
  const otherFile = join(dir, 'other.json')
  await writeFile(file, '{}')
  await writeFile(otherFile, '{}')
  const first = subscribe(t, file)
  const second = subscribe(t, file)
  const other = subscribe(t, otherFile)

  const delivered = Promise.all([once(first, 'readable'), once(second, 'readable')])
  architectureChanged(file)
  await delivered
  assert.equal(first.read(), 'data: changed\n\n')
  assert.equal(second.read(), 'data: changed\n\n')
  first.destroy()

  await writeFile(file + '.new', '{"title":"Проект"}')
  // В тесте нет HTTP-сокета, который держал бы процесс до события файловой системы.
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), 4000)
  t.after(() => clearTimeout(timer))
  const replaced = once(second, 'readable', { signal: limit.signal })
  await rename(file + '.new', file)
  await replaced
  assert.equal(second.read(), 'data: changed\n\n')
  assert.equal(other.read(), null)
})
