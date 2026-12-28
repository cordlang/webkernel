# Cord WebKernel · 0.2

Núcleo experimental para herramientas WebAssembly en el navegador. Una API estructurada permite a un agente ejecutar tareas, cancelar procesos, trabajar con archivos y detectar conflictos. La terminal se desarrollará por separado.

## Desarrollo con Bun

Probado con Bun 1.5.0. Sin paquetes externos ni instalación de dependencias.

```sh
bun test
bun run bench
bun run dev
```

Abre [la demo](http://127.0.0.1:8080/web/) o [las pruebas del navegador](http://127.0.0.1:8080/tests/browser.html). El servidor escucha en 127.0.0.1. Usa PORT para cambiar el puerto. Para distribuir la aplicación ejecuta `bun run build` y sirve web/ por HTTPS. El núcleo requiere Workers de módulo y WebAssembly. Bun compila, prueba y sirve el proyecto. Los programas invitados son Wasm.

## Primera tarea

Desde un módulo en web/ o la consola de la demo, con la página abierta en /web/.

```js
const { Kernel } = await import('./kernel.js')
const kernel = await Kernel.boot()
const data = new Uint8Array(await (await fetch('./upper.wasm')).arrayBuffer())
kernel.fs.apply([
  { op: 'mkdir', path: '/bin' },
  { op: 'write', path: '/bin/upper', data },
  { op: 'write', path: '/input', data: 'hola, Córdoba' }
])
const result = await kernel.pipeline(['/bin/upper'], {
  stdin: kernel.fs.read('/input'),
  out: '/output',
  timeout: 1500,
  limit: 4096
})
if (result.code === 0) console.log(kernel.fs.text('/output')) // HOLA, CóRDOBA
else console.error(result.error, result.stderr)
kernel.close()
```

Consulta la [API, límites y ejemplos](docs/api.md) y el [diseño y las mediciones](docs/design.md).

## Módulos

| Ruta | Función |
|---|---|
| [core](core/) | Núcleo WAT, filtro de ejemplo y ensamblador |
| [web/kernel.js](web/kernel.js) | API y ciclo de vida de los procesos |
| [web/runtime](web/runtime/) | Cola, reutilización, memoria, caché y pipelines |
| [web/guest.js](web/guest.js) | Ejecución de una instancia Wasm por tarea |
| [web/wasi](web/wasi/) | Descriptores, argumentos y entorno |
| [web/fs.js](web/fs.js) | Volumen transaccional en memoria |
| [web/storage](web/storage/) | Formato binario y persistencia OPFS |
| [tests](tests/) | Pruebas de Bun y navegador |
| [tools](tools/) | Servidor local y comparación de rendimiento |
