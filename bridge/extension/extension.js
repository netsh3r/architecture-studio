const v = require('vscode'),
  http = require('node:http'),
  path = require('node:path')
const { createInterface } = require('node:readline')
function followSteps(ctx, root) {
  const options = {
    hostname: '127.0.0.1',
    port: 4317,
    path: '/editor',
    method: 'POST',
    headers: { 'X-Kontur-Editor': '1', 'Content-Type': 'application/json' },
  }
  const mark = v.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new v.ThemeColor('editor.stackFrameHighlightBackground'),
    after: {
      contentText: '   ← Контур',
      color: new v.ThemeColor('textLink.foreground'),
      fontStyle: 'italic',
    },
  })
  let active,
    req,
    timer,
    closed = false
  function clear() {
    if (active) {
      active.setDecorations(mark, [])
      active = null
    }
  }
  async function reveal({ file, line, text }, superseded) {
    clear()
    if (!file) return 'shown'
    if (!/^scenario\/[a-z][a-z0-9_-]*\.mjs$/.test(file) || !Number.isInteger(line) || line < 1)
      return 'changed'
    const doc = await v.workspace.openTextDocument(v.Uri.joinPath(root.uri, file))
    if (closed || doc.isDirty || line > doc.lineCount || doc.lineAt(line - 1).text.trim() !== text)
      return 'changed'
    const visible = v.window.activeTextEditor
    if (superseded()) return
    const row = doc.lineAt(line - 1),
      cursor = new v.Position(line - 1, row.firstNonWhitespaceCharacterIndex),
      editor =
        visible?.document === doc
          ? visible
          : await v.window.showTextDocument(doc, {
              preview: true,
              preserveFocus: true,
              viewColumn: v.ViewColumn.Active,
            })
    if (closed || superseded()) return 'changed'
    active = editor
    editor.selection = new v.Selection(cursor, cursor)
    editor.setDecorations(mark, [row.range])
    editor.revealRange(row.range, v.TextEditorRevealType.InCenterIfOutsideViewport)
    return 'shown'
  }
  async function connect() {
    try {
      const stream = await new Promise((ok, no) => {
        req = http.request(options, ok)
        req.on('error', no)
        req.end(JSON.stringify({ subscribe: true, root: root.uri.fsPath }))
      })
      if (stream.statusCode !== 200) {
        stream.resume()
        return
      }
      let pending,
        draining = false
      async function drain() {
        if (draining) return
        draining = true
        while (pending && !closed && !stream.destroyed) {
          const message = pending
          pending = null
          const superseded = () => !!pending || stream.destroyed || closed
          const status = await reveal(message, superseded).catch(() => 'changed')
          if (superseded()) continue
          const ack = http.request(options, (r) => r.resume())
          ack.on('error', () => {})
          ack.end(JSON.stringify({ token: message.token, status }))
        }
        draining = false
      }
      for await (const line of createInterface({ input: stream })) {
        if (closed) break
        pending = JSON.parse(line)
        void drain()
      }
    } catch {
    } finally {
      if (!closed) {
        clear()
        timer = setTimeout(connect, 1800)
      }
    }
  }
  ctx.subscriptions.push({
    dispose() {
      closed = true
      clearTimeout(timer)
      req?.destroy()
      clear()
      mark.dispose()
    },
  })
  connect()
}
exports.activate = function activate(ctx) {
  require('./project')(ctx)
  const root = v.workspace.workspaceFolders?.find(
    (f) => f.uri.scheme === 'file' && path.basename(f.uri.fsPath) === 'architecture-studio',
  )
  if (!root || !v.workspace.isTrusted) return
  followSteps(ctx, root)
  let last = '',
    stamp = 0
  function focus(doc, cursor) {
    if (!doc || !['file', 'codex-replay'].includes(doc.uri.scheme)) return
    const file = path.relative(root.uri.fsPath, doc.uri.path)
    if (!/^(scenario\/[a-z][a-z0-9_-]*\.mjs|architecture\.json)$/.test(file)) return
    const replay = doc.uri.scheme === 'codex-replay'
    const at = replay ? doc.getText().indexOf('▏') : -1
    if (replay && at < 0) return
    const line = (replay ? doc.positionAt(at).line : (cursor?.line ?? 0)) + 1
    const message = JSON.stringify({ file, line, replay })
    if (message === last && Date.now() - stamp < 800) return
    last = message
    stamp = Date.now()
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 4317,
        path: '/editor',
        method: 'POST',
        headers: { 'X-Kontur-Editor': '1', 'Content-Type': 'application/json' },
      },
      (res) => res.resume(),
    )
    req
      .on('error', () => {})
      .setTimeout(600, () => req.destroy())
      .end(message)
  }
  ctx.subscriptions.push(
    v.window.onDidChangeActiveTextEditor((e) => focus(e?.document, e?.selection.active)),
  )
  ctx.subscriptions.push(
    v.window.onDidChangeTextEditorSelection((e) =>
      focus(e.textEditor.document, e.selections[0]?.active),
    ),
  )
  ctx.subscriptions.push(
    v.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.scheme === 'codex-replay') focus(e.document)
    }),
  )
  focus(v.window.activeTextEditor?.document, v.window.activeTextEditor?.selection.active)
}
