// The function catalog for mapping expressions: { "fn": "<name>", "args": [ ... ] }.
// Started from edi_converter (pb_hooks/lib/mapping/functions.js); runs in the browser (window.ConvFunctions), in Node
// and in PocketPages (module.exports). edifact.number is copied in below.
//
// The catalog (2026-11-22): every function is pure (same arguments + context -> same result), has a group, a
// description, typed arguments and examples. The first argument is the value on the arc (the pipeline's value).
// The examples are also the tests (tests/functions.cjs). In a pipeline the value goes into argument `pipeArg`
// (default 0, the first); `pipeArg: null` = not usable as a step (it doesn't take a value: runDate, position). The same catalog drives the editor, the design-time checks
// and the AI agent (meta()). No regex from users, no clock: runDate reads the run's date from the context.
;(function (root) {
//
// Every function gets its evaluated arguments and a context object
// ({ position, valueMaps, codeLists, runDate, error }). Missing values are "empty" (undefined,
// null, '' or []); most functions return '' when a required argument is empty,
// so a segment fed only by empty values is not written.
// `meta` describes each function for the mapping editor (functionMeta).

// edifact.number from edi_converter's lib/edifact.js: "." as decimal mark, no exponent, no trailing zeros
const edifact = {
  number(value, maxDecimals) {
    const fixed = Number(value).toFixed(maxDecimals === undefined ? 6 : maxDecimals)
    return fixed.indexOf('.') === -1 ? fixed : fixed.replace(/\.?0+$/, '')
  },
}

function isEmpty(value) {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)
}

const toNumber = (value) => (typeof value === 'number' ? value : Number(value))

// Splits text into at most `max` parts of `size` chars, at spaces when possible.
// Text that doesn't fit in `max` parts is dropped.
function chunks(value, size, max) {
  const out = []
  let rest = value
  while (rest.length && out.length < max) {
    if (rest.length <= size) {
      out.push(rest)
      break
    }
    const cut = rest.lastIndexOf(' ', size)
    const at = cut > 0 ? cut : size
    out.push(rest.slice(0, at))
    rest = rest.slice(cut > 0 ? at + 1 : at)
  }
  return out
}

// Date patterns use yyyy, yy, MM, dd, HH, mm, ss; anything else is literal.
const DATE_TOKENS = /yyyy|yy|MM|dd|HH|mm|ss/g

// ISO 8601 / xs:date / xs:dateTime: 2026-11-21, 2026-11-21T10:30, 2026-11-21T10:30:00.123+01:00. The time is taken
// as written (an offset or Z is accepted and not applied): EDIFACT dates are the partners' local times.
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/

function parseDate(value, pattern) {
  if (pattern === 'iso') {
    const m = ISO.exec(String(value).trim())
    if (!m) return null
    return checkDate({ yyyy: +m[1], MM: +m[2], dd: +m[3], HH: +(m[4] || 0), mm: +(m[5] || 0), ss: +(m[6] || 0) })
  }
  const fields = {}
  let re = ''
  let last = 0
  pattern.replace(DATE_TOKENS, (token, at) => {
    re += pattern.slice(last, at).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d{' + token.length + '})'
    fields[Object.keys(fields).length] = token
    last = at + token.length
    return token
  })
  re += pattern.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp('^' + re + '$').exec(String(value))
  if (!m) return null
  const parts = { yyyy: 1970, MM: 1, dd: 1, HH: 0, mm: 0, ss: 0 }
  Object.keys(fields).forEach((i) => {
    const token = fields[i]
    const n = Number(m[Number(i) + 1])
    if (token === 'yy') parts.yyyy = 2000 + n
    else parts[token] = n
  })
  return checkDate(parts)
}

// the parts, if they are a real date and time (no 31 February), else null
function checkDate(parts) {
  const d = new Date(Date.UTC(parts.yyyy, parts.MM - 1, parts.dd, parts.HH, parts.mm, parts.ss))
  const same = d.getUTCFullYear() === parts.yyyy && d.getUTCMonth() === parts.MM - 1 && d.getUTCDate() === parts.dd
    && d.getUTCHours() === parts.HH && d.getUTCMinutes() === parts.mm && d.getUTCSeconds() === parts.ss
  return same ? parts : null
}

