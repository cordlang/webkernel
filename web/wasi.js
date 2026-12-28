// WASI preview1 subset for non-interactive byte streams.
export function streams(input, emit) {
  let memory, cursor=0
  const exit=Symbol('exit')
  let status=0
  function transfer(read,fd,iov,count,result) {
    if(read ? fd!==0 : fd!==1&&fd!==2) return 8
    const view=new DataView(memory.buffer)
    let total=0
    for(let i=0;i<count;i++){
      const ptr=view.getUint32(iov+i*8,true)
      const size=view.getUint32(iov+i*8+4,true)
      const buffer=new Uint8Array(memory.buffer,ptr,size)
      if(read){
        const chunk=input.subarray(cursor,cursor+size)
        buffer.set(chunk)
        cursor+=chunk.length
        total+=chunk.length
        if(chunk.length<size) break
      }else{
        emit(fd,buffer)
        total+=size
      }
    }
    view.setUint32(result,total,true)
    return 0
  }
  return {
    imports:{
      fd_read:(...args)=>transfer(true,...args),
      fd_write:(...args)=>transfer(false,...args),
      proc_exit(code){status=code; throw exit}
    },
    start(exports){
      memory=exports.memory
      try {exports._start()} catch(e){if(e!==exit) throw e}
      return status
    }
  }
}
