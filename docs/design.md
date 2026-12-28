# Arquitectura y validación

## Fronteras

El módulo kernel.wat ocupa 444 bytes compilado. Su memoria fija de 17 páginas contiene una página de control y 16 FIFO de 64 KiB. El supervisor TypeScript conserva la propiedad exclusiva de esa memoria y coordina PID, cuotas, eventos y Workers. Los temporizadores dependen de la planificación del navegador.

El Worker recibe una copia del programa y la entrada. Reutiliza hasta cuatro módulos compilados de hasta 256 KiB cada uno, comprobando igualdad de bytes. Solo conserva módulos compilados, crea una instancia y descriptores nuevos por tarea y transfiere las salidas al supervisor. Una cancelación, un timeout o un fallo descarta el Worker.

El volumen usa un mapa transaccional y búferes de archivo inmutables. Cada guardado OPFS alterna entre dos imágenes completas con firma de formato, suma SHA-256, longitud de cabecera, manifiesto JSON y contenido binario. Un bloqueo por nombre serializa la comprobación de revisión y la publicación mediante createWritable. Al abrir, se selecciona la revisión válida más reciente. La verificación detecta daños accidentales. No autentica al escritor.

## ABI

- Filtro Cord v1. Exporta memory y filter(i32) → i32. Lee desde la dirección cero y devuelve la longitud escrita desde cero. upper transforma solo ASCII.
- WASI preview1 parcial. Exporta memory y _start. Importaciones fd_read, fd_write, fd_close, fd_seek, fd_tell, args_get, args_sizes_get, environ_get, environ_sizes_get, random_get, clock_time_get, proc_exit, fd_prestat_get, fd_prestat_dir_name, fd_fdstat_get, fd_filestat_get, path_open, path_filestat_get y fd_readdir.
- Los descriptores 0, 1 y 2 corresponden a stdin, stdout y stderr. Los números 3 a 34 pueden recibir copias de archivos de solo lectura por un total de 1 MiB. No se heredan variables del sistema. Máximo 256 argumentos y 256 variables, con 16384 unidades UTF-16 combinadas contando terminadores.
- WABT compila y valida kernel.wat, upper.wat y echo.wat durante el build. El runtime no necesita WABT.

## Pruebas y rendimiento

bun test compila las fuentes y prueba el núcleo, el supervisor, la cola, el volumen y las funciones WASI. tests/browser.html ejecuta los casos compartidos de integración y verifica reapertura binaria y conflicto entre dos instancias OPFS. Utiliza un nombre temporal y borra el archivo de prueba al terminar.

bun run bench compara dos configuraciones secuenciales del mismo filtro ASCII de tres bytes con cinco ejecuciones de calentamiento y cien muestras por configuración. Mide desde el inicio del supervisor tras reservar el puesto hasta recoger el resultado, sin incluir el arranque del kernel. Una corrida de referencia de la versión 0.2 en Linux con Bun 1.5.0 dio los siguientes resultados.

| Workers ociosos permitidos | Mediana | p95 |
|---|---:|---:|
| 0 | 3,48 ms | 4,63 ms |
| 2 | 0,80 ms | 1,10 ms |

El resultado depende del equipo y de la carga. No mide rendimiento frente a WebContainer, proyectos completos ni costes de almacenamiento.

## Límites actuales

- IPC usa SharedArrayBuffer. El Worker puede esperar con Atomics.wait. El hilo principal permanece disponible. Cada llamada a write se confirma al consumir el bloque. El canal dura hasta EOF, señal o timeout. La salida total continúa acotada.
- Las señales finalizan el Worker. Todavía no hay manejadores de señales dentro del invitado, suspensión ni pseudoterminal.
- WASI solo abre archivos directos de los directorios concedidos, en modo lectura. Las mutaciones se realizan con la API transaccional del host. No se implementa WASI completo.
- Las reservas cubren procesos, máximos de memoria lineal y bytes de salida. No contabilizan CPU, pila, tablas, código JIT ni toda la memoria del navegador. Usa módulos de confianza.
- La comprobación de dos imágenes completas y el guardado consumen memoria temporal proporcional al tamaño del volumen. Para cargas grandes conviene medir un registro incremental.
- La integración se ha probado en Chromium y Bun. Quedan por verificar Firefox y WebKit. La red virtual y la compatibilidad Node.js o Bun dentro del invitado quedan fuera de esta versión.
