import {parentPort,workerData} from 'node:worker_threads'
globalThis.self=globalThis
globalThis.postMessage=data=>parentPort.postMessage(data)
await import(workerData)
parentPort.on('message',data=>self.onmessage({data}))
