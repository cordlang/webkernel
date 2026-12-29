# Arquitectura y validación

## Fronteras

El núcleo de control en WAT ocupa 444 bytes compilado. Su memoria fija de 17 páginas contiene una página de control y 16 FIFO de 64 KiB. El supervisor TypeScript conserva el control de PID, cuotas, eventos y Workers. Los procesos invitados corren en Workers con memoria Wasm acotada; el hilo de UI no espera en lecturas de IPC.

Cada ejecución recibe una instancia y una tabla WASI nuevas. El pool puede guardar Workers saludables y reutiliza hasta cuatro módulos compilados de 256 KiB o menos, verificando sus bytes. La caché conserva código compilado, nunca memoria, globals, descriptores ni estado del invitado. Cancelación, timeout y fallos descartan el Worker.

La cola admite prioridades, FIFO en empate, deadline y adelantamientos limitados. Puede usar memoria libre para tareas pequeñas sin dejar indefinidamente esperando a una carga grande. El scheduler no interrumpe una tarea Wasm que ya está ejecutándose; el timeout termina su Worker.

El volumen mantiene un árbol transaccional en memoria con archivos, directorios y enlaces simbólicos. Antes de confirmar cambios WASI, el supervisor comprueba la versión, la concesión y que ningún enlace atraviese la raíz. OPFS usa dos imágenes alternas con cabecera, revisión, suma SHA-256, manifiesto y carga binaria. El lector conserva la compatibilidad con el formato anterior. El hash detecta corrupción accidental, no autentica el escritor.

`kernel.http()` es una capacidad aparte. Filtra origen exacto, método, duración, concurrencia y bytes; usa credenciales omitidas y no sigue redirecciones. Los controles de CORS y mixed content siguen perteneciendo al navegador.

## ABI y límites

- Filtro Cord v1: `memory` y `filter(i32) -> i32`; `upper` convierte ASCII.
- WASI Preview 1: subconjunto de 37 funciones enumeradas en [wasi.md](wasi.md). No se inyectan funciones de red, memoria compartida ni APIs del host.
- `kernel.runner()` fija los programas, grupo, permisos y funciones importables de una herramienta para agentes. `revoke()` cancela y libera sus trabajos.
- `pipeline()` conecta filtros por la salida capturada de cada etapa. `stream()` conserva backpressure entre bloques. La cadena es secuencial, no una topología de procesos concurrentes con pipes POSIX.
- El límite por tarea cubre páginas de memoria lineal, bytes de entrada/salida y recursos declarados de tabla. No cuenta instrucciones, pila nativa, código JIT ni todas las reservas del navegador. Ejecuta módulos de confianza y configura presupuestos según el origen.
- La red se ofrece por HTTP de alto nivel. No hay DNS configurable ni TCP/UDP/WASI sockets dentro del invitado.

## Pruebas

`bun run verify` comprueba los tipos estrictos y ejecuta los tests del supervisor, recursos, capacidades, scheduler, WASI, volumen, checkpoint y HTTP. `bun run build` valida WAT y genera JS/Wasm. `bun run test:c` comprueba interoperabilidad C con Zig 0.13.0. `tests/browser.html` prueba Chromium, IPC, transacciones y recuperación OPFS; se requiere aislamiento de origen para IPC bloqueante.

`bun run bench` mide cien ejecuciones de un filtro de tres bytes tras cinco calentamientos, con el pool desactivado y con dos Workers. Corrida local con Bun 1.5.0:

| Pool |     p50 |      p95 | Workers creados | Reutilizados |
| ---: | ------: | -------: | --------------: | -----------: |
|    0 | 5,01 ms | 12,12 ms |             105 |            0 |
|    2 | 1,11 ms |  1,61 ms |               1 |          104 |

El elapsed mide desde la admisión hasta recoger el resultado, con el contexto de un filtro mínimo. La medición depende del host y no se compara con WebContainer ni representa proyectos completos.

`bun run bench:queue` mide una contención artificial con dos puestos y cuatro páginas. Un proceso interactivo reserva tres páginas, una carga grande espera cuatro y cuatro filtros pequeños usan la capacidad residual. En esta corrida los cuatro filtros terminaron antes de liberar el proceso; latencias de 6,88 a 10,44 ms. Sirve para comprobar que la política aprovecha capacidad, no para estimar una carga de producción.

## Alcance antes de la terminal

El kernel v1.0 cubre ejecución y límites Wasm, transacciones, volumen persistente, capacidades para agentes, pipelines secuenciales y acceso HTTP autorizado. No implementa un sistema Unix, señales entregadas al invitado, suspensión/reanudación, árbol padre-hijo, PTY, terminal, sockets, compatibilidad Node.js/Bun dentro de Wasm ni toda la especificación WASI. Firefox y WebKit aún necesitan una pasada de validación. La terminal podrá construirse sobre estas interfaces sin convertirlas en una API de shell.
