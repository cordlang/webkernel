# Arquitectura y validación

## Fronteras

El módulo kernel.wat ocupa 444 bytes compilado. Su memoria fija de 17 páginas contiene una página de control y 16 FIFO de 64 KiB. El supervisor TypeScript conserva la propiedad exclusiva de esa memoria y coordina PID, cuotas, eventos y Workers. Los temporizadores dependen de la planificación del navegador.

El Worker recibe una copia del programa y la entrada. Reutiliza hasta cuatro módulos compilados de hasta 256 KiB cada uno, comprobando igualdad de bytes. Solo conserva módulos compilados, crea una instancia y descriptores nuevos por tarea y transfiere las salidas al supervisor. Una cancelación, un timeout o un fallo descarta el Worker.

El volumen usa un mapa transaccional y búferes de archivo inmutables. Cada guardado OPFS alterna entre dos imágenes completas con firma de formato, suma SHA-256, longitud de cabecera, manifiesto JSON y contenido binario. Un bloqueo por nombre serializa la comprobación de revisión y la publicación mediante createWritable. Al abrir, se selecciona la revisión válida más reciente. La verificación detecta daños accidentales. No autentica al escritor.

## ABI

- Filtro Cord v1. Exporta memory y filter(i32) → i32. Lee desde la dirección cero y devuelve la longitud escrita desde cero. upper transforma solo ASCII.
- [WASI Preview 1](wasi.md) admite comandos con _start y memoria exportada. El supervisor prepara los permisos y los datos. El Worker materializa una tabla de descriptores independiente por instancia y acumula las escrituras hasta que termina el programa. El supervisor comprueba los permisos y la versión del volumen antes de publicar los cambios.
- Los descriptores 0, 1 y 2 corresponden a stdin, stdout y stderr. Los números 3 a 34 pueden recibir copias de archivos de solo lectura por un total de 1 MiB. No se heredan variables del sistema. Máximo 256 argumentos y 256 variables, con 16384 unidades UTF-16 combinadas contando terminadores.
- WABT compila y valida kernel.wat, upper.wat, echo.wat y copy.wat durante el build. El runtime no necesita WABT.

## Pruebas y rendimiento

bun test compila las fuentes y prueba el núcleo, el supervisor, la cola, el volumen y las funciones WASI. tests/browser.html ejecuta los casos de procesos e IPC, copia por WASI, cuota, cancelación y conflicto. También comprueba recuperación y detección de daños en OPFS. Utiliza un nombre temporal y borra el archivo de prueba al terminar.

### Contención de recursos

`bun run bench:queue` configura dos puestos y cuatro páginas. Un comando echo interactivo ocupa tres páginas durante 150 ms. A continuación se encolan un proceso que requiere cuatro y cuatro filtros que requieren una página cada uno. El script comprueba la salida y mide la terminación de los filtros desde su envío.

| Versión | Filtros terminados antes de liberar echo | Latencia de los filtros |
|---|---:|---:|
| 0.3 con FIFO, una ejecución | 0 de 4 | 154,46 a 157,42 ms |
| 0.4 con adelantamientos limitados, tres ejecuciones | 4 de 4 en cada ejecución | 6,12 a 11,05 ms |

Mediciones locales en Linux con Bun 1.5.0. El bloqueo de 150 ms es artificial. La mejora refleja tiempo de espera evitado cuando queda capacidad libre. No permite inferir una mejora general de cómputo ni una comparación con WebContainer.

`bun run bench` mide por separado cinco calentamientos y cien ejecuciones de un filtro de tres bytes con y sin reutilización de Workers. Mide elapsed, sin incluir espera de cola ni arranque del kernel.

## Límites actuales

- IPC usa SharedArrayBuffer. El Worker puede esperar con Atomics.wait. El hilo principal permanece disponible. Cada llamada a write se confirma al consumir el bloque. El canal dura hasta EOF, señal o timeout. La salida total continúa acotada.
- Las señales finalizan el Worker. Todavía no hay manejadores de señales dentro del invitado, suspensión ni pseudoterminal.
- WASI solo abre archivos directos de los directorios concedidos. No hay compatibilidad completa con Preview 1 ni soporte de componentes Preview 2.
- Las reservas cubren procesos, máximos de memoria lineal y bytes de salida. Cada módulo tiene además un límite de elementos de tabla. No se contabilizan instrucciones de CPU, pila, código JIT ni toda la memoria del navegador. Usa módulos de confianza.
- La comprobación de dos imágenes completas y el guardado consumen memoria temporal proporcional al tamaño del volumen. Para cargas grandes conviene medir un registro incremental.
- La integración se ha probado en Chromium y Bun. Quedan por verificar Firefox y WebKit. La red virtual y la compatibilidad Node.js o Bun dentro del invitado quedan fuera de esta versión.
