using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading;

internal static class KonturTrace
{
    private static int count;
    private static readonly object Gate = new();

    [MethodImpl(MethodImplOptions.NoInlining)]
    public static void Step(string file, int line, string name, params (string Key, object Value)[] input)
    {
        if (Interlocked.Increment(ref count) > 1201) return;
        try
        {
            var path = Environment.GetEnvironmentVariable("KONTUR_EVENTS");
            if (path == null) return;
            var stack = new StackTrace(1, true);
            var parent = stack.GetFrame(1);
            var values = input
                .Where(pair => pair.Value is int or long or decimal or double or float or bool)
                .ToDictionary(pair => pair.Key, pair => pair.Value);
            var caller = new { file = parent?.GetFileName(), line = parent?.GetFileLineNumber() };
            var thread = Environment.CurrentManagedThreadId;
            var step = JsonSerializer.Serialize(new { file, line, name, caller, thread, values });
            lock (Gate)
            {
                File.AppendAllText(path + "." + Environment.ProcessId, step + "\n");
            }
        }
        catch (Exception) { }
    }
}
