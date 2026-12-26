// as2: AS2 for PocketOne (a WASI program: input on stdin, output on stdout). The cryptography is the library
// edione-as2; this program adds the sealed private keys.
//
//   seal  { masterKey, privateKey }        -> { sealed, bits }   check a PKCS#8 RSA key (PEM), encrypt it
//   mic   <raw bytes on stdin>             -> { "sha-256", "sha-384", "sha-512", bytes }   base64 digests (the MIC)
//   signSmime { masterKey, sealed, certificate, content, micalg }
//                                          -> { signature, micalg }   S/MIME detached signature (CMS SignedData, DER,
//                                             base64) of content (text, signed as it is: CRLF already in place)
//   verifySmime  stdin: one JSON line { certificate, contentType } + "\n" + the raw HTTP body (multipart/signed)
//                                          -> { digestAlg, signerMatches, mic, contentType, contentDisposition,
//                                             payloadRange | payload }
//                                             Checks the signature with OUR copy of the partner's certificate.
//                                             payloadRange [start, end]: the content's bytes in the body (no transfer
//                                             encoding); payload: base64 (it came base64-encoded).
//   openMessage  stdin: one JSON line { masterKey, sealed, certificate, partnerCertificate, contentType,
//                transferEncoding } + "\n" + the raw HTTP body (application/pkcs7-mime)
//                                          -> { encrypted: { contentAlg, keyAlg }, signed, digestAlg?, signerMatches?,
//                                             mic, contentType, contentDisposition, payload (base64) }
//                                             With a partnerCertificate the message must be signed inside; with ""
//                                             only an unsigned one is accepted.
//
// An error: exit code 1 and { code, message, disposition? } on stderr. disposition is the only part that may go to the
// partner: after decrypting, every error has the same one (a sender who can tell them apart can decrypt an
// intercepted AES-CBC message with many tries).
//
// masterKey: base64 of 32 bytes (the secret AS2_MASTER_KEY). sealed: "enc:v1:" + base64(nonce 12 | ciphertext+tag),
// AES-256-GCM, with the AAD "as2_identities.private_key" (a sealed value can't be used as another kind of secret).
// The opened key lives only inside one call. A closed box: no files, network or clock; the randomness comes from the
// host (WASI random_get).
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::Aes256Gcm;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use edione_as2::{open, sign, verify, Certificate, Digest, Error, Mic, PrivateKey, Received};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::io::Read;
use zeroize::Zeroizing;

const PREFIX: &str = "enc:v1:";
const AAD: &[u8] = b"as2_identities.private_key";

struct Failure(Value);

impl From<Error> for Failure {
    fn from(e: Error) -> Self {
        Failure(json!({ "code": e.code(), "message": e.message(), "disposition": e.disposition() }))
    }
}

fn fail<T>(code: &str, message: impl AsRef<str>) -> Result<T, Failure> {
    Err(Failure(json!({ "code": code, "message": message.as_ref() })))
}

