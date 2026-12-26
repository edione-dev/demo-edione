// Decrypting AS2 messages with the Rust program pb_hooks/as2.pb.wasm (openMessage), run as P1 runs it: WASI, the
// function as argument, input on stdin.
//   node tests/as2-decrypt.cjs [other.wasm]        (needs openssl 3 or later with `cms`)
// 1. messages made by openssl: AES-CBC and AES-GCM, both RSA key transports, signed inside, damaged ones;
// 2. AuthEnvelopedData built here, for what openssl doesn't write: authenticated attributes, short tags, bad parameters.
// The keys are made for each run and thrown away.
const fs = require("fs")
const os = require("os")
const path = require("path")
const crypto = require("crypto")
const { WASI } = require("node:wasi")
const { execFileSync } = require("child_process")

const wasmFile = process.argv[2] || path.join(__dirname, "../pb_hooks/as2.pb.wasm")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "as2-"))
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }))
const file = (name) => path.join(tmp, name)
const openssl = (...args) => execFileSync("openssl", args, { cwd: tmp, stdio: ["ignore", "pipe", "pipe"] })

let failed = 0, passed = 0
const check = (name, ok, detail) => (ok ? passed++ : (failed++, console.log("FAIL " + name + ": " + JSON.stringify(detail).slice(0, 400))))

const mod = new WebAssembly.Module(fs.readFileSync(wasmFile))
function call(fn, input) {
  fs.writeFileSync(file("in"), input)
  const fds = [fs.openSync(file("in"), "r"), fs.openSync(file("out"), "w"), fs.openSync(file("err"), "w")]
  const wasi = new WASI({ version: "preview1", args: ["as2", fn], stdin: fds[0], stdout: fds[1], stderr: fds[2], returnOnExit: true })
  const code = wasi.start(new WebAssembly.Instance(mod, wasi.getImportObject()))
  fds.forEach((f) => fs.closeSync(f))
  return JSON.parse(fs.readFileSync(file(code === 0 ? "out" : "err"), "utf8"))
}

/* the two sides: "us" (decrypts), "partner" (signs), "other" (somebody else) */

for (const who of ["us", "partner", "other"])
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=" + who, "-keyout", who + ".key", "-out", who + ".pem")
const pem = (name) => fs.readFileSync(file(name), "utf8")
const masterKey = crypto.randomBytes(32).toString("base64")
const { sealed } = call("seal", JSON.stringify({ masterKey, privateKey: pem("us.key") }))

const ORDER = "UNA:+.? 'UNH+1+ORDERS:D:96A:UN'BGM+220+PO-1+9'UNT+3+1'"
const ENTITY = Buffer.from("Content-Type: application/EDIFACT\r\n\r\n" + ORDER)
fs.writeFileSync(file("entity"), ENTITY)

function open(body, opt = {}) {
  const head = {
    masterKey, sealed, certificate: pem("us.pem"), partnerCertificate: opt.signed ? pem("partner.pem") : "",
    contentType: `application/pkcs7-mime; smime-type=${opt.type || "enveloped-data"}; name=smime.p7m`, transferEncoding: opt.encoding || "",
  }
  return call("openMessage", Buffer.concat([Buffer.from(JSON.stringify(head) + "\n"), body]))
}
const text = (r) => (r.payload ? Buffer.from(r.payload, "base64").toString() : null)
function opens(name, body, contentAlg, keyAlg, opt) {
  const r = open(body, opt)
  const ok = text(r) === ORDER && r.encrypted.contentAlg === contentAlg && r.encrypted.keyAlg === keyAlg
  check(name, ok, r)
  return r
}
const AFTER_KEY = ["decryption_failed", "digest_mismatch", "bad_signature", "not_signed", "no_partner_certificate", "bad_mime"]
const refuses = (name, body, code, opt) => {
  const r = open(body, opt)
  check(name, r.code === code && !r.payload, r)
  if (AFTER_KEY.includes(code)) check(name + ": the one answer", r.disposition === "decryption-failed", r)
}
const flip = (b, i) => {
  const c = Buffer.from(b)
  c[i < 0 ? c.length + i : i] ^= 1
  return c
}

