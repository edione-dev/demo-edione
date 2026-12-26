/// <reference path="../types.d.ts" />

// AI-first, step 1: read-only tools for the AI (MCP), each one a superuser-only route. See ai-tools.md, "AI-first".
// They only read. They never answer: private keys (hidden and sealed anyway), the company's contact data, lock tokens,
// the mappings' rules and XSDs (too big; mapping_details later). The partners' contact (name, email, phone) is shown
// since 2026-11-24: the user decided so "for the moment" (ai-tools.md, AI-first, privacy).
//
//   GET /api/ai/edi-overview                     tool edi_overview
//   GET /api/ai/partners/{partner}               tool partner_details

$mcp.instructions(
  "This is an EDI consultant's tool: one firm (the company) has trading partners; a partner's flows (code files, " +
    "pb_hooks/flows/<partner>/<name>.flow.js) say which messages it sends or gets, and how. Mappings live on the Mappings page (/app/mappings); a flow uses one with mapping(name, { version }). " +
    "Start with edi_overview for the big picture, then partner_details for one partner. " +
    "The app's own tools (edi_*, partner_*) only read; prefer them over the pb_* tools.",
)

// The parts of a mapping the AI may see (no rules, no XSD, no lock token).
function aiMapping(m) {
  if (!m) return null
  return {
    id: m.id,
    name: m.getString("name"),
    target: m.getString("target"),
    source: m.getString("sourceName"),
    version: m.getInt("version"),
    activeVersion: m.getInt("activeVersion"),
    locked: m.getInt("lockUntil") > Date.now(),
    updated: m.getString("updated"),
  }
}

// a partner's code flows (FLOWS.md): what each one does, in a few words
function aiFlows(code) {
  const lib = require(`${__hooks}/lib/flows.js`)
  return lib.list().map((id) => ({ id, l: lib.load(id) })).filter((x) => (x.l.info || {}).partner === code).map(({ id, l }) => {
    const t = l.trigger || {}
    return {
      id,
      name: (l.info || {}).name || id,
      message: (l.info || {}).message || "",
      test: !!(l.info || {}).test,
      start: t.kind === "http" ? t.method + " " + t.path + " (auth " + t.auth + ")" : t.kind === "hook" ? "hook " + t.collection + " " + t.events.join("/") + (t.filter ? " where " + t.filter : "") : "",
      problems: l.error ? [l.error] : [],
    }
  })
}

function aiPartner(pa) {
  return {
    code: pa.getString("code"),
    name: pa.getString("name"),
    active: pa.getBool("active"),
    ediId: pa.getString("edi_id"),
    ediQualifier: pa.getString("edi_qualifier"),
    // the partner's contact: shown since 2026-11-24 (decided by the user, "for the moment")
    contact: {
      name: pa.getString("contact_name"),
      email: pa.getString("contact_email"),
      phone: pa.getString("contact_phone"),
    },
  }
}

// the firm: its name and country only (no address, no contact)
function aiCompany(app) {
  const c = app.findRecordsByFilter("company", "1=1", "created", 1, 0)[0]
  return c ? { name: c.getString("name"), country: c.getString("country") } : null
}

function aiIdentity(i) {
  return { as2Id: i.getString("as2_id"), name: i.getString("name"), active: i.getBool("active") }
}

function aiMappingsById(app) {
  const out = {}
  for (const m of app.findAllRecords("mappings")) out[m.id] = aiMapping(m)
  return out
}

routerAdd("GET", "/api/ai/edi-overview", (e) => {
  const mappings = aiMappingsById(e.app)
  const partners = e.app.findRecordsByFilter("partners", "1=1", "code", 0, 0).map((pa) => ({
    ...aiPartner(pa),
    flows: aiFlows(pa.getString("code")),
  }))
  return e.json(200, {
    company: aiCompany(e.app),
    partners,
    mappings: Object.values(mappings).map((m) => ({ name: m.name, target: m.target, version: m.version, activeVersion: m.activeVersion })),
    as2Identities: e.app.findRecordsByFilter("as2_identities", "1=1", "as2_id", 0, 0).map(aiIdentity),
    counts: {
      partners: partners.length,
      flows: partners.reduce((n, p) => n + p.flows.length, 0),
      mappings: Object.keys(mappings).length,
    },
  })
}, $apis.requireSuperuserAuth())

// {partner}: a partner's code, id or part of its name.
routerAdd("GET", "/api/ai/partners/{partner}", (e) => {
  const q = e.request.pathValue("partner").trim()
  const found = e.app.findRecordsByFilter("partners", "id = {:q} || code = {:q} || name ~ {:q}", "code", 0, 0, { q })
  if (!found.length) return e.json(404, { message: `No partner matches "${q}". edi_overview lists them all.` })
  if (found.length > 1) {
    return e.json(200, { message: `${found.length} partners match "${q}": ask which one.`, matches: found.map(aiPartner) })
  }
  const pa = found[0]
  return e.json(200, {
    partner: { ...aiPartner(pa), created: pa.getString("created"), updated: pa.getString("updated") },
    flows: aiFlows(pa.getString("code")),
    as2: {
      ourIdentities: e.app.findRecordsByFilter("as2_identities", "1=1", "as2_id", 0, 0).map(aiIdentity),
      partnerSettings: {
        as2Id: pa.getString("as2_id") || null,
        certificate: pa.getString("as2_certificate") ? "on file (its messages must be signed)" : "none (its messages must not be signed)",
        url: "not in the app yet (needed for sending)",
      },
    },
  })
}, $apis.requireSuperuserAuth())

$mcp.addEndpoint({
  name: "edi_overview",
  title: "EDI overview",
  description:
    "The whole EDI setup at a glance: the company, its trading partners, each partner's flows (code files: which " +
    "message, how it starts, test or not, problems such as a broken file), the mappings and our AS2 " +
    "identities. Read-only.",
  method: "GET",
  path: "/api/ai/edi-overview",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
})

$mcp.addEndpoint({
  name: "partner_details",
  title: "Partner details",
  description:
    "One trading partner in detail: its EDI ID and qualifier (UNB), its contact (name, email, phone), its flows " +
    "(code files), and the AS2 setup. `partner` is the partner's code, id or part of its name; when " +
    "several partners match, the answer lists them (then ask which one). Read-only.",
  method: "GET",
  path: "/api/ai/partners/{partner}",
  inputSchema: {
    type: "object",
    required: ["partner"],
    properties: {
      partner: { type: "string", description: "The partner's code, id or part of its name, e.g. aza" },
    },
  },
  // a GET has no body
  request: ({ request }) => ({ ...request, body: undefined }),
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
})
