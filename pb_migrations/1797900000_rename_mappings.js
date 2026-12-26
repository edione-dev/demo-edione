/// <reference path="../types.d.ts" />

// The Converter page is the Mappings page now (2026-12-05): its tables are renamed to match.
//   converter_mappings → mappings, converter_mapping_versions → mapping_versions
// The records stay (the versions point to their mapping by id). The indexes follow the new names.
const RENAMES = [["converter_mappings", "mappings"], ["converter_mapping_versions", "mapping_versions"]]

function rename(app, from, to) {
  const c = app.findCollectionByNameOrId(from)
  c.name = to
  // keep the current indexes, with the table's (and the index's) new name
  c.indexes = c.indexes.map((i) => i.replace(new RegExp("\\bidx_" + from + "(?=_|\\b)", "g"), "idx_" + to).replace(new RegExp("\\b" + from + "\\b", "g"), to))
  app.save(c)
}

migrate(
  (app) => { for (const [from, to] of RENAMES) rename(app, from, to) },
  (app) => { for (const [from, to] of RENAMES) rename(app, to, from) },
)
