/// <reference path="../types.d.ts" />

// AS2 (the table comes from pb_migrations: as2_identities).

// Signing, signature checks, decryption, the MIC and sealing keys: the Rust program as2.pb.wasm (source: wasm/as2),
// run by PocketOne's own WebAssembly (node:wasi; after alpha.17, PocketHost has it). Each call gets new, empty memory
// and sees only its input. It runs on the app's JS thread: other requests wait for it (milliseconds).
// fn: "seal" | "signSmime" | "verifySmime" | "openMessage" | "mic" (inputs and outputs: wasm/as2/src/main.rs)
// input: an object (sent as JSON) or bytes. Throws an Error with the program's own code (bad_signature, …) and, for a
// message's error, the disposition for the MDN; or "crypto_failed" when it didn't run. The callers then refuse the
// message.
async function as2Crypto(fn, input) {
  try {
    const { run } = require(`${__hooks}/as2.pb.wasm`)
    const bytes = input instanceof Uint8Array || Array.isArray(input) || typeof input.length === "number"
    return JSON.parse(run(bytes ? Uint8Array.from(input) : JSON.stringify(input), fn))
  } catch (err) {
    let own = null
    try { own = JSON.parse(String(err.stderr)) } catch (_) {}
    if (own && own.code) throw Object.assign(new Error(own.message), { code: own.code, disposition: own.disposition })
    throw Object.assign(new Error("The AS2 module didn't run: " + String((err && err.message) || err).slice(0, 200)), { code: "crypto_failed" })
  }
}

// What an identity needs to sign and decrypt but doesn't have, for the error texts ("" when it has everything).
function as2Missing(identity) {
  const missing = []
  if (!process.env.AS2_MASTER_KEY) missing.push("the secret AS2_MASTER_KEY (PH dashboard)")
  if (!identity.getString("private_key").startsWith("enc:v1:")) missing.push("its sealed private key")
  if (!identity.getString("certificate").trim()) missing.push("its certificate")
  return missing.join(", ")
}

// The private key is write-only: never in an API answer, not even for superusers (PocketBase's "hidden" hides a field
// from other users only). This covers the REST API, the admin UI and the MCP tools. Hooks still read it with
// findRecord... (those don't enrich).
// hide() comes after e.next(): PocketBase's own enrich step (inside e.next()) shows hidden fields to superusers again.
onRecordEnrich((e) => {
  e.next()
  e.record.hide("private_key")
}, "as2_identities")

// The key is stored sealed: "enc:v1:…" (AES-256-GCM with the secret AS2_MASTER_KEY, set in the PH dashboard), so
// SQL, backups and exports show only that. The as2 module seals it here and opens it only inside its own calls
// (sign, later decrypt): the plain key is never in JS after this save.
// Runs on every save (admin UI, API, MCP, hooks' $app.save), before the record is validated and written. Async,
// because the crypto calls are async.
async function as2SealIdentity(e) {
  // The key is never shown, so an update without it (the admin UI sends an empty one) keeps the old key.
  if (!e.record.isNew() && !e.record.getString("private_key").trim()) {
    e.record.set("private_key", e.record.original().getString("private_key"))
  }
  const errors = {}
  const cert = e.record.getString("certificate").trim()
  if (cert && !/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(cert)) {
    errors.certificate = new ValidationError("not_pem_certificate", "Paste the certificate in PEM: -----BEGIN CERTIFICATE----- … -----END CERTIFICATE-----.")
  }
  const key = e.record.getString("private_key").trim()
  if (key && !key.startsWith("enc:v1:")) {
    if (!/^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/.test(key)) {
      const hint = /BEGIN (RSA |EC |ENCRYPTED )PRIVATE KEY/.test(key)
        ? " This one is another format; convert it: openssl pkcs8 -topk8 -nocrypt -in key.pem -out key-pkcs8.pem"
        : ""
      errors.private_key = new ValidationError("not_pkcs8_key", "Paste the private key in PKCS#8 PEM: -----BEGIN PRIVATE KEY----- … -----END PRIVATE KEY-----." + hint)
    } else {
      const masterKey = process.env.AS2_MASTER_KEY
      if (!masterKey) {
        errors.private_key = new ValidationError("no_master_key", "The secret AS2_MASTER_KEY isn't set (PH dashboard), so the key can't be stored safely.")
      } else {
        try {
          const r = await as2Crypto("seal", { masterKey, privateKey: key })
          e.record.set("private_key", r.sealed)
        } catch (err) {
          // the module's own codes: bad_private_key, bad_master_key, no_random
          errors.private_key = new ValidationError(err.code || "seal_failed", err.message || String(err))
        }
      }
    }
  }
  if (Object.keys(errors).length) throw new BadRequestError("The AS2 identity has invalid fields.", errors)
  return e.next()
}

