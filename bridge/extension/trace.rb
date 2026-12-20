require 'json'

module KonturTrace
end

def KonturTrace.snapshot(scope, sensitive)
  result = {}
  scope.local_variables.each do |name|
    next if sensitive.match?(name.to_s)
    value = scope.local_variable_get(name)
    fields = value.instance_of?(Hash) ? value : { nil => value }
    fields.each do |key, item|
      next unless key.nil? || key.is_a?(String) || key.is_a?(Symbol)
      field = [name, key].compact.join('.')
      next if sensitive.match?(field)
      next unless [String, Integer, Float, TrueClass, FalseClass, NilClass].include?(item.class)
      next if item.is_a?(Float) && !item.finite?
      result[field] = item.is_a?(String) ? item.scrub[0, 160] : item
      return result if result.size >= 32
    end
  end
  result
end

def KonturTrace.observe(config, &send)
  files = config['files'].to_h { |file| [File.join(config['root'], file), file] }
  sensitive = Regexp.new(config['sensitive'], Regexp::IGNORECASE)
  count = 0
  trace = TracePoint.new(:line) do |point|
    file = files[File.expand_path(point.path)]
    next unless file
    parent = caller_locations(2, 1).first
    source = parent && files[parent.absolute_path]
    origin = source && { file: source, line: parent.lineno }
    frame = {
      file: file, line: point.lineno,
      caller: origin,
      name: point.method_id || file,
      thread: Thread.current.object_id,
      depth: caller_locations.size,
      values: snapshot(point.binding, sensitive)
    }
    send.call(frame)
    count += 1
    next if count < 1200
    send.call(truncated: true)
    point.disable
  end
  trace.enable
end

return unless $PROGRAM_NAME == __FILE__

config = JSON.parse(STDIN.read)
channel = IO.new(3, 'w')
channel.sync = true
$LOAD_PATH.unshift(Dir.pwd, File.expand_path('lib'), File.expand_path('test'))
KonturTrace.observe(config) { |frame| channel.puts(JSON.generate(frame)) }
if config['framework'] == 'RSpec'
  require 'rspec/core'
  exit RSpec::Core::Runner.run([config['file']])
else
  require 'minitest/autorun'
  load config['file']
end
