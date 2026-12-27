/// <reference path="../types.d.ts" />

// A new database: the mapping of the example flow aza/invoice-xrechnung, "Invoice JSON to XRechnung (UBL)", as version 2
// (the version the flow asks for), with its schemas: from pb_pages/app/mappings/_private/samples/. Only when the partner
// of the example flows is there; a mapping with the same name stays as it is. Going back removes nothing.
migrate((app) => {
  const NAME = "Invoice JSON to XRechnung (UBL)"
  try {
    app.findFirstRecordByFilter("partners", "code = 'aza'")
  } catch (_) {
    return
  }
  try {
    app.findFirstRecordByFilter("mappings", "name = {:n}", { n: NAME })
    return
  } catch (_) {}
  const S = require(`${__hooks}/lib/structures.js`)
  const read = (name) => toString($os.readFile(`${__hooks}/../pb_pages/app/mappings/_private/samples/${name}`))
  const m = JSON.parse(read("invoice-xrechnung-mapping.json"))
  const source = read(m.sourceName)
  const dest = read("ubl-invoice.bundle.json")
  const fields = {
    sourceName: m.sourceName, sourceXsd: source, sourceRoot: m.sourceRoot,
    sourceStructure: S.schemaRef(app, source, { fileName: m.sourceName, root: m.sourceRoot, mappingName: NAME, who: "" }),
    destName: m.destName, destXsd: dest, destRoot: m.destRoot,
    destStructure: S.schemaRef(app, dest, { fileName: m.destName, root: m.destRoot, mappingName: NAME, who: "" }),
    rules: m.rules, version: 2,
  }
  const r = new Record(app.findCollectionByNameOrId("mappings"))
  r.load(Object.assign({ name: NAME, description: "Our invoice (JSON) as an XRechnung (UBL Invoice), for the flow aza/invoice-xrechnung.", activeVersion: 2 }, fields))
  app.save(r)
  const v = new Record(app.findCollectionByNameOrId("mapping_versions"))
  v.load(Object.assign({ mapping: r.id, note: "" }, fields))
  app.save(v)
}, () => {})