onRecordCreate(async (e) => as2SealIdentity(e), "as2_identities")
onRecordUpdate(async (e) => as2SealIdentity(e), "as2_identities")

// The partner's AS2 certificate (step 3): PEM, public only. Checked on every save of a partner.
onRecordValidate((e) => {
  const cert = e.record.getString("as2_certificate").trim()
  if (cert && !/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(cert)) {
    const hint = /PRIVATE KEY/.test(cert) ? " This looks like a private key: never paste the partner's (or any) private key here." : ""
    throw new BadRequestError("The partner has invalid fields.", {
      as2_certificate: new ValidationError("not_pem_certificate", "Paste the partner's certificate in PEM: -----BEGIN CERTIFICATE----- … -----END CERTIFICATE-----." + hint),
    })
  }
  e.record.set("as2_certificate", cert)
  e.next()
}, "partners")

// ---------------------------------------------------------------------------------------------------------------
// Receiving (the table: as2_messages, migrations 1796000000, 1796100000, 1796200000); the MDN is sync.
// Step 2: the MDN is signed (S/MIME, with Received-Content-MIC) when the sender asks for it.
// Step 3: a signed message (multipart/signed) is verified with the partner's certificate on file
// (partners.as2_certificate); a partner with a certificate must sign.
// Step 4: an encrypted message (application/pkcs7-mime, enveloped-data) is decrypted with our identity's sealed key
// (AES-CBC or AES-GCM; no 3DES), then verified when signed inside. Encryption is accepted, not required.
//
// POST /api/as2: public, as AS2 has no login (the security comes from the signature and, later, the encryption).
// AS2-To must be one of our active identities and AS2-From an active partner with that AS2 ID.
// The answer is the MDN when the sender asks for one (Disposition-Notification-To), else an empty 200.
// A message is only "processed" when it is saved.
//
// GET /api/as2/certificate/{as2Id}: the public certificate of an active identity, as a .pem file, for the partner.

const AS2_MAX_BYTES = 4 * 1024 * 1024

// An AS2 ID may come quoted: "ACME TEST" (RFC 4130, section 6.2).
function as2Unquote(v) {
  v = (v || "").trim()
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, "$1")
  return v
}

