function pathOf(path) {
  if(typeof path!=='string'||!path.startsWith('/')||path.length>4096||path.includes('\0')) throw Error('EINVAL')
  const parts=[]
  for(const part of path.split('/')){
    if(part==='..') { if(!parts.pop()) throw Error('EACCES') }
    else if(part && part!=='.') parts.push(part)
  }
  return '/'+parts.join('/')
}
const parent=p=>p.slice(0,p.lastIndexOf('/'))||'/'
const bytes=s=>new TextEncoder().encode(s)
export class Volume {
  #tree=new Map([['/',null]])
  #version=0
  get version(){return this.#version}
  #entry(path){
    const value=this.#tree.get(pathOf(path))
    if(value===undefined) throw Error('ENOENT')
    return value
  }
  read(path){
    const data=this.#entry(path)
    if(!data) throw Error('EISDIR')
    return data.slice()
  }
  text(path){return new TextDecoder().decode(this.read(path))}
  list(path='/'){
    const p=pathOf(path)
    if(this.#entry(p)!==null) throw Error('ENOTDIR')
    return [...this.#tree.keys()].filter(k=>k!==p&&parent(k)===p).sort()
  }
  // Immutable file buffers make a shallow map copy sufficient for rollback.
  apply(changes,expected=this.version){
    if(expected!==this.version) throw Error('ESTALE')
    const next=new Map(this.#tree)
    for(const {op,path,data} of changes){
      const p=pathOf(path)
      if(p==='/') throw Error('EBUSY')
      if(next.get(parent(p))!==null) throw Error('ENOTDIR')
      switch(op){
        case 'mkdir':
          if(next.has(p)) throw Error('EEXIST')
          next.set(p,null)
          break
        case 'write': {
          if(next.get(p)===null) throw Error('EISDIR')
          const value=typeof data==='string'?bytes(data):data
          if(!(value instanceof Uint8Array)) throw Error('EINVAL')
          next.set(p,new Uint8Array(value))
          break
        }
        case 'remove':
          if(!next.has(p)) throw Error('ENOENT')
          if([...next.keys()].some(k=>parent(k)===p)) throw Error('ENOTEMPTY')
          next.delete(p)
          break
        default: throw Error('EINVAL')
      }
      if(next.size>4096) throw Error('ENOSPC')
    }
    let size=0
    for(const data of next.values()) size+=data?.length??0
    if(size>16*1024*1024) throw Error('ENOSPC')
    this.#tree=next
    return ++this.#version
  }
  snapshot(){return [...this.#tree].slice(1).map(([path,data])=>data?
    {op:'write',path,data:data.slice()}:{op:'mkdir',path})}
  restore(snapshot,expected=this.version){
    const fresh=new Volume()
    fresh.apply(snapshot)
    if(expected!==this.version) throw Error('ESTALE')
    this.#tree=fresh.#tree
    return ++this.#version
  }
}
