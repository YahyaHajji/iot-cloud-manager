import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

const sourceRoot = new URL('../src/', import.meta.url)
const checkedExtensions = new Set(['.js', '.jsx', '.ts', '.tsx', '.json', '.html', '.css'])
const suspiciousSequences = [
  ...[0x00a9, 0x00a0, 0x00a8, 0x00aa, 0x00b9, 0x00a7, 0x00b4]
    .map(codePoint => `${String.fromCodePoint(0x00c3)}${String.fromCodePoint(codePoint)}`),
  `${String.fromCodePoint(0x00c2)}${String.fromCodePoint(0x00a0)}`,
  `${String.fromCodePoint(0x00e2)}${String.fromCodePoint(0x20ac)}${String.fromCodePoint(0x2122)}`,
  String.fromCodePoint(0xfffd),
]

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const nested = await Promise.all(entries.map(async entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return checkedExtensions.has(entry.name.slice(entry.name.lastIndexOf('.'))) ? [path] : []
  }))
  return nested.flat()
}

test('frontend source and HTML stay valid UTF-8 with no mojibake or missing charset declaration', async () => {
  const files = await sourceFiles(fileURLToPath(sourceRoot))
  const htmlPath = fileURLToPath(new URL('../index.html', import.meta.url))
  files.push(htmlPath)
  assert.ok(files.length > 0)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (const file of files) {
    const bytes = await readFile(file)
    const text = decoder.decode(bytes)
    for (const sequence of suspiciousSequences) {
      assert.equal(text.includes(sequence), false, `${file} contains a suspicious encoding sequence`)
    }
    if (file === htmlPath) assert.match(text, /<meta\s+charset=["']UTF-8["']/i)
  }
})