function as2Quote(v) {
  return /^[!#-~]+$/.test(v) && !/[()<>@,;:\\"\/\[\]?={}]/.test(v) ? v : '"' + v.replace(/(["\\])/g, "\\$1") + '"'
}

// The signed-receipt options a sender asks for (Disposition-Notification-Options, RFC 4130 section 7.3):
//   signed-receipt-protocol=optional, pkcs7-signature; signed-receipt-micalg=optional, sha-256, sha1
// → { signed, micalg (the sender's spelling of the first algorithm we support), problem (a "failed/Failure: …"
// disposition when the sender requires what we can't do) }. No SHA-1 or MD5 (decided).
const AS2_MICALGS = { sha256: true, sha384: true, sha512: true }

function as2MdnOptions(header) {
  const o = { signed: false, micalg: "", problem: "" }
  let protocol = null, micalgs = null
  for (const part of (header || "").split(";")) {
    const eq = part.indexOf("=")
    if (eq < 0) continue
    const values = part.slice(eq + 1).split(",").map((s) => s.trim()).filter(Boolean)
    const p = { required: (values.shift() || "").toLowerCase() === "required", values }
    const name = part.slice(0, eq).trim().toLowerCase()
    if (name === "signed-receipt-protocol") protocol = p
    if (name === "signed-receipt-micalg") micalgs = p
  }
  if (!protocol) return o
  if (!protocol.values.some((v) => v.toLowerCase() === "pkcs7-signature")) {
    if (protocol.required) o.problem = "failed/Failure: unsupported format"
    return o
  }
  const pick = micalgs ? micalgs.values.find((v) => AS2_MICALGS[v.toLowerCase().replace(/-/g, "")]) : "sha-256"
  if (!pick) {
    if (micalgs.required) o.problem = "failed/Failure: unsupported MIC-algorithms"
    return o
  }
  o.signed = true
  o.micalg = pick
  return o
}

// The as2 module's verifySmime input: one JSON line, then the raw body (bytes, unchanged).
function as2Frame(obj, bytes) {
  const head = toBytes(JSON.stringify(obj) + "\n")
  const out = new Array(head.length + bytes.length)
  for (let i = 0; i < head.length; i++) out[i] = head[i]
  for (let j = 0; j < bytes.length; j++) out[head.length + j] = bytes[j]
  return toBytes(out)
}

function as2Slice(bytes, start, end) {
  const out = new Array(end - start)
  for (let i = start; i < end; i++) out[i - start] = bytes[i]
  return toBytes(out)
}

function as2FromBase64(s) {
  const map = {}
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  for (let i = 0; i < 64; i++) map[abc[i]] = i
  const out = []
  let buf = 0, n = 0
  for (const ch of s) {
    const v = map[ch]
    if (v === undefined) continue
    buf = (buf << 6) | v
    n += 6
    if (n >= 8) { n -= 8; out.push((buf >> n) & 0xff) }
  }
  return toBytes(out)
}

function as2Wrap(b64) {
  return b64.replace(/.{1,76}/g, "$&\r\n")
}

// RFC 4130 section 7.4.3: the MDN of a sync request is the HTTP answer: AS2 headers + multipart/report; signed, it
// is wrapped in multipart/signed (S/MIME, section 7.3), the signature made by the as2 module with our sealed key.
// disposition: "processed", "processed/error: authentication-failed", "processed/warning: duplicate-document", …
// sign: null (unsigned), or { identity, micalg, mic? } (mic: "base64, alg", for Received-Content-MIC).
// → { contentType, body, signed, signError }. If signing fails the MDN goes unsigned, and signError says why.
async function as2BuildMdn(m, disposition, text, sign) {
  const crlf = "\r\n"
  const boundary = "----=_mdn_" + $security.randomString(24)
  const report = [
    "--" + boundary,
    "Content-Type: text/plain; charset=us-ascii",
    "Content-Transfer-Encoding: 7bit",
    "",
    text,
    "",
    "--" + boundary,
    "Content-Type: message/disposition-notification",
    "Content-Transfer-Encoding: 7bit",
    "",
    "Reporting-UA: EDI one AS2 (PocketOne)",
    "Original-Recipient: rfc822; " + m.as2To,
    "Final-Recipient: rfc822; " + m.as2To,
    "Original-Message-ID: <" + m.messageId + ">",
    "Disposition: automatic-action/MDN-sent-automatically; " + disposition,
  ].concat(sign && sign.mic ? ["Received-Content-MIC: " + sign.mic] : []).concat([
    "",
    "--" + boundary + "--",
    "",
  ]).join(crlf)
  const reportType = 'multipart/report; report-type=disposition-notification; boundary="' + boundary + '"'
  const plain = { contentType: reportType, body: report, signed: false, signError: "" }
  if (!sign) return plain

  const masterKey = process.env.AS2_MASTER_KEY
  const sealed = sign.identity.getString("private_key")
  const certificate = sign.identity.getString("certificate").trim()
  const missing = as2Missing(sign.identity)
  if (missing) {
    plain.signError = "The MDN was sent unsigned: for identity " + m.as2To + " this is missing here: " + missing + "."
    return plain
  }
  // the signed part: its headers and body exactly as they are sent (CRLF already)
  const part = "Content-Type: " + reportType + crlf + crlf + report
  let r
  try {
    r = await as2Crypto("signSmime", { masterKey, sealed, certificate, content: part, micalg: sign.micalg })
  } catch (err) {
    plain.signError = "The MDN was sent unsigned: " + (err.code ? err.code + ": " : "") + (err.message || String(err))
    return plain
  }
  const outer = "----=_signed_" + $security.randomString(24)
  return {
    contentType: 'multipart/signed; protocol="application/pkcs7-signature"; micalg=' + sign.micalg + '; boundary="' + outer + '"',
    body: [
      "--" + outer,
      part,
      "--" + outer,
      "Content-Type: application/pkcs7-signature; name=smime.p7s",
      "Content-Transfer-Encoding: base64",
      "Content-Disposition: attachment; filename=smime.p7s",
      "",
      as2Wrap(r.signature) + "--" + outer + "--",
      "",
    ].join(crlf),
    signed: true,
    signError: "",
  }
}

function as2SendMdn(e, m, mdn) {
  const h = e.response.header()
  h.set("AS2-Version", "1.2")
  h.set("AS2-From", as2Quote(m.as2To))
  h.set("AS2-To", as2Quote(m.as2From))
  h.set("Message-ID", "<" + Date.now() + "." + $security.randomString(12) + "@edione.dev>")
  h.set("Mime-Version", "1.0")
  h.set("Subject", "Message Disposition Notification")
  return e.blob(200, mdn.contentType, toBytes(mdn.body))
}

// Async, for the crypto calls (the MIC, the signature).
routerAdd("POST", "/api/as2", async (e) => {
  const get = (name) => e.request.header.get(name) || ""
  const m = {
    as2From: as2Unquote(get("AS2-From")),
    as2To: as2Unquote(get("AS2-To")),
    messageId: get("Message-ID").trim().replace(/^<|>$/g, ""),
    subject: get("Subject"),
    contentType: get("Content-Type"),
  }
  const headers = {}
  for (const name of ["AS2-Version", "AS2-From", "AS2-To", "Message-ID", "Subject", "Content-Type",
    "Content-Transfer-Encoding", "Content-Disposition", "Disposition-Notification-To",
    "Disposition-Notification-Options", "Receipt-Delivery-Option", "User-Agent", "Date", "Content-Length"]) {
    if (get(name)) headers[name] = get(name)
  }
  const wantsMdn = !!get("Disposition-Notification-To")
  const opts = as2MdnOptions(get("Disposition-Notification-Options"))
  let identity = null
  // what to sign with: set once the identity is known and a signed MDN was asked
  const signWith = (mic) => (wantsMdn && opts.signed && identity ? { identity, micalg: opts.micalg, mic } : null)

  // Answers a refusal: an MDN with the disposition when one was asked (signed if asked and possible), else HTTP
  // 400 with the reason. → the MDN (or null), so the caller can note how it went.
  const refuse = async (disposition, text) => {
    $app.logger().warn("AS2 refused", "disposition", disposition, "from", m.as2From, "to", m.as2To, "messageId", m.messageId, "text", text)
    if (wantsMdn && m.as2To && m.messageId) {
      const mdn = await as2BuildMdn(m, disposition, text, signWith(""))
      return { mdn, answer: () => as2SendMdn(e, m, mdn) }
    }
    return { mdn: null, answer: () => e.string(400, "AS2: " + text + "\n") }
  }
  const error = (what) => "processed/error: " + what

  if (!m.as2From || !m.as2To || !m.messageId) {
    return (await refuse(error("unexpected-processing-error"), "AS2-From, AS2-To and Message-ID are needed.")).answer()
  }

  try {
    identity = $app.findFirstRecordByFilter("as2_identities", "as2_id = {:id} && active = true", { id: m.as2To })
  } catch (_) {}
  if (!identity) return (await refuse(error("authentication-failed"), "AS2-To " + m.as2To + " is not known here.")).answer()

  const bytes = toBytes(e.request.body)
  // text: the reason, kept in the monitor. publicText: what the sender gets, when it must not know the reason.
  const saveRefused = async (disposition, text, partner, publicText) => {
    if (publicText) $app.logger().warn("AS2 refused, the reason", "messageId", m.messageId, "text", text)
    const r = await refuse(disposition, publicText || text)
    try {
      const rec = new Record($app.findCollectionByNameOrId("as2_messages"))
      rec.load({
        identity: identity.id, partner: partner ? partner.id : "", direction: "in", status: "rejected",
        message_id: m.messageId, as2_from: m.as2From, as2_to: m.as2To, subject: m.subject,
        content_type: m.contentType, size: bytes.length, mdn: disposition,
        mdn_signed: !!(r.mdn && r.mdn.signed),
        error: text + (r.mdn && r.mdn.signError ? " " + r.mdn.signError : ""), headers,
      })
      $app.save(rec)
    } catch (err) {
      $app.logger().error("AS2: saving a refused message failed", "error", String(err))
    }
    return r.answer()
  }

  let partner = null
  try {
    partner = $app.findFirstRecordByFilter("partners", "as2_id = {:id} && active = true", { id: m.as2From })
  } catch (_) {}
  if (!partner) return saveRefused(error("authentication-failed"), "AS2-From " + m.as2From + " is not an active partner of " + m.as2To + ".", null)

  if (get("Receipt-Delivery-Option")) {
    return saveRefused(error("unexpected-processing-error"), "Only a sync MDN is supported: send without Receipt-Delivery-Option.", partner)
  }
  if (wantsMdn && opts.problem) {
    return saveRefused(opts.problem, "The signed MDN asked for can't be made here (" + get("Disposition-Notification-Options") +
      "); supported: pkcs7-signature with sha-256, sha-384 or sha-512.", partner)
  }
  const ct = m.contentType.toLowerCase()
  if (!bytes.length) return saveRefused(error("unexpected-processing-error"), "The message has no content.", partner)
  if (bytes.length > AS2_MAX_BYTES) return saveRefused(error("unexpected-processing-error"), "The message is larger than 4 MB.", partner)

  // Steps 3 and 4: decrypt (with our identity's sealed key) and verify (with OUR copy of the partner's certificate).
  // A partner with a certificate must sign; encryption is accepted, not required. opened: what the as2 module
  // answered (verifySmime or openMessage): the payload, its headers, the MIC.
  const partnerCert = partner.getString("as2_certificate").trim()
  const partnerName = partner.getString("name") + " (" + m.as2From + ")"
  let payload = bytes
  let opened = null
  let isSigned = false
  let encrypted = null
  if (ct.startsWith("application/pkcs7-mime") || ct.startsWith("application/x-pkcs7-mime")) {
    const masterKey = process.env.AS2_MASTER_KEY
    const sealed = identity.getString("private_key")
    const ourCert = identity.getString("certificate").trim()
    const missing = as2Missing(identity)
    if (missing) {
      return saveRefused(error("decryption-failed"), "The message is encrypted, but for identity " + m.as2To + " this is missing here: " + missing + ".", partner)
    }
    try {
      opened = await as2Crypto("openMessage", as2Frame({
        masterKey, sealed, certificate: ourCert, partnerCertificate: partnerCert, contentType: m.contentType,
        transferEncoding: get("Content-Transfer-Encoding"),
      }, bytes))
    } catch (err) {
      // One answer for everything that can go wrong from the decryption on, also a missing or wrong signature: a
      // sender who could tell these apart could decrypt an intercepted AES-CBC message with many tries.
      return saveRefused(error(err.disposition || "unexpected-processing-error"),
        "Opening the encrypted message failed (" + (err.code || "error") + "): " + (err.message || String(err)), partner,
        "The encrypted message could not be opened. The receiver can see the reason in its monitor.")
    }
    encrypted = opened.encrypted
    isSigned = !!opened.signed
    payload = as2FromBase64(opened.payload || "")
  } else if (ct.startsWith("multipart/signed")) {
    if (!partnerCert) {
      return saveRefused(error("insufficient-message-security"), "The message is signed, but " + partnerName + " has no AS2 certificate here to check it.", partner)
    }
    try {
      opened = await as2Crypto("verifySmime", as2Frame({ certificate: partnerCert, contentType: m.contentType }, bytes))
    } catch (err) {
      return saveRefused(error(err.disposition || "unexpected-processing-error"),
        "The signature check failed (" + (err.code || "error") + "): " + (err.message || String(err)), partner)
    }
    isSigned = true
    payload = opened.payloadRange ? as2Slice(bytes, opened.payloadRange[0], opened.payloadRange[1]) : as2FromBase64(opened.payload || "")
  }
  if (!isSigned && partnerCert) {
    return saveRefused(error("insufficient-message-security"), partnerName + " must sign its messages (its certificate is on file), but this one isn't signed.", partner)
  }
  if (!payload.length) return saveRefused(error("unexpected-processing-error"), "The message has no content (after opening it).", partner)

  // The MIC (RFC 4130 section 7.3.1): for a plain message the body without headers; for a signed one the signed part
  // with its MIME headers; for an encrypted, unsigned one the decrypted MIME entity (the module gives these).
  let mic = ""
  const micKey = { sha256: "sha-256", sha384: "sha-384", sha512: "sha-512" }[opts.micalg.toLowerCase().replace(/-/g, "")]
  if (signWith("") && opened) {
    mic = opened.mic[micKey] + ", " + opts.micalg
  } else if (signWith("")) {
    try {
      const digests = await as2Crypto("mic", bytes)
      mic = digests[micKey] + ", " + opts.micalg
    } catch (err) {
      $app.logger().error("AS2: the MIC failed", "error", String(err), "messageId", m.messageId)
    }
  }

  // A resend (same Message-ID from the same partner, already received): not saved again.
  try {
    $app.findFirstRecordByFilter("as2_messages",
      "direction = 'in' && status = 'received' && partner = {:p} && message_id = {:id}", { p: partner.id, id: m.messageId })
    if (!wantsMdn) return e.string(200, "")
    const dup = await as2BuildMdn(m, "processed/warning: duplicate-document",
      "The message " + m.messageId + " was received before; not processed again.", signWith(mic))
    return as2SendMdn(e, m, dup)
  } catch (_) {}

  // The file name: from Content-Disposition, else from the Message-ID; only safe characters.
  let filename = ""
  const cd = /filename\*?=(?:"([^"]+)"|([^;\s]+))/i.exec((opened && opened.contentDisposition) || get("Content-Disposition"))
  if (cd) filename = (cd[1] || cd[2]).split(/[\\/]/).pop()
  filename = filename || m.messageId.split("@")[0]
  if (!/\.[A-Za-z0-9]{1,5}$/.test(filename)) filename += ".edi"
  filename = filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(-200)

  // The "processed" MDN is made (and signed) first, so the record says how it went; it is sent only once the
  // message is saved.
  const mdn = wantsMdn
    ? await as2BuildMdn(m, "processed", "The message " + m.messageId + " (" + payload.length + " bytes" + (encrypted ? ", decrypted" : "") + (isSigned ? ", signature verified" : "") +
      ") was received by " + m.as2To + ".", signWith(mic))
    : null
  try {
    const r = new Record($app.findCollectionByNameOrId("as2_messages"))
    r.load({
      identity: identity.id, partner: partner.id, direction: "in", status: "received",
      message_id: m.messageId, as2_from: m.as2From, as2_to: m.as2To, subject: m.subject,
      content_type: opened ? opened.contentType || m.contentType : m.contentType, filename, size: payload.length,
      signed: isSigned, encrypted: !!encrypted, mdn: wantsMdn ? "automatic-action/MDN-sent-automatically; processed" : "", headers,
      mic: mdn && mdn.signed ? mic : "", mdn_signed: !!(mdn && mdn.signed), error: mdn ? mdn.signError : "",
    })
    r.set("payload", require(`${__hooks}/lib/vault.js`).file(payload, filename))   // stored encrypted
    $app.save(r)
  } catch (err) {
    $app.logger().error("AS2: saving a message failed", "error", String(err), "messageId", m.messageId)
    return (await refuse(error("unexpected-processing-error"), "The message could not be saved.")).answer()
  }
  $app.logger().info("AS2 received", "from", m.as2From, "to", m.as2To, "messageId", m.messageId, "bytes", payload.length,
    "signed", isSigned, "encrypted", encrypted ? encrypted.contentAlg : "", "mdnSigned", !!(mdn && mdn.signed))
  return mdn ? as2SendMdn(e, m, mdn) : e.string(200, "")
}, $apis.bodyLimit(AS2_MAX_BYTES + 64 * 1024))

