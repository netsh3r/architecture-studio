import 'dart:convert';

int _count = 0;

void step(String file, int line, String name, Map<String, Object?> input) {
  if (++_count > 1201) return;
  try {
    final values = <String, Object>{};
    for (final entry in input.entries) {
      final value = entry.value;
      if (value is bool || value is num) values[entry.key] = value!;
      if (value is BigInt) values[entry.key] = value.toString();
    }
    final frames = StackTrace.current.toString().split('\n');
    final parent = frames.length > 2 ? frames[2] : '';
    final event = {
      'file': file,
      'line': line,
      'name': name,
      'values': values,
      'parent': parent,
    };
    print('KONTUR_TRACE_' + base64.encode(utf8.encode(jsonEncode(event))));
  } catch (_) {
    return;
  }
}
