# Validation rules (Schematron compiled to XSLT)

Run by `pb_hooks/schematron.pb.wasm` (source `wasm/schematron`) through `/app/mappings/api/validate`.
The `.xsl` files are third-party and **not in git** (`.gitignore`) until their licences are noted for the public
repo; they are deployed with the app. `node tools/rules.cjs` gets all but
the Peppol file. Where they come from:

| file | from | licence |
|---|---|---|
| `xrechnung-3.0.2-ubl.xsl` | KoSIT `xrechnung-3.0.2-validator-configuration-2026-08-31.zip`, `resources/xrechnung/3.0.2/xsl/XRechnung-UBL-validation.xsl` | Apache 2.0 |
| (`en16931-ubl.xsl`, not deployed) | the same zip, `resources/ubl/2.1/xsl/EN16931-UBL-validation.xsl` (CEN rules) | EUPL 1.2 |
| `en16931-ubl-{model,syntax,codes}.xsl` | `en16931-ubl.xsl` split by `wasm/schematron/split-patterns.py … model=d17e40 syntax=d17e873 codes=d17e3320` (the app has 64 MB for everything; the whole file needs 37 MB, the largest part 22) | EUPL 1.2 |
| `peppol-t01-2024.11.xsl` | `phive-rules-peppol-3.2.10.jar` (Maven Central), `external/schematron/openpeppol/2024.11/xslt/PEPPOLBIS-T01.xslt` (OpenPeppol) | to check |
