# Arquitectura y validación

## Fronteras

El módulo kernel.wat ocupa 458 bytes compilado. Su memoria fija de 17 páginas contiene una página de control y 16 FIFO de 64 KiB. El supervisor JS conserva la propiedad exclusiva de esa memoria y coordina PID, cuotas, eventos y Workers. Los temporizadores dependen de la planificación del navegador.

El Worker recibe una copia del programa y la entrada. Reutiliza hasta cuatro módulos compilados de hasta 256 KiB cada uno, comprobando igualdad de bytes. Solo conserva módulos compilados, crea una instancia y descriptores nuevos por tarea y transfiere las salidas al supervisor. Una cancelación, un timeout o un fallo descarta el Worker.

El volumen usa un mapa transaccional y búferes de archivo inmutables. Cada guardado OPFS escribe una imagen completa con longitud de cabecera, manifiesto JSON y contenido binario. Un bloqueo por nombre serializa la comprobación de revisión y la publicación mediante createWritable. Un archivo corrupto puede impedir la carga. No hay historial persistente.

## ABI

- Filtro Cord v1. Exporta memory y filter(i32) → i32. Lee desde la dirección cero y devuelve la longitud escrita desde cero. upper transforma solo ASCII.
- WASI preview1 parcial. Exporta memory y _start. Importaciones fd_read, fd_write, fd_close, fd_seek, fd_tell, args_get, args_sizes_get, environ_get, environ_sizes_get, random_get, clock_time_get y proc_exit.
- Los descriptores 0, 1 y 2 corresponden a stdin, stdout y stderr. Los números 3 a 34 pueden recibir copias de archivos de solo lectura por un total de 1 MiB. No se heredan variables del sistema. Máximo 256 argumentos y 256 variables, con 16384 unidades UTF-16 combinadas contando terminadores.
- El ensamblador local cubre las instrucciones utilizadas por los dos archivos WAT incluidos. No es un compilador WASI general.

## Pruebas y rendimiento

bun test compila las fuentes y prueba el núcleo, el supervisor, la cola, el volumen y las funciones WASI. tests/browser.html ejecuta los casos compartidos de integración y verifica reapertura binaria y conflicto entre dos instancias OPFS. Utiliza un nombre temporal y borra el archivo de prueba al terminar.

bun run bench compara dos configuraciones secuenciales del mismo filtro ASCII de tres bytes con cinco ejecuciones de calentamiento y cien muestras por configuración. Mide desde el inicio del supervisor tras reservar el puesto hasta recoger el resultado, sin incluir el arranque del kernel. Una corrida en Linux con Bun 1.5.0 dio los siguientes resultados.

| Workers ociosos permitidos | Mediana | p95 |
|---|---:|---:|
| 0 | 3,48 ms | 4,63 ms |
| 2 | 0,80 ms | 1,10 ms |

El resultado depende del equipo y de la carga. No mide rendimiento frente a WebContainer, proyectos completos ni costes de almacenamiento.

## Pendientes antes de una terminal

1. Canales bidireccionales persistentes con contrapresión, señales y grupos de procesos.
2. Descriptores de directorio con permisos por operación y compatibilidad WASI más extensa.
3. Límites agregados de recursos, pruebas con programas grandes, pruebas de fallos de almacenamiento y recuperación de revisiones.
4. Validación en Firefox y WebKit. La integración actual se probó en Chromium y Bun.

Usa invitados de confianza. La cuota de memoria lineal no limita tablas, compilación, pila ni todo el consumo de CPU. Los clientes JavaScript que reciben el kernel tienen autoridad sobre el volumen completo. Quedan fuera de esta versión la red virtual, la compatibilidad Node.js o Bun dentro del invitado y la pseudoterminal.
