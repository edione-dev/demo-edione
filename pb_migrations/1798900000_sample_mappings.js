/// <reference path="../types.d.ts" />

// The mappings of the order-to-cash flows (pb_hooks/flows/aza/o2c-*.flow.js), so that the flows work on a new
// instance too: from pb_pages/app/mappings/_private/samples/*-mapping.json. A mapping with the same name stays as it
// is. Going back removes nothing: the mappings may have new versions by then.
migrate((app) => {
  const S = require(`${__hooks}/lib/structures.js`)
  const read = (name) => toString($os.readFile(`${__hooks}/../pb_pages/app/mappings/_private/samples/${name}`))
  for (const file of ["order-edi-mapping.json", "desadv-mapping.json", "invoic-mapping.json"]) {
    const m = JSON.parse(read(file))
    try {
      app.findFirstRecordByFilter("mappings", "name = {:n}", { n: m.name })
      continue
    } catch (_) {}
    const xsd = read(m.destName)
    const fields = {
      sourceMessage: m.sourceMessage, sourceStructure: S.refOfTarget(m.sourceMessage),
      destName: m.destName, destXsd: xsd, destRoot: m.destRoot,
      destStructure: S.schemaRef(app, xsd, { fileName: m.destName, root: m.destRoot, mappingName: m.name, who: "" }),
      rules: m.rules, version: 1,
    }
    const r = new Record(app.findCollectionByNameOrId("mappings"))
    r.load(Object.assign({ name: m.name, description: m.description, activeVersion: 1 }, fields))
    app.save(r)
    const v = new Record(app.findCollectionByNameOrId("mapping_versions"))
    v.load(Object.assign({ mapping: r.id, note: m.note }, fields))
    app.save(v)
  }
}, () => {})
