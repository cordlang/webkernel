const routes = new Map()
for (const pattern of [
  'web/**/*.{js,html,wasm}',
  'tests/browser.html',
  'tests/exercise.js',
  'tests/interactive.js',
  'tests/transactions.js',
]) {
  for await (const path of new Bun.Glob(pattern).scan('.'))
    routes.set('/' + path, Bun.file(path))
}
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? 8080),
  fetch(req) {
    const path = new URL(req.url).pathname
    if (path === '/') return Response.redirect(new URL('/web/', req.url))
    const file = routes.get(path === '/web/' ? '/web/index.html' : path)
    if (!file) return new Response('Not found', { status: 404 })
    return new Response(file, {
      headers: {
        'Cache-Control': 'no-store',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    })
  },
})
console.log(server.url.href + 'web/')
