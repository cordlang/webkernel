# Compatibilidad con WASI Preview 1

El runtime implementa 37 funciones de `wasi_snapshot_preview1`; no es una implementación completa de Preview 1. Los comandos exportan `_start` y, si necesitan memoria, una memoria local `memory`. El filtro Cord usa una ABI separada. El kernel no importa sockets ni APIs del sistema anfitrión en el módulo invitado.

## Copiar datos a un directorio autorizado

[copy.wat](../core/copy.wat) abre `result` mediante el descriptor preabierto 3, espera datos, escribe bloques y termina al recibir EOF.

```js
const { Kernel } = await import("./kernel.js");
const k = await Kernel.boot();
const copy = new Uint8Array(await (await fetch("./copy.wasm")).arrayBuffer());
k.fs.apply([{ op: "mkdir", path: "/out" }]);
const result = await k.run(copy, {
  stdin: "hola desde WASI",
  directories: { 3: { path: "/out", rights: ["write", "create"] } },
  allowImports: [
    "path_open",
    "poll_oneoff",
    "fd_read",
    "fd_write",
    "fd_close",
    "proc_exit",
  ],
});
if (result.code === 0) console.log(k.fs.text("/out/result"));
else console.error(result.code, result.error);
k.close();
```

## Funciones disponibles

| Área                    | Funciones                                                                                                                                                                                                     | Alcance                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Inicio y salida         | `args_get`, `args_sizes_get`, `environ_get`, `environ_sizes_get`, `proc_exit`                                                                                                                                 | Argumentos y entorno explícitos por tarea                                                         |
| Entrada y salida        | `fd_read`, `fd_write`, `fd_pread`, `fd_pwrite`, `fd_seek`, `fd_tell`, `fd_close`                                                                                                                              | Hasta 1024 vectores por llamada; las operaciones posicionales no mueven el cursor                 |
| Metadatos de descriptor | `fd_fdstat_get`, `fd_fdstat_set_rights`, `fd_fdstat_set_flags`, `fd_filestat_get`, `fd_filestat_set_size`                                                                                                     | Los permisos solo se reducen; APPEND está disponible                                              |
| Archivos en memoria     | `fd_allocate`, `fd_advise`, `fd_sync`, `fd_datasync`                                                                                                                                                          | Extensión con ceros; advice no cambia el almacenamiento; sync valida permisos                     |
| Preaperturas y rutas    | `fd_prestat_get`, `fd_prestat_dir_name`, `fd_readdir`, `path_open`, `path_filestat_get`, `path_create_directory`, `path_remove_directory`, `path_unlink_file`, `path_rename`, `path_symlink`, `path_readlink` | Rutas anidadas, permisos por preapertura, enlaces simbólicos acotados y publicación transaccional |
| Tiempo y eventos        | `clock_res_get`, `clock_time_get`, `poll_oneoff`, `sched_yield`                                                                                                                                               | Relojes real y monotónico, entrada, salida y temporizadores                                       |
| Aleatoriedad            | `random_get`                                                                                                                                                                                                  | Web Crypto del entorno                                                                            |

`fd_prestat_*` describe los directorios concedidos. Los números 3 a 34 aceptan archivos copiados o directorios. El runtime puede asignar hasta 256 descriptores abiertos adicionales. Las rutas invitadas son relativas a la preapertura: se rechazan rutas absolutas, escapes de raíz y separadores Windows. `path_open` solo sigue el último enlace si se indica `SYMLINK_FOLLOW`; los enlaces rotos devuelven NOTFOUND. Los enlaces creados por WASI deben ser relativos y permanecer dentro del directorio concedido. El host vuelve a comprobar el límite antes de publicar el lote.

Los derechos posibles son `read`, `list`, `stat`, `write`, `create` y `symlink`. `write` modifica archivos ya presentes; `create` requiere también `write` y permite crear archivos y directorios; `symlink` habilita creación de enlaces. `read` y `list` entregan copias del estado capturado al comenzar el proceso. Las concesiones de escritura superpuestas se rechazan.

## Transacciones y límites

- Cada tarea recibe una copia aislada del contexto. El total de archivos, datos y nombres concedidos no supera 1 MiB; el árbol de la preapertura no supera 4096 entradas.
- WASI mantiene los cambios en una transacción local. El host publica hasta 256 cambios y 1 MiB de datos por lote solo si el comando finaliza con código cero y el volumen conserva la versión capturada al iniciar.
- El host vuelve a validar permisos y rutas. Un conflicto de versión devuelve `code: 126` y `error: 'ESTALE'`. Errores, traps, timeout y cancelación descartan la transacción.
- Una llamada WASI que devuelve error no aborta automáticamente el programa: el invitado debe comprobar su resultado.
- `fd_sync` y `fd_datasync` validan derechos sobre el volumen en memoria. OPFS se actualiza solo cuando la aplicación llama a `kernel.save()`.

`poll_oneoff` informa de entrada, EOF, descriptores inválidos y temporizadores absolutos o relativos. La espera bloqueante ocurre dentro de un Worker. Requiere `SharedArrayBuffer`, servido con `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Embedder-Policy: require-corp`. Sin estas condiciones, la espera que no puede completarse de inmediato devuelve NOTSUP. `sched_yield` está presente por compatibilidad y no garantiza cambiar de proceso.

Los errores de puntero fuera de memoria devuelven FAULT (21), descriptor inexistente BADF (8) y permiso insuficiente NOTCAPABLE (76). Las importaciones se enlazan contra una lista explícita: las funciones ausentes, namespaces ajenos y nombres heredados del prototipo se rechazan antes de ejecutar el módulo.

## Interoperabilidad C

Con Zig 0.13.0 en `PATH` o en `ZIG`, ejecuta `bun run test:c`. El script compila [roundtrip.c](../tests/fixtures/roundtrip.c) con wasi-libc en una carpeta temporal; comprueba denegación sin preapertura y luego `fopen`, escritura, lectura y stdout. Zig no es una dependencia de ejecución.

Memorias lineales y tablas deben declarar un máximo explícito dentro del presupuesto de la tarea. No se admiten memorias compartidas, memoria importada, referencias externas ni tablas sin máximo. Quedan fuera de esta matriz `path_link`, `fd_renumber`, sockets WASI, WASI Preview 2/componentes, `fork` y procesos invitados de Node.js/Bun.
