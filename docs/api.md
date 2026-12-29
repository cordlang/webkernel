# API del kernel

## Procesos

`Kernel.boot({ poolSize: 2 })` crea un volumen independiente. poolSize limita los Workers ociosos entre 0 y 16. Cada tarea recibe una instancia Wasm nueva.

- `spawn(bytes, options)` devuelve un objeto con pid, done y kill(). Lanza EAGAIN si los 16 puestos están ocupados.
- `await run(bytes, options)` usa el planificador. Admite hasta 64 solicitudes pendientes y un presupuesto estimado de 16 MiB para binarios, entradas y contexto de ejecución. Al saturarse rechaza con EAGAIN. Toma una copia de los archivos, permisos y entradas al solicitar el turno. El timeout empieza al recibir un puesto.
- `ps()` lista PID activos. `stats()` incluye contadores del pool, recursos reservados, cola, grupo activo y estado de recuperación. Los eventos spawn y exit incluyen detail.pid y el grupo.
- `kill(pid)` detiene el Worker. `close()` cancela la cola, termina los procesos y vacía el grupo de Workers. El volumen en memoria sigue disponible.
- `await job.done` devuelve pid, code, error, stdout, stderr, waitMs de espera y elapsed de ejecución en ms. Los dos canales son Uint8Array. Código 124 para timeout, 126 para error del runtime y 137 para cancelación activa. Comprueba error porque un invitado puede devolver esos mismos códigos. Una tarea cancelada en cola rechaza con ECANCELED antes de obtener un PID.

```js
const controller = new AbortController();
const task = kernel.run(wasiBinary, {
  args: ["inspect", "--brief"],
  env: { LANG: "es" },
  files: { 3: "/input" },
  stdin: "datos",
  signal: controller.signal,
  timeout: 3000,
  limit: 65536,
  maxPages: 256,
});
// Para cancelar desde otro manejador llama a controller.abort()
const result = await task;
```

El binario puede ocupar hasta 8 MiB. Entrada de hasta 64 KiB y salida combinada de hasta 64 KiB. El tiempo por defecto es 3000 ms y el máximo 60000 ms. El límite de memoria lineal es de 256 páginas por defecto (16 MiB) y hasta 1024 páginas (64 MiB). El módulo debe declarar un máximo compatible. No se admiten memorias compartidas, múltiples, importadas o de 64 bits. Un módulo sin memoria puede ejecutar _start si no necesita intercambiar datos.

## Planificación

`run` admite prioridad de 0 a 3. El valor predeterminado es 1 y el mayor tiene preferencia. En igualdad de condiciones se conserva el orden de llegada. Si una tarea no cabe, una posterior que quepa puede adelantarla. Después de cuatro adelantamientos la cola reserva el turno hasta que haya recursos. Las tareas de un grupo que ya ocupa su máximo no bloquean al resto.

```js
const k = await Kernel.boot({ limits: { processes: 4, perGroup: 2 } });
const result = await k.run(program, {
  group: 7,
  priority: 2,
  queueTimeout: 500,
  timeout: 2000,
});
console.log(result.waitMs, result.elapsed, k.stats().scheduler);
```

- queueTimeout admite 1 a 60000 ms. Omitirlo o usar 0 permite esperar sin plazo. Si vence en cola, la promesa rechaza con ETIMEDOUT sin asignar PID. El timeout de ejecución comienza al despachar y produce el código 124.
- perGroup limita procesos activos simultáneos del mismo grupo. Por defecto coincide con processes. Usa grupos explícitos distintos para separar cargas.
- stats().scheduler incluye bytes estimados en cola, oldestMs, expired, bypasses y dispatched. El último contador incluye solo los trabajos que pasaron por la cola.
- spawn es la vía de admisión inmediata. Respeta cuotas pero no entra en la cola ni queda sujeto a su orden. Una aplicación que necesite equidad debe usar run para las cargas que compiten. El planificador no interrumpe un proceso que ya esté ejecutándose.

## Cliente para agentes

El host elige los programas por nombre y conserva revoke. Entrega al agente únicamente client. El ejemplo usa el filtro upper, que no importa funciones WASI.

```js
const { client, revoke } = kernel.runner({
  programs: { upper: data },
  group: 81,
  maxPending: 4,
  allowImports: [],
  maxPages: 1,
  limit: 4096,
  queueTimeout: 1000,
  timeout: 1500,
});
try {
  const result = await client.run("upper", { stdin: "cord" });
  console.log(new TextDecoder().decode(result.stdout));
} finally {
  revoke();
}
```

