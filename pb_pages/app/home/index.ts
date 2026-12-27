// /app/home/: the app's home page. /app/, sign-in and the shell bar's brand open it.
//   - "Onboard your agent": a pill that copies a prompt (below) for the visitor's LLM (Claude, ChatGPT, …): what the
//     app is, how to connect to its MCP server, what to try first. No tokens and nothing private in it. The page puts
//     its own address in it (ORIGIN → location.origin), so it fits any host.
//     A guest of the public demo gets another prompt (guestPrompt): no MCP, but a ready curl command per test flow.
//   - one SAP card per page (fundamental-styles card.css): the page's icon, what it's for, a small live number.
module.exports = {
  get(ctx) {
    const app = ctx.app
    const guest = !!ctx.data.guest // of the public demo (pb_hooks/lib/guest.js)
    const guests = require(__hooks + "/lib/guest.js")
    const limits = require(__hooks + "/lib/limit.js").LIMITS
    const mine = guest ? guests.visible(ctx.data.guestHash) : null // the examples and the guest's own tests
    const count = (collection, filter) => {
      try { return filter ? app.findRecordsByFilter(collection, filter, "", 0, 0).length : app.countRecords(collection) } catch (_) { return null }
    }
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString().replace("T", " ")

    const lib = require(__hooks + "/lib/flows.js")
    const flows = lib.list().map((id) => ({ id, l: lib.load(id) }))
    // the test flows anyone may call (auth none): the prompt names them, so the LLM can try a flow at once
    const open = flows.filter((f) => !f.l.error && f.l.trigger.kind === "http" && f.l.trigger.auth === "none")
      .map((f) => "- POST ORIGIN/api/flows/" + f.id + ": " + f.l.info.name)

    const n = (v, one, many) => (v == null ? "" : v + " " + (v === 1 ? one : many))
    const failed = guest ? 0 : count("messages", "status = 'failed' && created >= '" + since + "'")
    const cards = [
      { href: "/app/messages/", icon: "email", title: "Messages", sub: "the message monitor",
        text: "Every message a flow received or sent: input, output, the partner's answer, the status.",
        counter: n(guest ? app.countRecords("messages", $dbx.exp(mine.sql, mine.params)) : count("messages"), "message", "messages"), alert: failed ? failed + " failed in 24 h" : "" },
      { href: "/app/partners/", icon: "group", title: "Partners", sub: "trading partners and their flows",
        text: "Who we exchange messages with, and each partner's flows (code), with their steps and tests.",
        counter: n(count("partners"), "partner", "partners") + " · " + n(flows.length, "flow", "flows") },
      { href: "/app/mappings/", icon: "switch-views", title: "Mappings", sub: "format to format",
        text: "Rule tables from one format to another (XML, JSON, EDIFACT, UBL), with versions, a simulator and validation.",
        counter: n(count("mappings"), "mapping", "mappings") },
      { href: "/app/mappings/structures/", icon: "tree", title: "Structures", sub: "the catalog of message formats",
        text: "EDIFACT messages, XSDs and JSON Schemas that mappings use as their source or destination.",
        counter: n(count("structures"), "structure", "structures") },
      { href: "/app/roles/", icon: "key", title: "Roles", sub: "who may call our flows",
        text: "The partners' and systems' roles and their API tokens (a flow's http trigger names a role).",
        counter: n(count("senders"), "role", "roles") },
      { href: "/app/as2/", icon: "line-chart", title: "AS2 monitor", sub: "signed and encrypted EDI over HTTP",
        text: "AS2 messages with their signatures, encryption and receipts (MDN).",
        counter: n(count("as2_messages", guest ? "demo = true" : ""), "message", "messages") },
      { href: "/app/debug/", icon: "wrench", title: "Debugger", sub: "the hooks debugger (new tab)", newTab: true,
        text: "The server code (hooks, flows) with breakpoints: step through a flow while a message runs.",
        counter: "" },
    ]

    const prompt = guest ? guestPrompt(flows, ctx.data.guestKey, guests, limits) : [
      "Help me try Demo EdiOne, a demo EDI app for consultants: ORIGIN/app",
      "",
      "What it is: one firm (the company) exchanges business messages (orders, invoices, price catalogs) with its trading partners.",
      "A partner's flows are code files (pb_hooks/flows/<partner>/<name>.flow.js), each one a chain:",
      "flow(name).start(trigger).map(step or mapping).validate(rules).end(send). Mappings (format to format) live on the Mappings page.",
      "Formats: EDIFACT, X12 (syntax only, positional JSON), UBL / XRechnung (checked with the official EN 16931 and KoSIT rules), XML, JSON.",
      "",
      "Connect to the app's MCP server: ORIGIN/mcp (HTTP transport; the user signs in when asked).",
      "In Claude Code: claude mcp add --transport http demo-edione ORIGIN/mcp",
      "Then, in this order:",
      "1. edi_overview: the big picture (company, partners, flows, mappings).",
      "2. partner_details for one partner: its flows and their steps.",
      "",
      ...(open.length ? ["Test flows anyone may call (no token, mock systems only), e.g. with curl:", ...open,
        "At most " + limits.caller.minute + " calls a minute. Send no real data.", ""] : []),
      "Pages: Messages (the monitor), Partners (partners and their flows), Mappings, Structures (message formats), Roles (API tokens), AS2 monitor, Debugger.",
      "",
      "Rules: prefer the app's own tools (edi_*, partner_*: they only read) over the generic pb_* tools. Don't change tables, settings or other people's data.",
      "Never put a password, token or key in a flow, a mapping or a message. It is a demo: the data may be reset.",
      "",
      "Start by telling me in three sentences what this app does, then suggest three things to try.",
    ].join("\n")

    const closed = ["/app/roles/", "/app/debug/"] // not for guests
    return { email: ctx.data.user ? ctx.data.user.email() : "", cards: guest ? cards.filter((c) => !closed.includes(c.href)) : cards, prompt }
  },
}