/* 1. made by openssl */

const OAEP = ["-keyopt", "rsa_padding_mode:oaep", "-keyopt", "rsa_oaep_md:sha256"]
function encrypt(cipher, { to = "us", from = "entity", oaep = false, more = [] } = {}) {
  openssl("cms", "-encrypt", "-binary", "-" + cipher, "-in", from, "-outform", "DER", "-out", "enc", ...more, "-recip", to + ".pem", ...(oaep ? OAEP : []))
  return fs.readFileSync(file("enc"))
}
for (const bits of [128, 192, 256]) {
  for (const mode of ["cbc", "gcm"]) {
    const alg = `aes-${bits}-${mode}`
    const type = mode === "gcm" ? "authEnveloped-data" : "enveloped-data"
    opens(`${alg}, PKCS#1 v1.5`, encrypt(alg), alg, "rsaEncryption", { type })
    opens(`${alg}, OAEP SHA-256`, encrypt(alg, { oaep: true }), alg, "rsaes-oaep", { type })
  }
}
const gcm = encrypt("aes-256-gcm")
opens("GCM under smime-type=enveloped-data", gcm, "aes-256-gcm", "rsaEncryption")
opens("GCM, base64", Buffer.from(gcm.toString("base64").replace(/.{76}/g, "$&\r\n")), "aes-256-gcm", "rsaEncryption", { encoding: "base64" })
opens("GCM, BER (streamed)", encrypt("aes-256-gcm", { more: ["-stream"] }), "aes-256-gcm", "rsaEncryption")
refuses("GCM: the tag changed", flip(gcm, -1), "decryption_failed")
refuses("GCM: the content changed", flip(gcm, -20), "decryption_failed")
refuses("GCM: for somebody else", encrypt("aes-256-gcm", { to: "other" }), "decryption_failed")
refuses("GCM, OAEP: for somebody else", encrypt("aes-256-gcm", { to: "other", oaep: true }), "decryption_failed")
refuses("GCM: cut off", gcm.subarray(0, -5), "bad_encryption")
refuses("3DES", encrypt("des-ede3-cbc"), "weak_encryption")
refuses("another smime-type", gcm, "weak_encryption", { type: "compressed-data" })

// signed by the partner, then encrypted
openssl("cms", "-sign", "-binary", "-in", "entity", "-signer", "partner.pem", "-inkey", "partner.key", "-md", "sha256", "-outform", "DER", "-out", "sig")
const signed = (content) => Buffer.concat([
  Buffer.from('Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256; boundary="b"\r\n\r\n--b\r\n'), content,
  Buffer.from("\r\n--b\r\nContent-Type: application/pkcs7-signature\r\nContent-Transfer-Encoding: base64\r\n\r\n" + fs.readFileSync(file("sig")).toString("base64") + "\r\n--b--\r\n"),
])
fs.writeFileSync(file("signed"), signed(ENTITY))
const s = opens("signed + GCM", encrypt("aes-128-gcm", { from: "signed", oaep: true }), "aes-128-gcm", "rsaes-oaep", { signed: true })
check("signed + GCM: verified, the MIC", s.signed === true && s.signerMatches === true && s.mic["sha-256"] === crypto.createHash("sha256").update(ENTITY).digest("base64"), s)
fs.writeFileSync(file("signed"), signed(Buffer.from(ENTITY.toString().replace("PO-1", "PO-2"))))
refuses("signed content changed before GCM", encrypt("aes-128-gcm", { from: "signed" }), "digest_mismatch", { signed: true })
refuses("not signed, but the partner must", encrypt("aes-128-gcm"), "not_signed", { signed: true })
refuses("signed, but no certificate to check it", encrypt("aes-128-gcm", { from: "signed" }), "no_partner_certificate")

