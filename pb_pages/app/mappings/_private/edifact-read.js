// EDIFACT as a mapping's SOURCE (step 4, part 2 of the catalog plan, converter.md): reads an interchange (or one
// bare message) and places every segment in its group, with the message's structure from the structures catalog
// (pb_hooks/lib/structures.js expand: the same tree the destination side shows). Runs in the browser
// (window.EdifactRead), Node and P1 (the flows), like source.js.
//
//   EdifactRead.schemaTree(structure)   -> the message as xsd.js nodes, for the editor's source tree
//   EdifactRead.read(text, structure)   -> { data, warnings, envelope }   (the object the rules read)
//
// The object, by the names of the tree (the same naming as engine.js namesOf, without the prefixes):
//   { UNH: { "0062": "1", S009: { "0065": "ORDERS", … } }, BGM: { C002: { "1001": "220" }, "1004": "PO-4711" },
//     DTM: [ { C507: { "2005": "137", "2380": "20261114", "2379": "102" } } ],          (DTM may repeat: a list)
//     SG2: [ { NAD: { "3035": "BY", C082: { "3039": "4012345000009", "3055": "9" } } }, … ], … }
// A segment or group that may repeat (max > 1) is always a list; an empty value is left out. A data element that
// repeats in place (FTX C108 4440 ×5) is a list of its values. A later, separate repeat of the same id in one
// parent gets "_2" (1131_2), as in the writer's EDIFACT-XML. So the rules' paths read like the source tree:
// "SG2[].NAD.C082.3039", and on a group SG2 a forEach gives one destination instance per NAD.
;(function (root) {
  "use strict"

  const keyOf = (n) => (n.type === "segment" ? n.tag : n.id)

  // the names of a parent's children: consecutive repeats share one name (and become a list), a later repeat
  // gets a suffix. -> [{ name, nodes: [child…] }] in order
  function slots(parent) {
    const out = []
    const seen = {}
    let last = null
    for (const c of parent.children || []) {
      const base = keyOf(c)
      if (last && last.base === base && c.type === "element") {
        last.nodes.push(c)
        continue
      }
      seen[base] = (seen[base] || 0) + 1
      last = { base, name: seen[base] > 1 ? base + "_" + seen[base] : base, nodes: [c] }
      out.push(last)
    }
    return out
  }

  /* the editor's source tree: xsd.js nodes { kind, name, min, max, type, details, doc, facets, children } */

  function facetsOf(format) {
    const m = /^(a|n|an)(\.\.)?(\d+)$/.exec(format || "")
    if (!m) return {}
    const f = { base: m[1] === "n" ? "decimal" : "string" }
    if (m[1] !== "n") f[m[2] ? "maxLength" : "length"] = Number(m[3])
    return f
  }
  function schemaTree(structure) {
    const node = (slot) => {
      const n = slot.nodes[0]
      const max = slot.nodes.length > 1 ? slot.nodes.length : n.max === Infinity || n.max == null ? Infinity : n.max
      if (n.type === "element") {
        return { kind: "element", name: slot.name, min: n.min, max, type: n.format || "", details: n.format || "", doc: n.name || "", facets: facetsOf(n.format), children: [] }
      }
      const kind = n.type === "group" ? "group" : n.type === "segment" ? "segment" : "composite"
      return { kind: "element", name: slot.name, min: n.min, max, type: kind, details: "", doc: n.name || "", children: slots(n).map(node) }
    }
    return { kind: "element", name: structure.message, min: 1, max: 1, type: "message", details: structure.name || "", doc: "EDIFACT " + (structure.name || structure.message), children: slots({ children: structure.tree }).map(node) }
  }

  /* parsing: UNA, release character, segments, elements, components */

  function parse(text) {
    let t = String(text || "").replace(/^﻿/, "")
    let comp = ":", elem = "+", rel = "?", seg = "'"
    t = t.replace(/^\s+/, "")
    if (t.startsWith("UNA")) {
      comp = t[3]
      elem = t[4]
      rel = t[6] === " " ? "" : t[6]
      seg = t[8]
      t = t.slice(9)
    }
    const segments = []
    let cur = [[""]] // elements -> components
    let started = false
    for (let i = 0; i < t.length; i++) {
      const ch = t[i]
      if (rel && ch === rel && i + 1 < t.length) {
        cur[cur.length - 1][cur[cur.length - 1].length - 1] += t[++i]
        started = true
        continue
      }
      if (ch === seg) {
        segments.push(cur)
        cur = [[""]]
        started = false
        continue
      }
      if (!started && (ch === "\n" || ch === "\r" || ch === "\t" || ch === " ")) continue // between segments
      started = true
      if (ch === elem) cur.push([""])
      else if (ch === comp) cur[cur.length - 1].push("")
      else cur[cur.length - 1][cur[cur.length - 1].length - 1] += ch
    }
    if (started && cur.some((e) => e.some((c) => c !== ""))) segments.push(cur)
    return segments.map((s) => ({ tag: s[0][0], elements: s.slice(1) }))
  }

  /* placing the segments in the structure */

  // one segment's values by the segment node's children (positions)
  function segmentObject(node, elements) {
    const obj = {}
    let i = 0 // the element position in the segment
    for (const slot of slots(node)) {
      const vals = []
      for (const n of slot.nodes) {
        const comps = elements[i++] || []
        if (n.type === "element") {
          if (comps[0] !== undefined && comps[0] !== "") vals.push(comps[0])
        } else {
          const c = {}
          let j = 0
          for (const cs of slots(n)) {
            const cv = []
            for (let k = 0; k < cs.nodes.length; k++) {
              const v = comps[j++]
              if (v !== undefined && v !== "") cv.push(v)
            }
            if (cv.length) c[cs.name] = cs.nodes.length > 1 ? cv : cv[0]
          }
          if (Object.keys(c).length) vals.push(c)
        }
      }
      if (vals.length) obj[slot.name] = slot.nodes.length > 1 ? vals : vals[0]
    }
    return obj
  }

  // reads segs[pos…] into obj by the children of a group (or the message); from: the first child to try (a group's
  // trigger segment is already read). Returns the next position.
  function place(children, segs, pos, obj, from, warnings) {
    const names = slots({ children })
    for (let ci = from; ci < children.length; ci++) {
      const n = children[ci]
      const name = names.find((s) => s.nodes.includes(n)).name
      const many = n.max > 1
      let count = 0
      if (n.type === "segment") {
        while (pos < segs.length && segs[pos].tag === n.tag && count < n.max) {
          const v = segmentObject(n, segs[pos].elements)
          if (many) (obj[name] = obj[name] || []).push(v)
          else obj[name] = v
          pos++
          count++
        }
      } else if (n.type === "group") {
        const trigger = n.children[0]
        while (pos < segs.length && segs[pos].tag === trigger.tag && count < n.max) {
          const g = {}
          g[slots(n)[0].name] = trigger.max > 1 ? [segmentObject(trigger, segs[pos].elements)] : segmentObject(trigger, segs[pos].elements)
          pos = place(n.children, segs, pos + 1, g, 1, warnings)
          if (many) (obj[name] = obj[name] || []).push(g)
          else obj[name] = g
          count++
        }
      }
    }
    return pos
  }

  // -> { data, warnings, envelope: { sender, recipient, reference } | null }
  function read(text, structure) {
    const all = parse(text)
    if (!all.length) throw new Error("No EDIFACT segments: the text is empty, or it isn't EDIFACT.")
    const warnings = []
    let envelope = null
    const unb = all.find((s) => s.tag === "UNB")
    if (unb) {
      const e = unb.elements
      envelope = { syntax: (e[0] || [])[0] || "", sender: (e[1] || [])[0] || "", recipient: (e[2] || [])[0] || "", reference: (e[4] || [])[0] || "" }
    }
    const start = all.findIndex((s) => s.tag === "UNH")
    if (start < 0) throw new Error("No UNH: the text has no EDIFACT message.")
    let end = all.findIndex((s, i) => i > start && s.tag === "UNT")
    if (end < 0) {
      warnings.push("No UNT after UNH: the message is read to the end of the text.")
      end = all.length - 1
    }
    if (all.slice(end + 1).some((s) => s.tag === "UNH")) warnings.push("The interchange has more than one message: only the first is read.")
    const segs = all.slice(start, end + 1)
    const type = ((segs[0].elements[1] || [])[0] || "")
    const version = ((segs[0].elements[1] || [])[1] || "") + ":" + ((segs[0].elements[1] || [])[2] || "")
    if (type && type !== structure.message) throw new Error(`The message is ${type}; the mapping's source is ${structure.message}.`)
    if (structure.version && version !== ":" && version !== structure.version) warnings.push(`The message is ${type} ${version}; the source structure is ${structure.version}.`)
    const data = {}
    const pos = place(structure.tree, segs, 0, data, 0, warnings)
    if (pos < segs.length) {
      const s = segs[pos]
      throw new Error(`Segment ${pos + 1} (${s.tag}) isn't where the ${structure.message} structure allows it: the message can't be read from there on.`)
    }
    const unt = all[end]
    if (unt && unt.tag === "UNT" && Number((unt.elements[0] || [])[0]) !== segs.length) warnings.push(`UNT counts ${(unt.elements[0] || [])[0]} segments; the message has ${segs.length}.`)
    return { data, warnings: warnings.slice(0, 50), envelope }
  }

  const api = { parse, read, schemaTree, slots }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.EdifactRead = api
})(typeof window !== "undefined" ? window : globalThis)
//# sourceURL=app/mappings/edifact-read.js
