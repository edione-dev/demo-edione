# EDI one (demo)

An app for EDI consultants: one firm exchanges orders, invoices and other messages with its trading partners. It runs on
[PocketOne](https://pocketone.dev), hosted on [PocketHost](https://pockethost.io).

Demo: https://demo.edione.dev

> A demo, not a finished product. No warranty; check everything yourself before you use it for real messages.

## What it does

- **Flows as code:** each partner's flows are small files,
  `flow(name).start(trigger).map(mapping).validate(rules).end(send)`, with their own tests ([FLOWS.md](FLOWS.md)).
- **Mappings:** rule tables from one format to another (XML, JSON, EDIFACT, UBL), with versions and a simulator.
- **Formats:** EDIFACT (read and write), X12 (syntax only), UBL and XRechnung, XML, JSON.
- **Validation:** XRechnung, EN 16931 and Peppol order rules (Schematron).
- **AS2:** receives signed and encrypted messages and answers with a signed MDN.
- **Message monitor:** input, output, answer and status of every message, stored encrypted.
- **MCP server:** an AI assistant can read the setup (`edi_overview`, `partner_details`).
- **Debugger:** breakpoints in the server code, in the browser.

## The mapping editor

![The mapping editor: the EDIFACT message ORDERS on the left, the XML schema on the right, lines between the mapped fields](docs/mapping-editor.png)

This is the editor in your own installation. The [demo](https://demo.edione.dev) shows less: for a mapping from or to
EDIFACT you see only a table of the mapped fields, not the editor. The full EDIFACT structure comes from the UN/CEFACT
directories, which have their own terms, so this project doesn't publish them. In your own installation you get them with
one command ([EDIFACT directories](#edifact-directories)). XML and JSON mappings open in the editor in the demo too.

## How it is built

| Folder | |
|---|---|
| `pb_hooks/` | the server: flows, conversion, AS2, WebAssembly programs (`*.pb.wasm`) |
| `pb_pages/app/` | the pages, with SAP Fiori styles (fundamental-styles, CSS only) |
| `pb_migrations/` | the tables |
| `wasm/` | the Rust sources of the WebAssembly programs |
| `tests/` | tests for Node: `node tests/<name>.cjs` |
| `tools/` | `unece.cjs`: gets an EDIFACT directory |

## Run it

1. Install PocketOne. AS2 and the validation need `node:wasi` and `Worker`, which releases up to 1.0.0-alpha.17 don't
   have; the rest of the app runs without them. PocketHost has both.
2. Set two secrets (environment variables, or the dashboard on PocketHost). Keep a copy: without them, stored messages
   and AS2 keys can't be read any more.
   - `DATA_KEY`: 32 characters, encrypts the stored messages. `openssl rand -hex 16`
   - `AS2_MASTER_KEY`: 32 bytes in base64, seals the AS2 private keys. `openssl rand -base64 32`
3. `pocketone serve` in this folder, or `pockethost deploy` for your own PocketHost instance.
4. Create a superuser and open `/app/`.

A new database has no partners yet. The example flows belong to a partner with the code `aza`: add it on the Partners
page. The three order-to-cash flows (`o2c-1-orders`, `o2c-2-desadv`, `o2c-3-invoic`: EDIFACT in, XML out) have their
mappings from the start; they need the EDIFACT directory D.96A (see below). `order-edifact` and `invoice-xrechnung` also
need their sample mappings (`pb_pages/app/mappings/_private/samples/`), saved on the Mappings page with the name and
version that the flow file asks for.

The flows in `pb_hooks/flows/` are examples. Some have `auth: "none"`: anyone can call them. Remove them, or give them a
role, before you use the app for real.

## A public demo (optional)

With the environment variable `DEMO_GUEST=1` the login page has a button "View the demo": a visitor looks around
without an account and can't change anything. It is off by default. Switch it on only for an instance whose data is made
for the public: names, notes and descriptions of partners, mappings and schemas are visible, and so are the partners'
pictures. Contacts, emails and request headers are not. A visitor sees only the messages that you mark: set the field
`demo` of a record in `messages` or `as2_messages` in the admin UI (marked messages aren't deleted after 30 days). What
is open is one list, in `pb_hooks/lib/guest.js`; everything else is closed.

A visitor can also send a test: a flow's page shows the command, with the visitor's own key in the header `X-Demo-Key`.
Only that visitor (and you) then sees the message.

## EDIFACT directories

The UN/CEFACT directories (D.96A, D.01B, …) aren't in this repository: they belong to the United Nations and have their
own terms. Without them the app starts, but the catalog lists no EDIFACT messages, and EDIFACT mappings don't run. Get
them for your own use (this needs only Node):

```sh
node tools/unece.cjs D96A                  # opens the UNECE download in your browser, waits for the zip, converts it
node tools/unece.cjs D96A ~/d96a.zip       # with a zip you already have
```

The browser is needed because unece.org refuses downloads by programs. The result is `pb_hooks/data/edifact/D96A.json`,
with all messages, segments and code lists of the directory; git ignores it. The examples and tests use D.96A. Restart
the app afterwards.

## Validation rules

The Schematron rules of KoSIT, CEN and OpenPeppol aren't in the repository either.
[`pb_hooks/data/schematron/README.md`](pb_hooks/data/schematron/README.md) says where they come from. A flow that
validates refuses its messages when the rules are missing.

## Tests and builds

`node tests/<name>.cjs` runs one test; a test that needs something you don't have says so and skips. `wasm/build.sh`
builds the two WebAssembly programs again (Rust 1.89 or later). The AS2 cryptography is its own library:
[edione-as2](https://github.com/edione-dev/edione-as2).

## License

[MIT](LICENSE) for this project's own code. Parts from others keep their licenses: [NOTICE](NOTICE).
