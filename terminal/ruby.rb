require 'socket'
require_relative 'trace'

def KonturTrace.connect
  endpoint = ENV.delete('KONTUR_TEST_SOCKET')
  return unless endpoint

  channel = UNIXSocket.new(endpoint)
  channel.puts(JSON.generate(cwd: Dir.pwd))
  return channel.close unless IO.select([channel], nil, nil, 1.5)
  config = JSON.parse(channel.gets(2_000_000).to_s)

  send = proc do |message|
    channel.puts(JSON.generate(message)) unless channel.closed?
  rescue IOError, SystemCallError, JSON::GeneratorError
    channel.close
  end
  at_exit do
    code = $!.status if $!.is_a?(SystemExit)
    send.call(done: true, code: code || ($! ? 1 : 0))
  end
  observe(config, &send)
rescue IOError, SystemCallError, JSON::ParserError
  channel&.close
end

KonturTrace.connect
