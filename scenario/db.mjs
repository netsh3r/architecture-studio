import { DatabaseSync } from 'node:sqlite'
import { stopBefore } from '../src/server/pause.mjs'
const db = new DatabaseSync(
  process.env.KONTUR_DATABASE || new URL('../.studio-data/orders.sqlite', import.meta.url),
)
db.exec(
  'CREATE TABLE IF NOT EXISTS products(sku TEXT PRIMARY KEY, price INTEGER, stock INTEGER); CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, payload TEXT NOT NULL)',
)
db.exec("INSERT OR IGNORE INTO products VALUES ('TEA',450,8), ('COFFEE',790,3)")
export function findProduct(dto) {
  stopBefore(3, { dto })
  return db.prepare('SELECT price, stock FROM products WHERE sku=?').get(dto.sku) || null
}
export function saveEvent(order) {
  const insert = db.prepare('INSERT INTO events(payload) VALUES (?)')
  stopBefore(7, { order })
  const { lastInsertRowid: id } = insert.run(JSON.stringify({ type: 'OrderCreated', ...order }))
  return { id, ...JSON.parse(db.prepare('SELECT payload FROM events WHERE id=?').get(id).payload) }
}
