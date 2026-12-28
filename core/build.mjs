// Minimal assembler for the flat i32 WAT subset used by this kernel.
// No toolchain download. Standard wat2wasm can also compile the sources.
import { readFileSync, writeFileSync } from 'node:fs'
function leb(n, signed = false) {
  const out = []
  while (true) {
    const b = n & 127
    n >>= 7
    if (n === (signed && b & 64 ? -1 : 0)) return [...out, b]
    out.push(b | 128)
  }
}
const vec = (xs) => [...leb(xs.length), ...xs.flat()]
const str = (s) => vec([...new TextEncoder().encode(s)])
const section = (id, bytes) => [id, ...vec(bytes)]
const ops = {
  if: 4,
  else: 5,
  end: 11,
  return: 15,
  drop: 26,
  'local.get': 32,
  'local.set': 33,
  'local.tee': 34,
  loop: 3,
  br: 12,
  br_if: 13,
  'i32.load8_u': 45,
  'i32.store8': 58,
  'i32.load': 40,
  'i32.store': 54,
  'i32.const': 65,
  'i32.eqz': 69,
  'i32.eq': 70,
  'i32.ne': 71,
  'i32.lt_u': 73,
  'i32.gt_u': 75,
  'i32.add': 106,
  'i32.sub': 107,
  'i32.mul': 108,
  'i32.and': 113,
  'memory.copy': 252,
}
function assemble(source) {
  const tokens = source.replace(/;;.*/g, '').match(/\(|\)|[^\s()]+/g)
  let pos = 0
  function parse() {
    const t = tokens[pos++]
    if (!t) throw Error('Unexpected EOF')
    if (t !== '(') return t
    const list = []
    while (tokens[pos] !== ')') list.push(parse())
    pos++
    return list
  }
  const [module, mem, ...functions] = parse()
  if (module !== 'module' || mem[0] !== 'memory' || pos !== tokens.length)
    throw Error('Invalid module')
  const types = [],
    exports = [[...str('memory'), 2, 0]],
    bodies = []
  for (const [kind, exp, ...code] of functions) {
    if (kind !== 'func' || exp[0] !== 'export') throw Error(kind)
    const count = (name) =>
      code[0]?.[0] === name ? code.shift().length - 1 : 0
    const ints = (n) => vec(Array(n).fill(127))
    types.push([96, ...ints(count('param')), ...ints(count('result'))])
    exports.push([...str(JSON.parse(exp[1])), 0, ...leb(bodies.length)])
    const locals = count('local')
    const body = locals ? [1, ...leb(locals), 127] : [0]
    for (let i = 0; i < code.length; i++) {
      const op = ops[code[i]]
      if (op === undefined) throw Error(code[i])
      body.push(op)
      if (op === 45 || op === 58) body.push(0, 0)
      if (op === 3 || op === 4) body.push(64)
      if (op === 40 || op === 54) body.push(2, 0)
      if (op === 252) body.push(10, 0, 0)
      if (op === 12 || op === 13 || op === 65 || (op >= 32 && op <= 34)) {
        const n = Number(code[++i])
        if (!Number.isInteger(n) || n < 0 || n > 2147483647)
          throw Error(code[i])
        body.push(...leb(n, op === 65))
      }
    }
    bodies.push(vec([...body, 11]))
  }
  return new Uint8Array([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    ...section(1, vec(types)),
    ...section(3, vec(types.map((_, i) => leb(i)))),
    ...section(5, [1, 1, ...leb(+mem[2]), ...leb(+mem[3])]),
    ...section(7, vec(exports)),
    ...section(10, vec(bodies)),
  ])
}
for (const name of ['kernel', 'upper']) {
  const bytes = assemble(readFileSync('core/' + name + '.wat', 'utf8'))
  new WebAssembly.Module(bytes)
  writeFileSync('web/' + name + '.wasm', bytes)
  console.log(name, bytes.length, 'bytes')
}
