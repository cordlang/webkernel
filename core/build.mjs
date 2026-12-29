import wabt from 'wabt'
const assembler = await wabt()
for (const name of ['kernel', 'upper', 'echo', 'copy']) {
  const path = 'core/' + name + '.wat'
  const module = assembler.parseWat(path, await Bun.file(path).text())
  try {
    module.resolveNames()
    module.validate()
    const { buffer } = module.toBinary({})
    new WebAssembly.Module(buffer)
    await Bun.write('web/' + name + '.wasm', buffer)
    console.log(name, buffer.length, 'bytes')
  } finally {
    module.destroy()
  }
}

// Keep module URLs stable for the browser and Bun Workers.
const transpiler = new Bun.Transpiler({ loader: 'ts', target: 'browser' })
for await (const file of new Bun.Glob('**/*.ts').scan('src')) {
  const code = transpiler.transformSync(await Bun.file('src/' + file).text())
  await Bun.write('web/' + file.replace(/\.ts$/, '.js'), code)
}
