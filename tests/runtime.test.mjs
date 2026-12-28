import {Worker} from 'node:worker_threads'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {exercise} from './exercise.js'

globalThis.fetch=async url=>new Response(await readFile(url))
globalThis.Worker=class extends Worker {
  constructor(url){
    super(new URL('./worker.js',import.meta.url),{workerData:url.href})
    this.on('message',data=>this.onmessage({data}))
    this.on('error',e=>this.onerror(e))
  }
}
test('end-to-end supervisor with real workers',async()=>console.log(await exercise()))
