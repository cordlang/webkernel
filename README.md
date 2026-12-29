# Cord WebKernel · 1.0

Kernel WebAssembly para el navegador, escrito en TypeScript estricto y WAT. Expone procesos aislados, un volumen transaccional, una parte explícita de WASI Preview 1 y capacidades de red HTTP acotadas. La terminal se desarrollará por separado.

## Desarrollo con Bun

El núcleo de procesos está escrito en WAT. El supervisor, los Workers, WASI y el volumen usan TypeScript estricto. Bun 1.5.0 gestiona las dependencias y ejecuta las herramientas. El navegador solo carga módulos JavaScript generados y Wasm.

```sh
bun install --frozen-lockfile
bun run verify
bun run build
bun run bench
bun run bench:queue
bun run dev
```

Abre [la demo](http://127.0.0.1:8080/web/) o [las pruebas del navegador](http://127.0.0.1:8080/tests/browser.html). El servidor escucha en 127.0.0.1. Usa PORT para cambiar el puerto. `bun run verify` ejecuta TypeScript estricto y las pruebas; `bun run build` genera los módulos JS y Wasm para navegador. Para distribuir la aplicación sirve `web/` por HTTPS con las cabeceras de aislamiento que requiere SharedArrayBuffer. Bun es el gestor y entorno de desarrollo; los procesos invitados son Wasm.

## Primera tarea

Desde un módulo en web/ o la consola de la demo, con la página abierta en /web/.

```js
const { Kernel } = await import("./kernel.js");
const kernel = await Kernel.boot();
const data = new Uint8Array(await (await fetch("./upper.wasm")).arrayBuffer());
kernel.fs.apply([
  { op: "mkdir", path: "/bin" },
  { op: "write", path: "/bin/upper", data },
  { op: "write", path: "/input", data: "hola, Córdoba" },
]);
const result = await kernel.pipeline(["/bin/upper"], {
  stdin: kernel.fs.read("/input"),
  out: "/output",
  timeout: 1500,
  limit: 4096,
});
if (result.code === 0)
  console.log(kernel.fs.text("/output")); // HOLA, CóRDOBA
else console.error(result.error, result.stderr);
kernel.close();
```

Consulta la [API, límites y ejemplos](docs/api.md), el [diseño y las mediciones](docs/design.md) y el [contrato de 1.x](docs/release.md).

## Núcleo v1.0

- Procesos Wasm en Workers nuevos por tarea, ociosos reutilizables, cancelación por PID/grupo, límites y cola con prioridades y prevención de inanición.
- Volumen con rutas anidadas, enlaces simbólicos acotados, watchers por capacidad, cambios atómicos, checkpoints OPFS con checksum y lectura de imágenes antiguas.
- Subconjunto de WASI Preview 1 de 37 funciones con descriptores, permisos, directorios, IPC, temporizadores y transacciones confirmadas por el host.
- Clientes limitados y revocables para agentes, pipelines y acceso HTTP con allowlist exacta de orígenes, método, tiempo y bytes.
- Pruebas de TypeScript/runtime, navegador Chromium, interoperabilidad C con Zig y mediciones de cola y reutilización de Workers.

Edita los módulos de [src](src/) y consulta sus [tipos públicos](src/types.ts). La compilación genera los archivos JS y Wasm de web/. No edites los archivos generados.

## Módulos

| Ruta                           | Función                                                |
| ------------------------------ | ------------------------------------------------------ |
| [core](core/)                  | Núcleo WAT, filtro de ejemplo y compilación con WABT   |
| [src/kernel.ts](src/kernel.ts) | API y ciclo de vida de los procesos                    |
| [src/runtime](src/runtime/)    | Planificación, clientes, aislamiento, caché e IPC      |
| [src/net](src/net/)            | Acceso HTTP por origen con límites y cancelación       |
| [src/guest.ts](src/guest.ts)   | Ejecución de una instancia Wasm por tarea              |
| [src/wasi](src/wasi/)          | Descriptores, permisos, transacciones, reloj y entorno |
| [src/fs.ts](src/fs.ts)         | Volumen transaccional en memoria                       |
| [src/storage](src/storage/)    | Formato binario y persistencia OPFS                    |
| [tests](tests/)                | Pruebas de Bun y navegador                             |
| [tools](tools/)                | Servidor local y comparación de rendimiento            |