El cliente admite stdin, args y signal. El host fija los programas, grupo, entorno, entradas de archivo, directorios, prioridades, cuotas y funciones importables. La política se copia al crear el cliente. El contenido de los archivos se captura al solicitar cada tarea. Usa como máximo 64 programas y 16 MiB de binarios. maxPending cuenta tareas activas y pendientes por cliente y vale 8 por defecto. revoke cancela las solicitudes del cliente, detiene sus procesos y rechaza peticiones posteriores con ECANCELED.

Cada llamada del cliente usa un Worker nuevo. Para run y spawn normales el host puede solicitar freshWorker. Es más costoso y evita reutilizar la caché. Sin allowImports, run y spawn aceptan las funciones [implementadas por el kernel](wasi.md). El cliente usa una lista vacía por defecto. maxTableElements limita la suma de los máximos declarados para las tablas de cada módulo, con un valor predeterminado de 65536.

Esta interfaz separa la autoridad sobre el kernel. No crea un entorno seguro para ejecutar JavaScript arbitrario en el mismo origen de la aplicación.

## HTTP por capacidad

`kernel.http(policy)` devuelve un cliente sin acceso a `Kernel`, al volumen ni a la red sin límites. Cada origen debe aparecer completo en `origins`, por ejemplo `https://api.example.com` o `http://127.0.0.1:8080`. No hay comodines. Cada cliente solo acepta GET, HEAD, POST, PUT, PATCH o DELETE y usa `credentials: 'omit'` y `redirect: 'error'`.

```js
const http = kernel.http({
  origins: ["https://api.example.com"],
  methods: ["GET", "POST"],
  maxRequestBytes: 1024 * 1024,
  maxResponseBytes: 4 * 1024 * 1024,
  timeout: 15000,
  concurrency: 4,
});
const response = await http.request("https://api.example.com/tasks", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ prompt: "..." }),
});
console.log(response.status, new TextDecoder().decode(response.body));
http.close();
```

Los valores predeterminados son 1 MiB de petición, 4 MiB de respuesta, 15 segundos y cuatro peticiones activas. Los máximos configurables son 16 MiB, 64 MiB, 60 segundos y 32 solicitudes. `close()` aborta el trabajo activo. `stats()` reporta las solicitudes en curso. El navegador sigue aplicando CORS, mixed content y sus propias cuotas; este módulo no crea sockets TCP, DNS ni una red WASI.

## Pipelines

`pipeline(paths, { stdin, out, ...options })` toma una copia de los ejecutables, conecta la salida de cada etapa con la siguiente y devuelve el último resultado o el primer fallo. Hasta 64 etapas. Cada etapa pasa por run y recibe su propio plazo. Las etapas solo pueden montar directorios sin permiso de escritura. Publica out únicamente si ninguna etapa falla y la versión del volumen sigue igual.

```js
for await (const result of kernel.stream(["/bin/upper"], ["uno", "dos"])) {
  if (result.code !== 0) break;
  console.log(new TextDecoder().decode(result.stdout));
}
```

stream pide el siguiente bloque cuando el consumidor continúa la iteración. Cada bloque inicia procesos nuevos. Úsalo con filtros sin estado y bloques de hasta 64 KiB. No admite out ni mantiene un stdin interactivo.

## Volúmenes

`fs.apply(changes, expectedVersion)` publica un lote completo o lo descarta. Captura fs.version antes de leer, pásala como segundo argumento y reconcilia los cambios si recibes ESTALE. Rutas absolutas, 4096 entradas contando la raíz y 16 MiB de datos. fs.usedBytes indica el consumo de contenido.

```js
const version = kernel.fs.version;
kernel.fs.apply(
  [
    { op: "write", path: "/log", data: "inicio" },
    { op: "append", path: "/log", data: " completo" },
    { op: "rename", path: "/log", to: "/registro" },
  ],
  version,
);
```

mkdir crea un directorio. remove elimina archivos o directorios vacíos. rename mueve subárboles sin sobrescribir. symlink crea un enlace simbólico; stat lo sigue, lstat describe el enlace y readlink devuelve su destino. Los ciclos fallan con ELOOP. read entrega una copia, text decodifica UTF-8 y list devuelve rutas absolutas. snapshot y restore copian el volumen completo. `watch(path, callback, { recursive })` entrega metadatos de cambios después de una publicación atómica y retorna una función para dejar de escuchar; restore genera `reset`. No expone bytes. El volumen admite 4096 entradas y 16 MiB de datos y destinos de enlaces.

### Persistencia opcional

```js
const project = await Kernel.boot({ storage: "workspace-1" });
project.fs.apply([{ op: "write", path: "/nota", data: "guardado" }]);
const { revision, version } = await project.save();
project.close();
```

