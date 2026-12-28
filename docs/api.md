# API del kernel

## Procesos

`Kernel.boot({ poolSize: 2 })` crea un volumen independiente. poolSize limita los Workers ociosos entre 0 y 16. Cada tarea recibe una instancia Wasm nueva.

- `spawn(bytes, options)` devuelve un objeto con pid, done y kill(). Lanza EAGAIN si los 16 puestos están ocupados.
- `await run(bytes, options)` espera un puesto en orden FIFO. Admite hasta 64 solicitudes pendientes con un presupuesto conjunto de 16 MiB para binarios y entradas. Al saturarse rechaza con EAGAIN. Copia la entrada al solicitar el turno y lee los archivos al iniciar el proceso. El timeout empieza al recibir un puesto.
- `ps()` lista PID activos. `stats()` devuelve created, reused, idle, active y queued. Los eventos spawn y exit incluyen detail.pid.
- `kill(pid)` detiene el Worker. `close()` cancela la cola, termina los procesos y vacía el grupo de Workers. El volumen en memoria sigue disponible.
- `await job.done` devuelve pid, code, error, stdout, stderr y elapsed en ms. Los dos canales son Uint8Array. Código 124 para timeout, 126 para error del runtime y 137 para cancelación activa. Comprueba error porque un invitado puede devolver esos mismos códigos. Una tarea cancelada en cola rechaza con ECANCELED antes de obtener un PID.

```js
const controller = new AbortController()
const task = kernel.run(wasiBinary, {
  args: ['inspect', '--brief'],
  env: { LANG: 'es' },
  files: { 3: '/input' },
  stdin: 'datos',
  signal: controller.signal,
  timeout: 3000,
  limit: 65536,
  maxPages: 256
})
// Para cancelar desde otro manejador llama a controller.abort()
const result = await task
```

El binario puede ocupar hasta 8 MiB. Entrada de hasta 64 KiB y salida combinada de hasta 64 KiB. El tiempo por defecto es 3000 ms y el máximo 60000 ms. El límite de memoria lineal es de 256 páginas por defecto (16 MiB) y hasta 1024 páginas (64 MiB). El módulo debe declarar un máximo compatible. No se admiten memorias compartidas, múltiples, importadas o de 64 bits. Un módulo sin memoria puede ejecutar _start si no necesita intercambiar datos.

## Pipelines

`pipeline(paths, { stdin, out, ...options })` toma una copia de los ejecutables, conecta la salida de cada etapa con la siguiente y devuelve el último resultado o el primer fallo. Hasta 64 etapas. Usa spawn directamente. Publica out únicamente si ninguna etapa falla y la versión del volumen sigue igual.

```js
for await (const result of kernel.stream(['/bin/upper'], ['uno', 'dos'])) {
  if (result.code !== 0) break
  console.log(new TextDecoder().decode(result.stdout))
}
```

stream pide el siguiente bloque cuando el consumidor continúa la iteración. Cada bloque inicia procesos nuevos. Úsalo con filtros sin estado y bloques de hasta 64 KiB. No admite out ni mantiene un stdin interactivo.

## Volúmenes

`fs.apply(changes, expectedVersion)` publica un lote completo o lo descarta. Captura fs.version antes de leer, pásala como segundo argumento y reconcilia los cambios si recibes ESTALE. Rutas absolutas, 4096 entradas contando la raíz y 16 MiB de datos. fs.usedBytes indica el consumo de contenido.

```js
const version = kernel.fs.version
kernel.fs.apply([
  { op: 'write', path: '/log', data: 'inicio' },
  { op: 'append', path: '/log', data: ' completo' },
  { op: 'rename', path: '/log', to: '/registro' }
], version)
```

mkdir crea un directorio. remove elimina archivos o directorios vacíos. rename mueve subárboles sin sobrescribir. read entrega una copia, text decodifica UTF-8, stat indica tipo y tamaño, list devuelve rutas absolutas. snapshot y restore copian el volumen completo.

### Persistencia opcional

```js
const project = await Kernel.boot({ storage: 'workspace-1' })
project.fs.apply([{ op: 'write', path: '/nota', data: 'guardado' }])
const { revision, version } = await project.save()
project.close()
```

En el navegador, usa el mismo origen y nombre para reabrir. Nombres de 1 a 64 letras ASCII, números, guiones o guiones bajos. Se requieren OPFS y Web Locks. Sin storage el volumen es efímero. El guardado es explícito. Compara version con fs.version para saber si quedaron cambios locales posteriores. Si otra instancia guardó antes, save rechaza con ESTALE. Conserva tu snapshot, vuelve a abrir el volumen y concilia los cambios antes de volver a guardar. El navegador puede aplicar cuotas o borrar los datos del sitio.
