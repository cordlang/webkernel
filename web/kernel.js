import {Volume} from './fs.js'

const empty=()=>new Uint8Array()
const asBytes=x=>typeof x==='string'?new TextEncoder().encode(x):x
export class Kernel extends EventTarget {
  fs=new Volume()
  #core
  #active=new Map()
  #pid=0

  static async boot(){
    const response=await fetch(new URL('./kernel.wasm',import.meta.url))
    if(!response.ok) throw Error('Run node core/build.mjs first')
    const {instance}=await WebAssembly.instantiate(await response.arrayBuffer())
    const kernel=new Kernel()
    kernel.#core=instance.exports
    return kernel
  }
  ps(){return [...this.#active.keys()]}
  kill(pid){return this.#active.get(pid)?.({code:137,error:'ECANCELED'})??false}
  close(){for(const pid of this.ps()) this.kill(pid)}

  spawn(module,{stdin='',timeout=3000,limit=65536}={}){
    const input=asBytes(stdin)
    if(!(module instanceof Uint8Array)||!(input instanceof Uint8Array)) throw Error('EINVAL')
    if(!Number.isInteger(timeout)||timeout<1||timeout>60000||
       !Number.isInteger(limit)||limit<0||limit>65536) throw Error('EINVAL')
    if(input.length>65536||module.length>8388608) throw Error('EFBIG')
    const core=this.#core
    if(this.#pid===0xffffffff) throw Error('EOVERFLOW')
    const pid=++this.#pid
    let slot=0
    while(slot<16&&!core.claim(slot,pid,limit)) slot++
    if(slot===16) throw Error('EAGAIN')

    let resolve,worker,timer
    const done=new Promise(r=>{resolve=r})
    const started=performance.now()
    const finish=({code,error,stdout=empty(),stderr=empty()})=>{
      if(!this.#active.delete(pid)) return false
      clearTimeout(timer)
      worker?.terminate()
      const addr=core.reserve(slot,pid,stdout.length+stderr.length)
      if(!addr){
        code=126
        error='EFBIG'
        stdout=stderr=empty()
      }else{
        const fifo=new Uint8Array(core.memory.buffer,addr,stdout.length+stderr.length)
        fifo.set(stdout)
        fifo.set(stderr,stdout.length)
        stdout=fifo.slice(0,stdout.length)
        stderr=fifo.slice(stdout.length)
        core.consume(slot,pid,fifo.length)
      }
      core.release(slot,pid)
      const elapsed=performance.now()-started
      resolve({pid,code,error,stdout,stderr,elapsed})
      this.dispatchEvent(new CustomEvent('exit',{detail:{pid,code,error,elapsed}}))
      return true
    }
    this.#active.set(pid,finish)
    try {
      worker=new Worker(new URL('./guest.js',import.meta.url),{type:'module'})
      worker.onmessage=e=>finish(e.data)
      worker.onerror=()=>finish({code:126,error:'EWORKER'})
      timer=setTimeout(()=>finish({code:124,error:'ETIMEDOUT'}),timeout)
      worker.postMessage({module,input,limit})
      this.dispatchEvent(new CustomEvent('spawn',{detail:{pid}}))
    } catch(e){finish({code:126,error:e.message})}
    return {pid,done,kill:()=>this.kill(pid)}
  }

  async pipeline(paths,{stdin='',out,...options}={}){
    const version=this.fs.version
    if(!paths.length) throw Error('EINVAL')
    const modules=paths.map(p=>this.fs.read(p))
    let result
    for(const module of modules){
      result=await this.spawn(module,{...options,stdin}).done
      if(result.code!==0) return result
      stdin=result.stdout
    }
    if(out) this.fs.apply([{op:'write',path:out,data:stdin}],version)
    return result
  }
}