function printDate(parts, pattern) {
  const pad = (n, len) => String(n).padStart(len, '0')
  return pattern.replace(DATE_TOKENS, (token) => {
    if (token === 'yyyy') return pad(parts.yyyy, 4)
    if (token === 'yy') return pad(parts.yyyy % 100, 2)
    return pad(parts[token], 2)
  })
}

// Transliteration, as edi_converter's lib/edifact.js does it: diacritics off, a few letters spelled out; UNOA is
// upper case only.
const TRANSLIT = { ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', œ: 'oe', Œ: 'OE' }
function transliterate(text, syntax) {
  const s = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ßẞæÆøØłŁđĐœŒ]/g, (c) => TRANSLIT[c])
  return syntax === 'UNOA' ? s.toUpperCase() : s
}

// "1.234,50" with decimal mark "," -> 1234.5; "1,234.50" with "." -> 1234.5; spaces and ' as thousands separators.
function parseNumber(text, mark) {
  const other = mark === ',' ? '.' : ','
  const t = String(text).trim().split(other).join('').replace(/[\s']/g, '')
  const n = mark === ',' ? t.replace(',', '.') : t
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(n) ? Number(n) : NaN
}

// Rounds half away from zero like Math.round on the scaled value (the same
// arithmetic as the hand-written ORDERS mapping, so results stay identical).
function round(value, decimals) {
  const f = Math.pow(10, decimals)
  return Math.round(value * f) / f
}

/* Effects: what a function does to the value's shape, for the design-time checks (checks.js). A shape is what we
   know about a value before the run:
     { kind: "text" | "number" | "date" | "datetime" | "time" | "bool" | "unknown",
       maxLen, minLen, chars: "digits" | "numeric" (digits . -) | "letters" | "any", maxDigits,
       values: [known texts], datePattern, list (several values, for repeats), optional, code (a code, from a map) }
   effect(shapes, ctx): shapes are the arguments' shapes (a constant argument has `values: [it]`). */
const UNKNOWN = { kind: 'unknown' }
const constOf = (sh) => (sh && sh.values && sh.values.length === 1 ? sh.values[0] : undefined)
const numOf = (sh) => (constOf(sh) === undefined ? undefined : Number(constOf(sh)))
// the characters of two values together: digits + numeric = numeric; anything else mixed = any
function wider(a, b) {
  if (!a || !b) return 'any'
  if (a === b) return a
  if ((a === 'digits' && b === 'numeric') || (a === 'numeric' && b === 'digits')) return 'numeric'
  return 'any'
}
function charsOf(texts) {
  if (!texts.length) return undefined
  if (texts.every((t) => /^\d*$/.test(t))) return 'digits'
  if (texts.every((t) => /^-?\d*\.?\d*$/.test(t))) return 'numeric'
  if (texts.every((t) => /^[A-Za-z]*$/.test(t))) return 'letters'
  return 'any'
}
// the value as text, keeping what we know about its length and characters
const asText = (sh, extra) => Object.assign({ kind: 'text', maxLen: sh.maxLen, minLen: sh.minLen, chars: sh.chars, optional: sh.optional, list: sh.list }, extra || {})
// a date pattern's printed length and characters (yyyy=4, the other tokens 2, the rest literal)
const patternLen = (p) => String(p).replace(DATE_TOKENS, (t) => (t === 'yyyy' ? '0000' : '00')).length
const patternChars = (p) => (String(p).replace(DATE_TOKENS, '') === '' ? 'digits' : 'any')
function union(a, b) {
  if (!b) return a
  if (a.kind === 'unknown' || b.kind === 'unknown') return { kind: 'unknown', optional: a.optional || b.optional }
  return {
    kind: a.kind === b.kind ? a.kind : 'text',
    maxLen: a.maxLen != null && b.maxLen != null ? Math.max(a.maxLen, b.maxLen) : undefined,
    chars: wider(a.chars, b.chars),
    values: a.values && b.values ? a.values.concat(b.values) : undefined,
    optional: a.optional || b.optional,
  }
}
const textEffect = (S) => (S[0] && S[0].kind !== 'unknown' ? asText(S[0]) : Object.assign({}, UNKNOWN, { optional: S[0] && S[0].optional }))
const numberEffect = (S) => ({ kind: 'number', chars: 'numeric', optional: S.some((x) => x && x.optional) })

const arg = (name, type, desc) => ({ name: name, type: type, desc: desc })
// an example: the arguments (the value first) and the result; `error` when the function reports one
const ex = (args, result, error) => (error ? { args: args, result: result, error: error } : { args: args, result: result })
const text = (v) => (isEmpty(v) ? '' : String(v))

const FUNCTIONS = {
  concat: {
    pipeArg: 1,
    effect: (S) => {
      const parts = S.slice(1)
      const sep = String(constOf(S[0]) || '')
      const known = parts.every((x) => x && x.maxLen != null)
      return { kind: 'text', maxLen: known ? parts.reduce((a, x) => a + x.maxLen, 0) + sep.length * Math.max(0, parts.length - 1) : undefined,
        chars: parts.reduce((c, x) => wider(c, x && x.chars), sep ? charsOf([sep]) : parts[0] && parts[0].chars), optional: parts.every((x) => x && x.optional) }
    },
    group: 'text',
    examples: [ex([' ', 'Main', 'Street'], 'Main Street'), ex(['-', 'A', '', 'B'], 'A-B')],
    desc: 'Joins the values with an optional separator; empty values are skipped.',
    args: [arg('separator', 'string'), arg('values', 'any...')],
    returns: 'string',
    fn: (args) => args.slice(1).filter((v) => !isEmpty(v)).join(args[0] || ''),
  },
  substring: {
    effect: (S) => {
      const start = numOf(S[1]) || 0
      const len = numOf(S[2])
      const max = S[0].maxLen != null ? Math.max(0, S[0].maxLen - start) : undefined
      return asText(S[0], { maxLen: len != null ? (max != null ? Math.min(len, max) : len) : max, minLen: undefined, values: undefined })
    },
    group: 'text',
    examples: [ex(['ABCDEF', 2, 3], 'CDE'), ex(['ABCDEF', 4], 'EF')],
    desc: 'Part of a text: `length` characters starting at `start` (0-based).',
    args: [arg('text', 'string'), arg('start', 'number'), arg('length', 'number', 'optional')],
    returns: 'string',
    fn: (args) => (isEmpty(args[0]) ? '' : String(args[0]).substr(toNumber(args[1]) || 0, isEmpty(args[2]) ? undefined : toNumber(args[2]))),
  },
  upper: {
    effect: textEffect,
    group: 'text',
    examples: [ex(['abc'], 'ABC')],
    desc: 'Upper case.',
    args: [arg('text', 'string')],
    returns: 'string',
    fn: (args) => (isEmpty(args[0]) ? '' : String(args[0]).toUpperCase()),
  },
  split: {
    effect: (S) => asText(S[0], { maxLen: numOf(S[1]), minLen: undefined, list: true, values: undefined }),
    group: 'text',
    examples: [ex(['one two three', 7, 5], ['one two', 'three'])],
    desc: 'Splits a text into at most `max` parts of `size` characters, at spaces when possible. Maps onto repeated elements (e.g. FTX C108/4440).',
    args: [arg('text', 'string'), arg('size', 'number'), arg('max', 'number')],
    returns: 'string[]',
    fn: (args) => (isEmpty(args[0]) ? [] : chunks(String(args[0]), toNumber(args[1]), toNumber(args[2]))),
  },
  formatDate: {
    effect: (S) => {
      const to = constOf(S[2])
      return to === undefined ? { kind: 'text', optional: S[0].optional } : { kind: 'text', datePattern: to, maxLen: patternLen(to), minLen: patternLen(to), chars: patternChars(to), optional: S[0].optional }
    },
    group: 'date',
    examples: [ex(['2026-11-21', 'yyyy-MM-dd', 'yyyyMMdd'], '20261121'), ex(['2026-11-21T10:30:00+01:00', 'iso', 'yyyyMMddHHmm'], '202611211030'), ex(['2026-02-31', 'yyyy-MM-dd', 'yyyyMMdd'], '', 'formatDate')],
    desc: 'Converts a date between patterns (yyyy, yy, MM, dd, HH, mm, ss), e.g. yyyy-MM-dd -> yyyyMMdd. `from` may be "iso" for xs:date / xs:dateTime (the time as written; an offset is not applied). Impossible dates (31 February) are errors.',
    args: [arg('date', 'string'), arg('from', 'string'), arg('to', 'string')],
    returns: 'string',
    fn: (args, ctx) => {
      if (isEmpty(args[0])) return ''
      const parts = parseDate(args[0], String(args[1]))
      if (!parts) {
        ctx.error('formatDate: "' + args[0] + '" does not match ' + args[1])
        return ''
      }
      return printDate(parts, String(args[2]))
    },
  },
  formatNumber: {
    effect: (S) => ({ kind: 'number', chars: 'numeric', maxDigits: S[0].maxDigits, optional: S[0].optional }),
    group: 'number',
    examples: [ex([12.5, 4], '12.5'), ex(['3.14159', 2], '3.14')],
    desc: 'Formats a number with "." as decimal mark, at most `decimals` decimals, no trailing zeros.',
    args: [arg('number', 'number'), arg('decimals', 'number')],
    returns: 'string',
    fn: (args, ctx) => {
      if (isEmpty(args[0])) return ''
      const n = toNumber(args[0])
      if (isNaN(n)) {
        ctx.error('formatNumber: "' + args[0] + '" is not a number')
        return ''
      }
      return edifact.number(n, toNumber(args[1]))
    },
  },
  round: {
    effect: (S) => ({ kind: 'number', chars: 'numeric', maxDigits: S[0].maxDigits, optional: S[0].optional }),
    group: 'number',
    examples: [ex([2.345, 2], 2.35)],
    desc: 'Rounds to `decimals` decimals.',
    args: [arg('number', 'number'), arg('decimals', 'number')],
    returns: 'number',
    fn: (args) => (isEmpty(args[0]) ? '' : round(toNumber(args[0]), toNumber(args[1]))),
  },
  multiply: {
    effect: numberEffect,
    group: 'number',
    examples: [ex([3, 2.5], 7.5)],
    desc: 'Product of the values; empty if any value is empty.',
    args: [arg('values', 'number...')],
    returns: 'number',
    fn: (args) => (args.some(isEmpty) ? '' : args.reduce((a, b) => a * toNumber(b), 1)),
  },
  add: {
    effect: numberEffect,
    group: 'number',
    examples: [ex([3, 2.5], 5.5)],
    desc: 'Sum of the values; empty if any value is empty.',
    args: [arg('values', 'number...')],
    returns: 'number',
    fn: (args) => (args.some(isEmpty) ? '' : args.reduce((a, b) => a + toNumber(b), 0)),
  },
  sum: {
    effect: numberEffect,
    group: 'list',
    examples: [ex([[1, 2, '', 3]], 6)],
    desc: 'Sum of a list (e.g. from "map"); empty items are skipped. Adds in order, starting from 0.',
    args: [arg('list', 'number[]')],
    returns: 'number',
    fn: (args) => [].concat(args[0] === undefined ? [] : args[0]).filter((v) => !isEmpty(v)).reduce((a, b) => a + toNumber(b), 0),
  },
  count: {
    effect: () => ({ kind: 'number', chars: 'digits', maxDigits: 6 }),
    group: 'list',
    examples: [ex([['a', 'b', 'c']], 3), ex([''], 0)],
    desc: 'Number of items in a list (empty items included).',
    args: [arg('list', 'any[]')],
    returns: 'number',
    fn: (args) => (Array.isArray(args[0]) ? args[0].length : isEmpty(args[0]) ? 0 : 1),
  },
  exists: {
    effect: () => ({ kind: 'bool', values: ['true', 'false'] }),
    group: 'logic',
    examples: [ex(['x'], true), ex([''], false), ex([0], true)],
    desc: 'True if the value (or any item of a list) is not empty. 0 and false count as values.',
    args: [arg('value', 'any')],
    returns: 'boolean',
    fn: (args) => (Array.isArray(args[0]) ? args[0].some((v) => !isEmpty(v)) : !isEmpty(args[0])),
  },
  if: {
    effect: (S) => union(S[1] || UNKNOWN, S[2] || { kind: 'text', values: [''], maxLen: 0, optional: true }),
    group: 'logic',
    examples: [ex([true, 'Y', 'N'], 'Y'), ex(['', 'Y', 'N'], 'N')],
    desc: 'Returns `then` if the condition is true (or a non-empty value), otherwise `else`.',
    args: [arg('condition', 'any'), arg('then', 'any'), arg('else', 'any', 'optional')],
    returns: 'any',
    fn: (args) => (args[0] === true || (args[0] !== false && !isEmpty(args[0])) ? args[1] : args[2] === undefined ? '' : args[2]),
  },
  default: {
    effect: (S) => Object.assign(union(Object.assign({}, S[0], { optional: false }), S[1] || UNKNOWN), { optional: false }),
    group: 'logic',
    examples: [ex(['', 'PCE'], 'PCE'), ex(['KGM', 'PCE'], 'KGM')],
    desc: 'The value, or `fallback` if it is empty.',
    args: [arg('value', 'any'), arg('fallback', 'any')],
    returns: 'any',
    fn: (args) => (isEmpty(args[0]) ? args[1] : args[0]),
  },
  position: {
    pipeArg: null,
    effect: () => ({ kind: 'number', chars: 'digits', maxDigits: 6 }),
    group: 'list',
    examples: [],
    desc: 'Position (1-based) of the current item in the nearest forEach.',
    args: [],
    returns: 'number',
    fn: (args, ctx) => ctx.position,
  },
  valueMap: {
    pipeArg: 1,
    effect: (S, ctx) => {
      const map = (ctx && ctx.valueMaps || {})[constOf(S[0])]
      const values = map ? Object.keys(map).map((k) => String(map[k])) : null
      if (S[2] && values) values.push.apply(values, S[2].values || [])
      return values && values.length ? { kind: 'text', values: values, maxLen: Math.max.apply(null, values.map((v) => v.length)), chars: charsOf(values), code: true, optional: S[1].optional }
        : { kind: 'text', code: true, optional: S[1] && S[1].optional }
    },
    group: 'code',
    examples: [],
    desc: 'Looks the value up in a value map ({ from: to }). Unknown values give `fallback` (default empty) and an error.',
    args: [arg('map', 'string'), arg('value', 'string'), arg('fallback', 'string', 'optional')],
    returns: 'string',
    fn: (args, ctx) => {
      if (isEmpty(args[1])) return ''
      const map = (ctx.valueMaps || {})[args[0]]
      if (!map) {
        ctx.error('valueMap: unknown value map "' + args[0] + '"')
        return ''
      }
      if (Object.prototype.hasOwnProperty.call(map, String(args[1]))) return map[String(args[1])]
      if (args[2] === undefined) ctx.error('valueMap: "' + args[1] + '" not found in ' + args[0])
      return args[2] === undefined ? '' : args[2]
    },
  },

  // added 2026-11-22 (the catalog agreed with the user)

  trim: {
    effect: textEffect,
    group: 'text',
    examples: [ex(['  ABC  '], 'ABC')],
    desc: 'Removes spaces (and tabs, line breaks) at the start and the end.',
    args: [arg('text', 'string')],
    returns: 'string',
    fn: (args) => text(args[0]).trim(),
  },
  truncate: {
    effect: (S) => {
      const max = numOf(S[1])
      return asText(S[0], { maxLen: max == null ? S[0].maxLen : S[0].maxLen != null ? Math.min(S[0].maxLen, max) : max, values: undefined })
    },
    group: 'text',
    examples: [ex(['ABCDEFGH', 5], 'ABCDE'), ex(['ABC', 5], 'ABC')],
    desc: 'At most `max` characters; the rest is cut off (lost). Your explicit choice, so no warning; for long texts `split` keeps everything.',
    args: [arg('text', 'string'), arg('max', 'number')],
    returns: 'string',
    fn: (args) => text(args[0]).slice(0, Math.max(0, toNumber(args[1]) || 0)),
  },
  stripLeadingZeros: {
    effect: (S) => asText(S[0], { minLen: undefined, values: undefined }),
    group: 'text',
    examples: [ex(['00012345'], '12345'), ex(['0000'], '0'), ex(['-007'], '-7'), ex(['A007'], 'A007')],
    desc: 'Removes leading zeros from a number written as text; one zero stays ("0000" -> "0"). Text that does not start with digits is unchanged.',
    args: [arg('text', 'string')],
    returns: 'string',
    fn: (args) => text(args[0]).replace(/^([-+]?)0+(?=\d)/, '$1'),
  },
  padLeft: {
    effect: (S) => {
      const len = numOf(S[1])
      const ch = constOf(S[2])
      const max = len != null && S[0].maxLen != null ? Math.max(len, S[0].maxLen) : undefined
      return asText(S[0], { maxLen: max, minLen: len, chars: (ch === undefined || ch === '0') && S[0].chars === 'digits' ? 'digits' : wider(S[0].chars, charsOf([ch || '0'])), values: undefined })
    },
    group: 'text',
    examples: [ex(['7', 3], '007'), ex(['7', 3, ' '], '  7'), ex(['1234', 3], '1234')],
    desc: 'Fills on the left up to `length` characters, with `char` (default "0"), for fixed lengths like n3. Longer text is unchanged (the format check reports it).',
    args: [arg('text', 'string'), arg('length', 'number'), arg('char', 'string', 'optional, default "0"')],
    returns: 'string',
    fn: (args) => (isEmpty(args[0]) ? '' : String(args[0]).padStart(toNumber(args[1]) || 0, isEmpty(args[2]) ? '0' : String(args[2])[0])),
  },
  lower: {
    effect: textEffect,
    group: 'text',
    examples: [ex(['ABC'], 'abc')],
    desc: 'Lower case.',
    args: [arg('text', 'string')],
    returns: 'string',
    fn: (args) => text(args[0]).toLowerCase(),
  },
  replace: {
    effect: (S) => {
      const find = constOf(S[1])
      const by = constOf(S[2]) || ''
      return asText(S[0], { maxLen: find !== undefined && by.length <= String(find).length ? S[0].maxLen : undefined, minLen: undefined, chars: wider(S[0].chars, by ? charsOf([by]) : S[0].chars), values: undefined })
    },
    group: 'text',
    examples: [ex(['2026/11/21', '/', '-'], '2026-11-21'), ex(['A B', ' ', ''], 'AB')],
    desc: 'Replaces every `find` with `with`. Plain text, not a pattern (no regex).',
    args: [arg('text', 'string'), arg('find', 'string'), arg('with', 'string', 'optional, default empty')],
    returns: 'string',
    fn: (args) => (isEmpty(args[1]) ? text(args[0]) : text(args[0]).split(String(args[1])).join(text(args[2]))),
  },
  transliterate: {
    effect: (S) => asText(S[0], { values: undefined }),
    group: 'text',
    examples: [ex(['Müller Straße', 'UNOC'], 'Muller Strasse'), ex(['Café', 'UNOA'], 'CAFE')],
    desc: 'Removes diacritics and spells out ß, æ, ø, ł, đ, œ (as edi_converter does); for syntax UNOA also upper case.',
    args: [arg('text', 'string'), arg('syntax', 'string', 'UNOA, UNOB or UNOC')],
    returns: 'string',
    fn: (args) => (isEmpty(args[0]) ? '' : transliterate(String(args[0]), String(args[1] || ''))),
  },
  parseNumber: {
    effect: numberEffect,
    group: 'number',
    examples: [ex(['1.234,50', ','], 1234.5), ex(['1,234.50', '.'], 1234.5), ex(['12 kg', '.'], '', 'parseNumber')],
    desc: 'Reads a number written with `mark` as decimal mark ("," or "."); the other mark, spaces and \' are thousands separators.',
    args: [arg('text', 'string'), arg('mark', 'string', '"," or "."')],
    returns: 'number',
    fn: (args, ctx) => {
      if (isEmpty(args[0])) return ''
      const n = parseNumber(args[0], String(args[1] || '.'))
      if (isNaN(n)) {
        ctx.error('parseNumber: "' + args[0] + '" is not a number')
        return ''
      }
      return n
    },
  },
  subtract: {
    effect: numberEffect,
    group: 'number',
    examples: [ex([10, 2.5], 7.5)],
    desc: 'The value minus the others; empty if any value is empty.',
    args: [arg('values', 'number...')],
    returns: 'number',
    fn: (args) => (args.some(isEmpty) ? '' : args.slice(1).reduce((a, b) => a - toNumber(b), toNumber(args[0]))),
  },
  divide: {
    effect: numberEffect,
    group: 'number',
    examples: [ex([10, 4], 2.5), ex([10, 0], '', 'divide')],
    desc: 'The value divided by `by`; empty if a value is empty. Dividing by 0 is an error (not Infinity).',
    args: [arg('value', 'number'), arg('by', 'number')],
    returns: 'number',
    fn: (args, ctx) => {
      if (isEmpty(args[0]) || isEmpty(args[1])) return ''
      if (toNumber(args[1]) === 0) {
        ctx.error('divide: division by 0')
        return ''
      }
      return toNumber(args[0]) / toNumber(args[1])
    },
  },
  equals: {
    effect: () => ({ kind: 'bool', values: ['true', 'false'] }),
    group: 'logic',
    examples: [ex(['B', 'B'], true), ex(['B', 'C'], false), ex([5, '5'], true), ex(['', ''], true)],
    desc: 'True if the value equals `other`, compared as text (5 equals "5"). For conditions in `if`.',
    args: [arg('value', 'any'), arg('other', 'any')],
    returns: 'boolean',
    fn: (args) => text(args[0]) === text(args[1]),
  },
  checkCode: {
    effect: (S) => Object.assign({}, S[0], { code: true }),
    group: 'code',
    examples: [],
    desc: 'The value, if it is in the code list `list` (e.g. units, UN/ECE Rec. 20); otherwise the value too, with an error.',
    args: [arg('value', 'string'), arg('list', 'string')],
    returns: 'string',
    fn: (args, ctx) => {
      if (isEmpty(args[0])) return ''
      const list = (ctx.codeLists || {})[args[1]]
      if (!list) ctx.error('checkCode: unknown code list "' + args[1] + '"')
      else if (!(Array.isArray(list) ? list.includes(String(args[0])) : Object.prototype.hasOwnProperty.call(list, String(args[0]))))
        ctx.error('checkCode: "' + args[0] + '" is not in ' + args[1])
      return String(args[0])
    },
  },
  runDate: {
    pipeArg: null,
    effect: (S) => {
      const p = constOf(S[0]) || 'yyyyMMdd'
      return { kind: 'text', datePattern: p, maxLen: patternLen(p), minLen: patternLen(p), chars: patternChars(p) }
    },
    group: 'date',
    examples: [],
    desc: 'The date and time of the conversion run (UTC) in `pattern`, e.g. yyyyMMdd. Given to the engine per run, so tests and Simulate stay repeatable (no clock inside).',
    args: [arg('pattern', 'string')],
    returns: 'string',
    fn: (args, ctx) => {
      const d = ctx.runDate instanceof Date ? ctx.runDate : new Date(ctx.runDate)
      if (isNaN(d.getTime())) {
        ctx.error('runDate: the run has no date')
        return ''
      }
      const parts = { yyyy: d.getUTCFullYear(), MM: d.getUTCMonth() + 1, dd: d.getUTCDate(), HH: d.getUTCHours(), mm: d.getUTCMinutes(), ss: d.getUTCSeconds() }
      return printDate(parts, String(args[0] || 'yyyyMMdd'))
    },
  },
}

// Function descriptions for the editor, without the implementations.
function meta() {
  const out = {}
  Object.keys(FUNCTIONS).forEach((name) => {
    const f = FUNCTIONS[name]
    out[name] = { group: f.group, desc: f.desc, args: f.args, returns: f.returns, examples: f.examples, pipeArg: f.pipeArg === undefined ? 0 : f.pipeArg }
  })
  return out
}

const api = { FUNCTIONS: FUNCTIONS, meta: meta, isEmpty: isEmpty, chunks: chunks, transliterate: transliterate, shapes: { UNKNOWN: UNKNOWN, charsOf: charsOf, wider: wider, union: union } }
if (typeof module !== 'undefined' && module.exports) module.exports = api
else root.ConvFunctions = api
})(typeof window !== 'undefined' ? window : globalThis)
//# sourceURL=app/mappings/functions.js
