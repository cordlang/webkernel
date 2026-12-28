# Cord WebKernel

Núcleo experimental para ejecutar herramientas WebAssembly en el navegador. Una terminal y un agente pueden compartir la misma API de procesos y archivos. La primera versión funciona en memoria y se orienta a tareas por lotes.

## Probar

Desde la raíz, con Node 24 y Python 3. Sin dependencias de npm.

```sh
npm test
python -m http.server 8080 --bind 127.0.0.1
```

En Windows también puedes usar `py -m http.server 8080 --bind 127.0.0.1`. Abre [la demo](http://127.0.0.1:8080/web/) y [las pruebas de integración](http://127.0.0.1:8080/tests/browser.html). Para compilar solamente usa `npm run build`. Los binarios se generan en web/. Sirve esa carpeta por HTTP con módulos JS y Workers habilitados.

## Ejecutar una tarea desde un agente

Ejemplo dentro de un módulo JS en web/. Cada llamada a boot crea un entorno independiente.

```js
import { Kernel } from './kernel.js'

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
```

Para cancelar individualmente usa `const job = kernel.spawn(data, { stdin: 'abc' })`, `job.kill()` y `await job.done`. Consulta `kernel.ps()` o escucha los eventos spawn y exit. Cada resultado incluye pid, code, error, stdout, stderr y elapsed en ms. Los canales son Uint8Array. Un límite de tiempo devuelve 124, un fallo del runtime 126 y una cancelación 137. Un programa también puede devolver esos códigos. Consulta error para distinguirlos.

## Diseño

| Módulo | Responsabilidad |
| --- | --- |
| [kernel.wat](core/kernel.wat) | Tabla de procesos, control de propiedad por PID, cuotas y FIFO |
| [kernel.js](web/kernel.js) | Ciclo de vida, eventos, cancelación y encadenamiento |
| [guest.js](web/guest.js) | Instancia Wasm independiente por Worker |
| [wasi.js](web/wasi.js) | fd_read, fd_write y proc_exit de WASI preview1 |
| [fs.js](web/fs.js) | Volumen binario, directorios, transacciones y snapshots |
| [upper.wat](core/upper.wat) | Programa de ejemplo para la ABI de filtros |
| [build.mjs](core/build.mjs) | Ensamblador limitado a la sintaxis de estos dos módulos |
| [exercise.js](tests/exercise.js) | Casos compartidos por navegador y Node |

El núcleo está escrito directamente en WAT. Su memoria fija de 17 páginas incluye una página de control y 16 búferes de 64 KiB. El supervisor es el único escritor. Los invitados reciben una copia de la entrada y devuelven el resultado al finalizar. La memoria del invitado queda separada. El navegador planifica los Workers.

### Contratos y límites

- Un filtro exporta memory y filter(i32) → i32. Lee desde la dirección cero, recibe la longitud y devuelve la longitud escrita desde cero. El ejemplo transforma solo ASCII.
- Los comandos WASI deben exportar memory y _start. Solo se admiten stdin, stdout, stderr y salida de proceso. No hay argumentos, reloj, red ni archivos abiertos por el invitado.
- Hasta 16 procesos activos. EAGAIN indica saturación. Binario máximo de 8 MiB, entrada de 64 KiB, salida combinada de hasta 64 KiB. Tiempo predeterminado de 3 s por etapa, máximo 60 s. Los temporizadores dependen del navegador.
- pipeline ejecuta etapas secuenciales, entrega stdout a la siguiente y devuelve el último resultado o el primer fallo. Solo publica out si todas terminan con éxito y la versión del volumen sigue igual. No hay streaming.
- El volumen admite 4096 entradas incluida la raíz y 16 MiB de contenido. Usa rutas absolutas. apply acepta mkdir, write y remove de archivos o directorios vacíos. Una operación fallida descarta el lote. Para editar en paralelo captura fs.version antes de leer y pásala como segundo argumento de apply. Si recibes ESTALE vuelve a leer y concilia los cambios. snapshot y restore copian el volumen completo. Recargar la página elimina los datos.
- Usa módulos de confianza. El supervisor no impone un máximo a la memoria lineal del invitado ni controla todo el consumo de CPU. Los clientes JS con acceso al kernel comparten autoridad sobre el volumen.

## Rendimiento y próximos hitos

La prueba mide 20 ejecuciones del filtro tras el calentamiento. Incluye crear el Worker, instanciar Wasm y recoger la salida. Compara p50 y p95 en el mismo navegador y equipo. También habrá que medir arranque en frío, memoria máxima y transferencia de archivos antes de comparar con WebContainer.

1. Añadir presupuestos de memoria para invitados, descriptores por proceso y permisos de ruta para agentes.
2. Incorporar persistencia OPFS y recuperación tras interrupciones.
3. Implementar canales con contrapresión, señales y pseudoterminal para una shell interactiva.
4. Evaluar caché de módulos y reutilización de Workers con pruebas de aislamiento y latencia.
5. Desarrollar la capa de compatibilidad para Node.js, paquetes y servidores locales. Todavía no se pueden ejecutar proyectos npm dentro del kernel.
