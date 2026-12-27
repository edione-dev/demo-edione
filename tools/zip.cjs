// Reads zip files (stored or deflated, no zip64), for tools/unece.cjs and tools/p1.cjs. Needs only Node.
"use strict"
const path = require("path")
const zlib = require("zlib")

// → Map: file name without folders → its bytes
function unzip(buf, what) {
  let end = buf.length - 22
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error(`${what} isn't a zip file`)
  const files = new Map()
  let at = buf.readUInt32LE(end + 16)
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error(`${what} is damaged`)
    const method = buf.readUInt16LE(at + 10)
    const size = buf.readUInt32LE(at + 20)
    const nameLength = buf.readUInt16LE(at + 28)
    const name = buf.toString("latin1", at + 46, at + 46 + nameLength)
    const local = buf.readUInt32LE(at + 42)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    if (method === 0) files.set(path.posix.basename(name), data)
    else if (method === 8) files.set(path.posix.basename(name), zlib.inflateRawSync(data))
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  return files
}

module.exports = { unzip }
