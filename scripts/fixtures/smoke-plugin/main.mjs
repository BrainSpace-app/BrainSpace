process.stdin.on('line', (line) => {
  const { id } = JSON.parse(line)
  process.stdout.write(`${JSON.stringify({ id, result: { handlers: [] } })}\n`)
})
