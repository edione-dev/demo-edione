// Downloads a release of PocketOne (P1) from GitHub, checks it against the release's checksums and unpacks the program.
// For tools/setup.cjs (the version in the file P1_VERSION) and tests/p1.cjs (any version). Needs only Node.
"use strict"
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const { unzip } = require("./zip.cjs")

const REPO = "pocketonehq/pocketone"
const tested = () => fs.readFileSync(path.join(__dirname, "..", "P1_VERSION"), "utf8").trim()

async function get(url, headers) {
  const r = await fetch(url, { headers: Object.assign({ "User-Agent": "node" }, headers), signal: AbortSignal.timeout(180e3) })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

// the newest release, prereleases too (GitHub's own "latest" leaves them out)
async function latest() {
  const token = process.env.GITHUB_TOKEN // only to have a higher rate limit in GitHub Actions
  const list = JSON.parse(await get(`https://api.github.com/repos/${REPO}/releases?per_page=10`, token ? { Authorization: "Bearer " + token } : {}))
  const r = list.find((x) => !x.draft)
  if (!r) throw new Error("no PocketOne release found")
  return r.tag_name.replace(/^v/, "")
}

// → the path of the program, in <dir>/<version>/ (downloaded once)
async function download(version, dir) {
  if (!/^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i.test(version)) throw new Error("Not a version: " + version)
  const exe = process.platform === "win32" ? "pocketone.exe" : "pocketone"
  const file = path.join(dir, version, exe)
  if (fs.existsSync(file)) return file
  const os = { darwin: "darwin", linux: "linux", win32: "windows" }[process.platform]
  const arch = { x64: "amd64", arm64: "arm64", arm: "armv7", ppc64: "ppc64le", s390x: "s390x" }[process.arch]
  if (!os || !arch) throw new Error(`No PocketOne download for ${process.platform} ${process.arch}`)
  const zip = `pocketone_${version}_${os}_${arch}.zip`
  const base = `https://github.com/${REPO}/releases/download/v${version}/`
  const [data, sums] = await Promise.all([get(base + zip), get(base + "checksums.txt")])
  const line = sums.toString("utf8").split("\n").map((l) => l.trim().split(/\s+/)).find((l) => l[1] === zip)
  if (!line || line[0] !== crypto.createHash("sha256").update(data).digest("hex")) throw new Error(`${zip}: the checksum is wrong, not installed`)
  const program = unzip(data, zip).get(exe)
  if (!program) throw new Error(`${zip}: no ${exe} in it`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file + ".part", program, { mode: 0o755 })
  fs.renameSync(file + ".part", file)
  return file
}

module.exports = { tested, latest, download }
