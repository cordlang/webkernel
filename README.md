# Cord WebKernel · 0.4

Núcleo experimental para herramientas WebAssembly en el navegador. Una API estructurada permite a un agente ejecutar tareas, cancelar procesos, trabajar con archivos y detectar conflictos. La terminal se desarrollará por separado.

## Desarrollo con Bun

El núcleo de procesos está escrito en WAT. El supervisor, los Workers, WASI y el volumen usan TypeScript estricto. Bun 1.5.0 gestiona las dependencias y ejecuta las herramientas. El navegador solo carga módulos JavaScript generados y Wasm.

```sh
bun install --frozen-lockfile
bun run verify
bun run bench
bun run bench:queue
bun run dev
```

Abre [la demo](http://127.0.0.1:8080/web/) o [las pruebas del navegador](http://127.0.0.1:8080/tests/browser.html). El servidor escucha en 127.0.0.1. Usa PORT para cambiar el puerto. El comando verify ejecuta tsc sin emitir archivos y después las pruebas. Para distribuir la aplicación ejecuta `bun run build` y sirve web/ por HTTPS. El núcleo requiere Workers de módulo y WebAssembly. Bun compila, prueba y sirve el proyecto. Los programas invitados son Wasm.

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

## Cambios en 0.4

- El planificador admite prioridades, plazos de espera y límites de concurrencia por grupo. Una tarea pequeña puede aprovechar recursos libres mientras otra espera memoria.
- El host puede entregar a un agente un [cliente revocable](docs/api.md#cliente-para-agentes) con programas, funciones WASI y archivos preautorizados.
- Los comandos WASI pueden crear y modificar archivos dentro de una transacción. La salida normal, el fin de entrada y los temporizadores funcionan a través de descriptores y poll_oneoff.
- La [matriz de compatibilidad](docs/wasi.md) documenta 31 funciones de Preview 1, sus restricciones y una prueba opcional en C con Zig.

Edita los módulos de [src](src/) y consulta sus [tipos públicos](src/types.ts). La compilación genera los archivos JS y Wasm de web/. No edites los archivos generados.

## Módulos

| Ruta | Función |
|---|---|
| [core](core/) | Núcleo WAT, filtro de ejemplo y compilación con WABT |
| [src/kernel.ts](src/kernel.ts) | API y ciclo de vida de los procesos |
| [src/runtime](src/runtime/) | Planificación, clientes, aislamiento, caché e IPC |
| [src/guest.ts](src/guest.ts) | Ejecución de una instancia Wasm por tarea |
| [src/wasi](src/wasi/) | Descriptores, permisos, transacciones, reloj y entorno |
| [src/fs.ts](src/fs.ts) | Volumen transaccional en memoria |
| [src/storage](src/storage/) | Formato binario y persistencia OPFS |
| [tests](tests/) | Pruebas de Bun y navegador |
| [tools](tools/) | Servidor local y comparación de rendimiento |
