# Compatibilidad con WASI Preview 1

El runtime implementa un subconjunto del espacio de nombres `wasi_snapshot_preview1`. Un comando exporta `_start` y, si intercambia bytes, una memoria local llamada `memory`. Los filtros Cord usan una ABI separada. No se inyectan importaciones de red ni funciones del sistema anfitrión.

## Copiar datos a un directorio autorizado

El programa [copy.wat](../core/copy.wat) abre el archivo result mediante el descriptor 3, espera a que stdin tenga datos, escribe bloques y cierra el archivo al recibir EOF. Se puede probar desde la consola de la demo en /web/.

```js
const { Kernel } = await import('./kernel.js')
const k = await Kernel.boot()
const copy = new Uint8Array(await (await fetch('./copy.wasm')).arrayBuffer())
k.fs.apply([{ op: 'mkdir', path: '/out' }])
const result = await k.run(copy, {
  stdin: 'hola desde WASI',
  directories: { 3: { path: '/out', rights: ['write', 'create'] } },
  allowImports: ['path_open', 'poll_oneoff', 'fd_read', 'fd_write', 'fd_close', 'proc_exit']
})
if (result.code === 0) console.log(k.fs.text('/out/result'))
else console.error(result.code, result.error)
k.close()
```

## Contrato de archivos

- Los descriptores 0, 1 y 2 son los canales estándar. files y directories comparten los números 3 a 34. Los archivos de files son copias de solo lectura. Cada proceso puede tener hasta 256 archivos abiertos adicionales.
- El programa recibe copias de los datos concedidos al enviarse la tarea. Hasta 1 MiB en archivos y nombres y 4096 entradas de directorio. Se permiten nombres directos, con un prefijo opcional `./`. Se rechazan los ascensos, separadores internos y nombres absolutos.
- El volumen recibe un lote de hasta 256 archivos modificados con un máximo conjunto de 1 MiB de contenido final por transacción. El host vuelve a comprobar cada nombre y permiso. La publicación exige código cero y la misma versión del volumen. Si cambió, se informa del código 126 con error ESTALE. El conflicto es global, incluso para ediciones en archivos distintos.
- Una salida con error, un trap, timeout o cancelación descarta el lote. El programa debe comprobar los códigos de error de sus propias llamadas WASI. Un error recuperable ignorado por el programa no impide que termine con cero. La salida en vivo que ya vio el consumidor no se revierte.
- fd_sync y fd_datasync validan derechos sobre el archivo en memoria. Solo `kernel.save()` guarda en OPFS después de publicar el lote.

## Funciones disponibles

| Área | Funciones | Alcance |
|---|---|---|
| Inicio y salida | args_get, args_sizes_get, environ_get, environ_sizes_get, proc_exit | Argumentos y entorno explícitos |
| Entrada y salida | fd_read, fd_write, fd_pread, fd_pwrite, fd_seek, fd_tell, fd_close | Hasta 1024 vectores por llamada. Las variantes posicionales conservan el cursor |
| Directorios | fd_prestat_get, fd_prestat_dir_name, fd_readdir, path_open, path_filestat_get | Lectura, creación, exclusividad y truncado de archivos directos |
| Descriptores | fd_fdstat_get, fd_fdstat_set_rights, fd_fdstat_set_flags, fd_filestat_get, fd_filestat_set_size | Los derechos solo se reducen. Se admite APPEND |
| Archivos en memoria | fd_allocate, fd_advise, fd_sync, fd_datasync | Extensión con ceros, consejo sin efecto físico y validación de derechos |
| Tiempo y eventos | clock_res_get, clock_time_get, poll_oneoff, sched_yield | Tiempo real y monotónico. Hasta 1024 suscripciones por llamada. sched_yield es un punto de compatibilidad sin cambio de turno garantizado |
| Aleatoriedad | random_get | Web Crypto del entorno |

poll_oneoff informa de datos disponibles, fin de entrada, descriptores inválidos y temporizadores absolutos o relativos. Las esperas bloqueantes necesitan SharedArrayBuffer en un Worker. Sin él, una espera que no se puede resolver inmediatamente devuelve NOTSUP. El servidor de desarrollo configura las cabeceras de aislamiento.

Los punteros fuera de la memoria devuelven FAULT (21) cuando falla la comprobación de rango. Un descriptor inexistente devuelve BADF (8). Los permisos insuficientes de archivo devuelven NOTCAPABLE (76). Los módulos con importaciones no autorizadas fallan al enlazar, antes de ejecutar el comando.

## Verificación independiente con C

Con Zig 0.13.0 disponible como zig en PATH o mediante la variable ZIG, ejecuta `bun run test:c`. El script compila [roundtrip.c](../tests/fixtures/roundtrip.c) con wasi-libc en una carpeta temporal. Comprueba el rechazo sin directorio, después abre, escribe, cierra y relee el archivo con permisos. Compara stdout y el volumen. El compilador es opcional y no forma parte del runtime.

Se exige un máximo explícito para la memoria y para cada tabla. La prueba de C configura 32 MiB y solicita 512 páginas. Los programas que necesitan memoria importada, tablas sin límite, sockets, enlaces, rutas anidadas, borrado o renombrado mediante WASI requieren trabajo adicional.
