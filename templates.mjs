import { validate } from './model.mjs'
import { pretty, scaffold } from './scaffold.mjs'

export const formats = {
  JavaScript: 'mjs',
  TypeScript: 'ts',
  Python: 'py',
  'C#': 'cs',
  Java: 'java',
  Kotlin: 'kt',
  Go: 'go',
  Rust: 'rs',
  Swift: 'swift',
  PHP: 'php',
  Ruby: 'rb',
  'C++': 'hpp',
}

function componentSource(language, name, targets) {
  const list = targets.map((id) => JSON.stringify(id)).join(', ')
  switch (language) {
    case 'TypeScript':
      return `export const connections = [${list}] as const

export function handle<T>(message: T): T {
  return message
}`
    case 'Python':
      return `CONNECTIONS = [${list}]


def handle(message):
    return message`
    case 'C#':
      return `public static class ${name}
{
    public static readonly string[] Connections = { ${list} };

    public static T Handle<T>(T message) => message;
}`
    case 'Java':
      return `public final class ${name} {
    public static final String[] CONNECTIONS = { ${list} };

    public static <T> T handle(T message) {
        return message;
    }
}`
    case 'Kotlin':
      return `object ${name} {
    val connections = listOf<String>(${list})

    fun <T> handle(message: T): T = message
}`
    case 'Go':
      return `package components

var ${name}Connections = []string{${list}}

func Handle${name}[T any](message T) T {
	return message
}`
    case 'Rust':
      return `pub const CONNECTIONS: &[&str] = &[${list}];

pub fn handle<T>(message: T) -> T {
    message
}`
    case 'Swift':
      return `enum ${name} {
    static let connections: [String] = [${list}]

    static func handle<T>(_ message: T) -> T {
        return message
    }
}`
    case 'PHP':
      return `<?php

final class ${name} {
    public const CONNECTIONS = [${list}];

    public static function handle($message) {
        return $message;
    }
}`
    case 'Ruby':
      return `module ${name}
  CONNECTIONS = [${list}].freeze

  def self.handle(message)
    message
  end
end`
    case 'C++':
      return `#pragma once
#include <array>

namespace ${name} {
    inline constexpr std::array<const char*, ${targets.length}> connections = { ${list} };

    template <typename T>
    T handle(T message) {
        return message;
    }
}`
    default:
      throw Error('Для этого языка пока нет шаблона')
  }
}

export function componentFile(id, language) {
  if (language === 'JavaScript') return 'components/' + id + '.mjs'
  const name = 'Unit_' + id.replaceAll('-', '_Dash_')
  return 'components/' + name + '.' + formats[language]
}

export function generateFiles(model, language) {
  if (language === 'JavaScript') return scaffold(model)
  const { nodes, edges } = validate(model)
  const files = { 'architecture.json': pretty(model) }
  for (const { id } of nodes) {
    const path = componentFile(id, language)
    const name = path.split('/')[1].split('.')[0]
    const targets = edges.filter((edge) => edge.source === id).map((edge) => edge.target)
    files[path] = componentSource(language, name, targets) + '\n'
  }
  return files
}
