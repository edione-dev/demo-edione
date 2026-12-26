#!/usr/bin/env python3
# Splits a Schematron compiled by SchXslt (like CEN's EN16931-UBL-validation.xsl in KoSIT's XRechnung configuration)
# into one file per pattern, so that each fits in P1's 32 MB per WASM call (converter.md section 23).
#   python3 wasm/schematron/split-patterns.py <compiled.xsl> <out-prefix> name=patternId ...
#   e.g. … EN16931-UBL-validation.xsl pb_hooks/data/schematron/en16931-ubl model=d17e40 syntax=d17e873 codes=d17e3320
# Each rule template (mode of the pattern group) belongs to one pattern (<schxslt:rule pattern="…">): a part keeps
# its pattern's templates and its <schxslt:pattern> declaration and drops the others'. Together the parts give the
# same findings as the whole file (tests/schematron-wasm.cjs compares them with Saxon on the whole file).
import re, sys

src, prefix, parts = sys.argv[1], sys.argv[2], [a.split("=", 1) for a in sys.argv[3:]]
s = open(src, encoding="utf-8").read()
END = "\n   </xsl:template>"
spans = []
for m in re.finditer(r'\n   <xsl:template match="[^"]*"\s+priority="\d+"\s+mode="[^"#]+">', s):
    b = s.index(END, m.start()) + len(END)
    pats = set(re.findall(r'<schxslt:rule pattern="([^"]+)"', s[m.start():b]))
    if len(pats) != 1:
        sys.exit(f"a rule template at {m.start()} belongs to {len(pats)} patterns: can't split")
    spans.append((m.start(), b, pats.pop()))
every = {p for _, _, p in spans}
asked = {p for _, p in parts}
if asked != every:
    sys.exit(f"patterns in the file: {sorted(every)}; asked: {sorted(asked)}")
for name, keep in parts:
    out, pos = [], 0
    for a, b, p in spans:
        out.append(s[pos:a])
        pos = b
        if p == keep:
            out.append(s[a:b])
    out.append(s[pos:])
    t = "".join(out)
    for p in every - {keep}:
        t, n = re.subn(r'\n\s*<schxslt:pattern id="%s">[\s\S]*?</schxslt:pattern>' % re.escape(p), "", t, count=1)
        if n != 1:
            sys.exit(f"no <schxslt:pattern id={p}> declaration")
    open(f"{prefix}-{name}.xsl", "w", encoding="utf-8").write(t)
    print(f"{prefix}-{name}.xsl: {len(t) // 1024} KB")