routerAdd("GET", "/api/as2/certificate/{as2Id}", (e) => {
  const as2Id = e.request.pathValue("as2Id")
  let identity = null
  try {
    identity = $app.findFirstRecordByFilter("as2_identities", "as2_id = {:id} && active = true", { id: as2Id })
  } catch (_) {}
  if (!identity) return e.string(404, "No active AS2 identity " + as2Id + ".\n")
  const name = as2Id.replace(/[^A-Za-z0-9._-]/g, "_") + ".pem"
  e.response.header().set("Content-Disposition", 'attachment; filename="' + name + '"')
  return e.blob(200, "application/x-pem-file", toBytes(identity.getString("certificate").trim() + "\n"))
})

// GET /app/as2/payload/{id}: the payload of an AS2 message, the bytes unchanged, as a download. For the monitor
// page /app/as2/: the same login as the pages (the app_auth cookie, path /app), or an Authorization
// header; superusers, and guests of the public demo for prepared examples. Here and not in pb_pages, because a page answer is text (bytes like é in UNOC would change).
routerAdd("GET", "/app/as2/payload/{id}", (e) => {
  const user = require(`${__hooks}/lib/appuser.js`)(e)
  if (!user && !require(`${__hooks}/lib/guest.js`).isGuest(e)) return e.string(401, "Sign in as a superuser (/app/login).\n")
  let r
  try {
    r = $app.findRecordById("as2_messages", e.request.pathValue("id"))
  } catch (_) {
    return e.string(404, "No such message.\n")
  }
  if (!user && !r.getBool("demo")) return e.string(404, "No such message.\n") // a guest of the public demo
  const file = r.getString("payload")
  if (!file) return e.string(404, "This message has no payload.\n")
  const vault = require(`${__hooks}/lib/vault.js`)
  const bytes = vault.readFile(r, "payload")   // opened: the bytes as they came
  const name = (vault.text(r, "filename") || file).replace(/[^A-Za-z0-9._-]/g, "_")
  e.response.header().set("Content-Disposition", 'attachment; filename="' + name + '"')
  e.response.header().set("Cache-Control", "no-store")
  return e.blob(200, "application/octet-stream", bytes)
})