En el navegador, usa el mismo origen y nombre para reabrir. Nombres de 1 a 64 letras ASCII, números, guiones o guiones bajos. Se requieren OPFS y Web Locks. El formato 2 guarda enlaces simbólicos y sigue leyendo imágenes del formato 1. Sin storage el volumen es efímero. El guardado es explícito. Compara version con fs.version para saber si quedaron cambios locales posteriores. Si otra instancia guardó antes, save rechaza con ESTALE. Conserva tu snapshot, vuelve a abrir el volumen y concilia los cambios antes de volver a guardar. El navegador puede aplicar cuotas o borrar los datos del sitio.

## IPC persistente

Con la demo en /web/, el siguiente comando Wasm mantiene la misma instancia entre lecturas. Para servirlo fuera del servidor de desarrollo habilita HTTPS y las cabeceras Cross-Origin-Opener-Policy con same-origin y Cross-Origin-Embedder-Policy con require-corp. Sin SharedArrayBuffer, ipc devuelve ENOTSUP. El modo por lotes sigue disponible.

```js
const { Kernel } = await import("./kernel.js");
const kernel = await Kernel.boot();
const echo = new Uint8Array(await (await fetch("./echo.wasm")).arrayBuffer());
const job = kernel.spawn(echo, { ipc: true, group: 42, timeout: 10000 });
const decode = new TextDecoder();
job.port.onData((data, fd) =>
  console.log(fd, decode.decode(data, { stream: true })),
);
await job.port.write("primera lectura\n");
await job.port.write("segunda lectura\n");
job.port.end();
console.log(await job.done);
kernel.close();
```

Usa spawn con un comando WASI y sin stdin inicial. Cada bloque admite hasta 64 KiB. Espera la promesa de write antes del siguiente envío o recibirás EAGAIN. end indica EOF después de consumir la última escritura. Escribir tras el cierre devuelve EPIPE. onData devuelve una función de desuscripción. El resultado final conserva stdout y stderr. El timeout abarca toda la sesión, incluidas esperas de entrada.

## Grupos y presupuestos

El grupo predeterminado es el PID. Usa un número positivo en group para compartirlo. members devuelve los PID activos del grupo. signal(pid, 'TERM') y signalGroup(group, 'INT') terminan procesos activos de inmediato. INT, TERM y KILL producen códigos 130, 143 y 137. Las tareas pendientes todavía no tienen PID y se cancelan con AbortSignal.

```js
const limited = await Kernel.boot({
  limits: { processes: 4, pages: 1024, output: 262144 },
});
console.log(limited.stats().resources);
```

Valores predeterminados de 16 procesos, 4096 páginas de 64 KiB y 1 MiB de salida. Cada tarea reserva maxPages y limit al iniciar, y libera ambas cantidades al terminar. EDQUOT indica una petición superior al presupuesto total. Si cabe pero faltan recursos libres, spawn devuelve EAGAIN y run espera en orden FIFO.

## Directorios y permisos

```js
kernel.fs.apply([{ op: "mkdir", path: "/work" }]);
const agent = kernel.fs.scope("/work", ["write", "list", "read"]);
agent.apply([{ op: "write", path: "file", data: "hola" }]);
const options = {
  directories: { 3: { path: "/work", rights: ["read", "list", "stat"] } },
};
```

Entrega al agente solo la fachada agent. Acepta rutas relativas y permisos independientes para read, stat, list, watch, mkdir, write, append, remove y rename. La raíz no se puede mover ni eliminar desde la fachada. Quien tenga acceso al kernel completo conserva control del volumen.

Para invitados WASI pasa options a spawn o run. Los descriptores 3 a 34 se comparten con files. Cada preapertura concede acceso a rutas anidadas dentro de su raíz. list enumera entradas directas, stat consulta metadatos y read abre archivos de lectura. write autoriza cambios existentes; añade create para crear archivos y directorios. symlink concede crear enlaces dentro de la raíz. Los enlaces que escapan de la raíz se rechazan tanto al preparar la tarea como al confirmar cambios. Si dos montajes se solapan y uno permite escritura, la solicitud falla con EINVAL. El presupuesto conjunto de copias y nombres es de 1 MiB.

## Recuperación

save alterna dos revisiones. La primera escritura crea una copia y la segunda permite recuperar la anterior. Si una está dañada, boot usa la válida y stats().recovered informa del incidente al montar. Revisa los archivos y guarda para regenerar la copia dañada. Si ambas fallan, boot devuelve EIO sin reinicializar el volumen. La imagen de 0.2 se puede leer en el primer archivo, aunque carece de suma de verificación. Evita abrir el mismo volumen con versiones diferentes a la vez.
