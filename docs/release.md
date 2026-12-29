# Contrato de WebKernel 1.x

WebKernel 1.0 fija la primera API pública para construir herramientas de agente antes de añadir una terminal. Bun 1.5.x instala, prueba y compila el proyecto. El runtime del navegador carga JavaScript generado y WebAssembly; las fuentes editables son TypeScript y WAT.

## Interfaz pública

- `Kernel.boot({ poolSize, storage, limits })` crea un kernel con un volumen en memoria y, opcionalmente, OPFS.
- `kernel.run()` usa la cola; `spawn()` inicia con admisión inmediata. Jobs exponen PID, grupo, promesa de salida y cancelación.
- `kernel.runner(policy)` entrega clientes limitados y revocables para asistentes.
- `kernel.http(policy)` entrega peticiones HTTP con permisos explícitos y presupuestos.
- `kernel.pipeline()` y `kernel.stream()` conectan programas Wasm por bytes.
- `kernel.fs` aplica operaciones atómicas y expone archivos, directorios, enlaces, snapshots y volúmenes acotados.
- `kernel.save()` guarda de forma explícita el volumen en OPFS.

Los parámetros y resultados se detallan en [api.md](api.md), los permisos de Wasm en [wasi.md](wasi.md) y las fronteras en [design.md](design.md). Los nombres de estas APIs se mantienen en 1.x. Cualquier cambio incompatible se reserva para 2.0; nuevas capacidades pueden añadirse de forma compatible.

## Verificación de una entrega

Antes de etiquetar una versión, ejecutar:

```sh
bun install --frozen-lockfile
bun run verify
bun run build
bun run test:c # requiere Zig 0.13.0
bun run bench
bun run bench:queue
```

En un navegador Chromium con aislamiento de origen, abrir `tests/browser.html`. La medición de rendimiento es informativa y no sustituye pruebas sobre la carga objetivo.