// The prompt for a guest of the public demo. Their AI has no account: it can only call the open test flows, so it gets
// a command with an example for each. It can't open the pages (they need the guest's cookie): the user does.
const REPO = "https://github.com/edione-dev/demo-edione"
function guestPrompt(flows, key, guests, limits) {
  const tests = flows.filter((f) => !f.l.error).map((f) => ({ id: f.id, name: f.l.info.name, trial: guests.trial(f.l.def, key) })).filter((f) => f.trial)
  const has = (id) => tests.some((f) => f.id === id)
  const ideas = [
    ...(has("aza/o2c-1-orders") && has("aza/o2c-2-desadv") && has("aza/o2c-3-invoic")
      ? ["Order to cash: send the order, the despatch advice and the invoice (o2c-1, o2c-2, o2c-3) and compare the three XML answers. What was ordered, sent and billed?"] : []),
    ...(has("aza/invoice-xrechnung")
      ? ["A wrong invoice: send the invoice example, then again with the buyer's country \"ZZ\". The answer is 422 with the official rules that failed. Explain them."] : []),
    ...(has("aza/x12-json") ? ["X12: send the price catalog, then again with a wrong segment count in SE. What does the app check?"] : []),
  ]
  return [
    "Help me try Demo EdiOne, a demo EDI app for consultants. I am a guest of the public demo: I can look around, but I have no account.",
    "",
    "What it is: one firm (the company) exchanges business messages (orders, invoices, price catalogs) with its trading partners.",
    "Each partner has flows: a message comes in, is mapped to another format, can be checked against rules, and is sent on or answered.",
    "Formats: EDIFACT, X12 (syntax only), UBL / XRechnung (checked with the official EN 16931 and KoSIT rules), XML, JSON.",
    "",
    "How we work together:",
    "- You send test messages with the curl commands below. If you can't run commands, give them to me one at a time: I run them and paste the answer.",
    "- You can't open the app's pages (they need my browser). Tell me which page to open and what to look for:",
    "  ORIGIN/app/messages/ (my test messages: input, output, status), ORIGIN/app/partners/ (partners and their flows),",
    "  ORIGIN/app/mappings/ (the mapping rules), ORIGIN/app/mappings/structures/ (message formats), ORIGIN/app/as2/ (AS2 examples).",
    ...(key ? ["- The header " + guests.HEADER + " in the commands is my key in this demo: only with it do I see the message in Messages."] : []),
    "- At most " + limits.caller.minute + " calls a minute. Send only made-up data, never a password or a token: the operators can read it, and it may be deleted.",
    "",
    ...(ideas.length ? ["Three things to try:".replace("Three", ["", "One", "Two", "Three"][ideas.length]), ...ideas.map((x, i) => (i + 1) + ". " + x), ""] : []),
    ...(tests.length ? ["The test flows, each with an example (mock systems only):", "", ...tests.flatMap((f) => ["## " + f.name, f.trial.command, ""])] : []),
    "My own copy: the app is open source (MIT), " + REPO + ". It runs on PocketOne (https://pocketone.dev), one program without other servers.",
    "If I want my own copy, first ask me where: on this computer (free, only I can open it) or on PocketHost (on the internet, a paid service).",
    "Then read " + REPO + "/blob/main/INSTALL.md and guide me step by step. Ask me before you install anything. I create accounts and type passwords myself.",
    "The flows' code is there too: pb_hooks/flows/<partner>/<name>.flow.js, explained in FLOWS.md.",
    "",
    "Start by telling me in three sentences what this app does, then ask me what I want: try something from the list, or set up my own copy.",
  ].join("\n")
}