// AES-CBC: changes that hit the padding. Some give a valid one; the answer must not show which (a padding oracle).
fs.writeFileSync(file("signed"), signed(ENTITY))
const cbc = encrypt("aes-256-cbc", { from: "signed" })
opens("signed + CBC", cbc, "aes-256-cbc", "rsaEncryption", { signed: true })
const answers = new Set()
for (let x = 1; x < 256; x++) {
  const c = Buffer.from(cbc)
  c[c.length - 17] ^= x
  answers.add(open(c, { signed: true }).disposition || "opened")
}
check("CBC: one answer for every damaged padding", answers.size === 1 && answers.has("decryption-failed"), [...answers])

/* 2. AuthEnvelopedData built here */

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))))
  const n = body.length
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]
  return Buffer.concat([Buffer.from([tag, ...len]), body])
}
const oid = (hex) => der(6, Buffer.from(hex, "hex"))
const DATA = oid("2a864886f70d010701")
const AES = { 128: "608648016503040106", 256: "6086480165030401" + "2e" }
// o: { bits, tagLen, icv (the ICVlen written; null: left out), attrs, sentAttrs, nonceLen, alg (hex), container (hex) }
function build(o = {}) {
  const { bits = 256, tagLen = 16, icv = tagLen, nonceLen = 12, attrs = null } = o
  const key = crypto.randomBytes(bits / 8), nonce = crypto.randomBytes(nonceLen)
  const cipher = crypto.createCipheriv(`aes-${bits}-gcm`, key, nonce, { authTagLength: tagLen })
  if (attrs) cipher.setAAD(der(0x31, attrs))
  const ct = Buffer.concat([cipher.update(ENTITY), cipher.final()])
  const wrapped = crypto.publicEncrypt({ key: pem("us.pem"), padding: crypto.constants.RSA_PKCS1_PADDING }, key)
  const recipient = der(0x30, der(2, [0]), der(0x30, der(0x30), der(2, [1])), der(0x30, oid("2a864886f70d010101"), der(5)), der(4, wrapped))
  const params = der(0x30, der(4, nonce), ...(icv === null ? [] : [der(2, [icv])]))
  const sent = o.sentAttrs || attrs
  return der(0x30, oid(o.container || "2a864886f70d0109100117"), der(0xa0, der(0x30,
    der(2, [0]), der(0x31, recipient),
    der(0x30, DATA, der(0x30, oid(o.alg || AES[bits]), params), der(0x80, ct)),
    ...(sent ? [der(0xa1, sent)] : []), der(4, cipher.getAuthTag()))))
}
const attr = (hex) => der(0x30, oid("2a864886f70d010903"), der(0x31, oid(hex))) // contentType
const ATTRS = attr("2a864886f70d010701")
opens("built here", build(), "aes-256-gcm", "rsaEncryption")
opens("authenticated attributes", build({ attrs: ATTRS }), "aes-256-gcm", "rsaEncryption")
refuses("the attributes changed", build({ attrs: ATTRS, sentAttrs: attr("2a864886f70d010702") }), "decryption_failed")
refuses("attributes added", build({ sentAttrs: ATTRS }), "decryption_failed")
for (const tagLen of [12, 13, 14, 15]) opens(`a ${tagLen}-byte tag`, build({ bits: 128, tagLen }), "aes-128-gcm", "rsaEncryption")
opens("no ICVlen: 12", build({ tagLen: 12, icv: null }), "aes-256-gcm", "rsaEncryption")
refuses("the tag isn't as long as ICVlen", build({ tagLen: 12, icv: 16 }), "bad_encryption")
refuses("a 4-byte tag", build({ tagLen: 4 }), "weak_encryption")
refuses("a 16-byte nonce", build({ nonceLen: 16 }), "weak_encryption")
refuses("GCM in EnvelopedData (its tag would be ignored)", build({ container: "2a864886f70d010703" }), "weak_encryption")
refuses("CBC in AuthEnvelopedData", build({ alg: "608648016503040" + "12a" }), "weak_encryption")

console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL PASSED (${passed})`)
process.exit(failed ? 1 : 0)
