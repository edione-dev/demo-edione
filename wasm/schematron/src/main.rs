// schematron: Schematron rules compiled to XSLT, run on a document, for $wasm on PocketOne (a WASI program: input
// on stdin, output on stdout).
//
//   validate { rules, xml } -> { valid, errors: [finding], warnings: [finding], fired }
//     rules: a compiled Schematron (XSLT 2.0/3.0 that writes SVRL), e.g. KoSIT's XRechnung-UBL-validation.xsl,
//            CEN's EN16931-UBL-validation.xsl, Peppol's PEPPOLBIS-T01.xslt
//     finding: { id, flag, location, text, test }: a failed assert or a successful report of the SVRL
//     errors: flag fatal or error (or none); warnings: any other flag (warning, information)
//     valid: no errors; fired: the number of rules that fired (svrl:fired-rule)
//
// The engine is xmloom (XSLT 3.0 / XPath 3.1 in pure Rust), which gave Saxon-HE's findings on every one of our
// tests (converter.md section 22). A closed box: no files, network or clock; the caller gives the rules.
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Read;

fn fail(code: &str, message: &str) -> ! {
    eprint!("{}", json!({ "code": code, "message": message }));
    std::process::exit(1)
}

#[derive(Deserialize)]
struct Input {
    rules: String,
    xml: String,
}

const SVRL: &str = "http://purl.oclc.org/dsdl/svrl";

// Memory: P1 gives a call 32 MB (heap, stack, input). The CEN rules (1 MB of XSLT) need most of it, so every
// text is dropped as soon as it has been read: the raw input after parsing it, the rules after compiling them.
fn validate(input: Input) -> Value {
    use xmloom::{xdm::item::Item, xml::parser::parse_str, xslt};
    let Input { rules, xml } = input;
    let sheet = xslt::compile_stylesheet(&rules, &Default::default())
        .unwrap_or_else(|e| fail("bad_rules", &format!("the rules don't compile: {e:?}")));
    drop(rules);
    let doc = parse_str(&xml).unwrap_or_else(|e| fail("bad_xml", &format!("the document isn't well-formed XML: {e:?}")));
    drop(xml);
    let mut t = xslt::Transform::new(sheet);
    t.source = Some(Item::Node(doc.root()));
    let svrl = t
        .run()
        .unwrap_or_else(|e| fail("rules_failed", &format!("running the rules failed: {e:?}")))
        .serialize()
        .unwrap_or_else(|e| fail("rules_failed", &format!("the report can't be written: {e:?}")));
    report(&svrl)
}

// the SVRL report as JSON
fn report(svrl: &str) -> Value {
    let doc = roxmltree::Document::parse(svrl).unwrap_or_else(|e| fail("bad_report", &format!("the rules didn't write SVRL: {e}")));
    let (mut errors, mut warnings, mut fired) = (vec![], vec![], 0);
    for n in doc.descendants().filter(|n| n.is_element() && n.tag_name().namespace() == Some(SVRL)) {
        match n.tag_name().name() {
            "fired-rule" => fired += 1,
            "failed-assert" | "successful-report" => {
                let text = n
                    .children()
                    .find(|c| c.is_element() && c.tag_name().name() == "text")
                    .map(|c| c.descendants().filter(|d| d.is_text()).map(|d| d.text().unwrap_or("")).collect::<String>())
                    .unwrap_or_default();
                let flag = n.attribute("flag").unwrap_or("");
                let f = json!({
                    "id": n.attribute("id").unwrap_or(""),
                    "flag": flag,
                    "location": n.attribute("location").unwrap_or(""),
                    "text": text.split_whitespace().collect::<Vec<_>>().join(" "),
                    "test": n.attribute("test").unwrap_or(""),
                });
                if flag.is_empty() || flag == "fatal" || flag == "error" {
                    errors.push(f)
                } else {
                    warnings.push(f)
                }
            }
            _ => {}
        }
    }
    json!({ "valid": errors.is_empty(), "errors": errors, "warnings": warnings, "fired": fired })
}

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("--describe") => return print!("{}", include_str!("../manifest.json")),
        Some("validate") => {}
        other => fail("no_such_function", other.unwrap_or("")),
    }
    let mut raw = String::new();
    std::io::stdin().read_to_string(&mut raw).unwrap_or_else(|e| fail("bad_input", &format!("can't read the input: {e}")));
    let input: Input = serde_json::from_str(&raw).unwrap_or_else(|e| fail("bad_input", &format!("the input isn't {{ rules, xml }}: {e}")));
    drop(raw);
    print!("{}", validate(input));
}
