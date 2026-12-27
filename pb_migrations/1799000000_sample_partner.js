/// <reference path="../types.d.ts" />

// A new database: the partner of the example flows (pb_hooks/flows/aza/), and the mapping of order-edifact. Only when
// there are no partners yet; a mapping with the same name stays as it is. Going back removes nothing.
migrate((app) => {
  if (app.countRecords("partners") > 0) return
  const p = new Record(app.findCollectionByNameOrId("partners"))
  p.load({ code: "aza", name: "AZA Group", active: true })
  app.save(p)

  const S = require(`${__hooks}/lib/structures.js`)
  const read = (name) => toString($os.readFile(`${__hooks}/../pb_pages/app/mappings/_private/samples/${name}`))
  const m = JSON.parse(read("order-mapping.json"))
  try {
    app.findFirstRecordByFilter("mappings", "name = {:n}", { n: m.name })
    return
  } catch (_) {}
  const xsd = read(m.sourceName)
  const fields = {
    sourceName: m.sourceName, sourceXsd: xsd, sourceRoot: m.sourceRoot,
    sourceStructure: S.schemaRef(app, xsd, { fileName: m.sourceName, root: m.sourceRoot, mappingName: m.name, who: "" }),
    target: m.target, destStructure: S.refOfTarget(m.target), rules: m.rules, version: 1,
  }
  const r = new Record(app.findCollectionByNameOrId("mappings"))
  r.load(Object.assign({ name: m.name, description: "The example order (samples/order.xml) as an EDIFACT ORDERS message.", activeVersion: 1 }, fields))
  app.save(r)
  const v = new Record(app.findCollectionByNameOrId("mapping_versions"))
  v.load(Object.assign({ mapping: r.id, note: "" }, fields))
  app.save(v)
}, () => {})