type Res<T> = Result<T, Failure>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SealIn {
    master_key: Zeroizing<String>,
    private_key: Zeroizing<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignIn {
    master_key: Zeroizing<String>,
    sealed: String,
    certificate: String,
    content: String,
    micalg: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VerifyIn {
    certificate: String,
    content_type: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenIn {
    master_key: Zeroizing<String>,
    sealed: String,
    certificate: String,
    partner_certificate: String,
    content_type: String,
    transfer_encoding: String,
}

fn cipher(master_b64: &str) -> Res<Aes256Gcm> {
    let Ok(key) = B64.decode(master_b64.trim()).map(Zeroizing::new) else {
        return fail("bad_master_key", "the master key isn't base64");
    };
    match Aes256Gcm::new_from_slice(&key) {
        Ok(c) => Ok(c),
        Err(_) => fail("bad_master_key", format!("the master key must be 32 bytes (base64: 44 characters); it has {} bytes", key.len())),
    }
}

fn seal(i: SealIn) -> Res<Value> {
    let bits = PrivateKey::from_pem(&i.private_key)?.bits();
    let cipher = cipher(&i.master_key)?;
    let mut nonce = [0u8; 12];
    if let Err(e) = getrandom::fill(&mut nonce) {
        return fail("no_random", format!("no randomness from the host: {e}"));
    }
    let Ok(ct) = cipher.encrypt(&nonce.into(), Payload { msg: i.private_key.trim().as_bytes(), aad: AAD }) else {
        return fail("bad_input", "the key can't be sealed");
    };
    Ok(json!({ "sealed": format!("{PREFIX}{}", B64.encode([&nonce[..], &ct].concat())), "bits": bits }))
}

fn unseal(master_b64: &str, sealed: &str) -> Res<PrivateKey> {
    let Some(body) = sealed.strip_prefix(PREFIX) else {
        return fail("not_sealed", "the key isn't sealed (it doesn't start with enc:v1:)");
    };
    let raw = B64.decode(body).unwrap_or_default();
    let Some((nonce, ct)) = raw.split_first_chunk::<12>() else {
        return fail("bad_sealed", "the sealed key isn't base64, or is too short");
    };
    let Ok(pem) = cipher(master_b64)?.decrypt(&(*nonce).into(), Payload { msg: ct, aad: AAD }).map(Zeroizing::new) else {
        return fail("cannot_open", "the sealed key can't be opened: another master key, or the value was changed");
    };
    match std::str::from_utf8(&pem) {
        Ok(pem) => Ok(PrivateKey::from_pem(pem)?),
        Err(_) => fail("bad_sealed", "the opened key isn't text"),
    }
}

fn parse<T: DeserializeOwned>(json: &[u8]) -> Res<T> {
    serde_json::from_slice(json).or_else(|e| fail("bad_input", format!("bad JSON input: {e}")))
}

// One JSON line, then raw bytes.
fn framed<T: DeserializeOwned>(raw: &[u8]) -> Res<(T, &[u8])> {
    match raw.iter().position(|b| *b == b'\n') {
        Some(nl) => Ok((parse(&raw[..nl])?, &raw[nl + 1..])),
        None => fail("bad_input", "a JSON line, then the body"),
    }
}

fn mic(m: &Mic) -> Value {
    [Digest::Sha256, Digest::Sha384, Digest::Sha512].into_iter().map(|d| (d.name().to_string(), json!(m.get(d)))).collect()
}

fn received(r: &Received) -> Value {
    let mut out = json!({ "mic": mic(&r.mic), "contentType": r.content_type, "contentDisposition": r.content_disposition });
    if let Some(s) = &r.signature {
        out["digestAlg"] = json!(s.digest.name());
        out["signerMatches"] = json!(s.signer_matches);
    }
    out
}

fn call(function: &str, raw: &[u8]) -> Res<Value> {
    match function {
        "seal" => seal(parse(raw)?),
        "mic" => {
            let mut out = mic(&Mic::of(raw));
            out["bytes"] = json!(raw.len());
            Ok(out)
        }
        "signSmime" => {
            let i: SignIn = parse(raw)?;
            let Some(digest) = Digest::from_name(&i.micalg) else {
                return fail("bad_micalg", format!("micalg {:?} isn't supported: sha-256, sha-384 or sha-512", i.micalg));
            };
            let key = unseal(&i.master_key, &i.sealed)?;
            let signature = sign(i.content.as_bytes(), &key, &Certificate::from_pem(&i.certificate)?, digest)?;
            Ok(json!({ "signature": B64.encode(signature), "micalg": digest.name() }))
        }
        "verifySmime" => {
            let (i, body): (VerifyIn, _) = framed(raw)?;
            let r = verify(&i.content_type, body, &Certificate::from_pem(&i.certificate)?)?;
            let mut out = received(&r);
            // Without a transfer encoding the payload stands in the body: its place is enough (no base64 in JS).
            let n = r.payload.len();
            match body.windows(n.max(1)).position(|w| w == r.payload) {
                Some(at) => out["payloadRange"] = json!([at, at + n]),
                None => out["payload"] = json!(B64.encode(&r.payload)),
            }
            Ok(out)
        }
        "openMessage" => {
            let (i, body): (OpenIn, _) = framed(raw)?;
            let partner = match i.partner_certificate.trim() {
                "" => None,
                pem => Some(Certificate::from_pem(pem)?),
            };
            let key = unseal(&i.master_key, &i.sealed)?;
            let r = open(&i.content_type, &i.transfer_encoding, body, &key, &Certificate::from_pem(&i.certificate)?, partner.as_ref())?;
            let mut out = received(&r);
            out["signed"] = json!(r.signature.is_some());
            out["payload"] = json!(B64.encode(&r.payload));
            out["encrypted"] = r.encryption.map_or(Value::Null, |e| {
                json!({ "contentAlg": e.cipher, "keyAlg": if e.oaep { "rsaes-oaep" } else { "rsaEncryption" } })
            });
            Ok(out)
        }
        other => fail("no_such_function", other),
    }
}

fn main() {
    let function = std::env::args().nth(1).unwrap_or_default();
    if function == "--describe" {
        return print!("{}", include_str!("../manifest.json"));
    }
    let mut raw = Zeroizing::new(Vec::new());
    let result = match std::io::stdin().read_to_end(&mut raw) {
        Ok(_) => call(&function, &raw),
        Err(e) => fail("bad_input", format!("can't read the input: {e}")),
    };
    match result {
        Ok(v) => print!("{v}"),
        Err(Failure(v)) => {
            eprint!("{v}");
            drop(raw); // exit() runs no destructors: wipe the input first
            std::process::exit(1)
        }
    }
}
