import { Kernel } from '../web/kernel.js'
const module = new Uint8Array(await Bun.file('web/upper.wasm').arrayBuffer())
for (const poolSize of [0, 2]) {
  const kernel = await Kernel.boot({ poolSize })
  const samples = []
  try {
    for (let i = 0; i < 105; i++) {
      const result = await kernel.spawn(module, { stdin: 'abc' }).done
      if (
        result.code !== 0 ||
        new TextDecoder().decode(result.stdout) !== 'ABC'
      )
        throw Error('Invalid output')
      if (i >= 5) samples.push(result.elapsed)
    }
    samples.sort((a, b) => a - b)
    console.log({
      poolSize,
      p50_ms: samples[49],
      p95_ms: samples[94],
      ...kernel.stats(),
    })
  } finally {
    kernel.close()
  }
}
