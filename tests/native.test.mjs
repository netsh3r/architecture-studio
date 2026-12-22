import assert from 'node:assert/strict'
import test from 'node:test'
import { testManifest } from '../src/server/recordings.mjs'
import { createObserver } from '../terminal/probes.mjs'

test('Монорепозиторий различает сквозные и интеграционные тесты трёх раннеров', () => {
  const api = 'api/IntegrationTests/OrderTests.cs'
  const mobile = 'app/integration_test/order_test.dart'
  const rust = 'worker/tests/orders.rs'
  const files = [
    { file: api, unit: 'api', language: 'C#' },
    { file: mobile, unit: 'app', language: 'Dart' },
    { file: rust, unit: 'worker', language: 'Rust' },
  ]
  const entries = new Map([
    ['api/IntegrationTests/Orders.csproj', { text: '' }],
    ['app/pubspec.yaml', { text: 'dependencies:\n  flutter:\n    sdk: flutter' }],
    ['worker/Cargo.toml', { text: '[package]' }],
    [api, { text: 'namespace Shop;\nclass DbFactAttribute {}\nclass OrderTests { [DbFact] }' }],
    [mobile, { text: 'void main() {}' }],
    [rust, { text: '#[tokio::test]\nasync fn save_order() {}' }],
  ])
  const { suites, tests } = testManifest({ files, entries })
  assert.deepEqual(tests, [api, mobile, rust])
  assert.deepEqual(
    suites.map((suite) => suite.engine),
    ['dotnet', 'flutter', 'cargo'],
  )
  assert.deepEqual(
    suites.map((suite) => suite.level),
    ['Интеграционный', 'E2E', 'Интеграционный'],
  )
  assert.deepEqual(suites[0].filter, ['Shop.OrderTests.'])
  assert.deepEqual(suites[2].names, ['save_order'])
})

test('Позиции наблюдения сохраняют строки кода и исключают чувствительные аргументы', async () => {
  const samples = {
    dotnet: `class Cart {
    int Total(int price, int token)
    {
        var amount = price * 2;
        return amount;
    }
}`,
    flutter: `int total(int price, int token) {
  final amount = price * 2;
  return amount;
}`,
    cargo: `fn total(price: i32, token: i32) -> i32 {
    let amount = price * 2;
    amount
}`,
  }
  for (const [engine, source] of Object.entries(samples)) {
    const observe = await createObserver(engine, /token/i)
    const copy = observe('cart', source, 'observer.dart')
    assert.equal(copy.split('\n').length, source.split('\n').length)
    assert.equal(copy.match(/token/g).length, 1)
    assert.match(copy, /price \* 2; .*amount/)
  }
})
