// JSON UI binding/variable expression evaluator.
// Semantics follow the guide chapter 5 (EXP-*) and the Cinnabar reconstruction
// (CN-26..CN-30: the Cinnabar reconstruction of the native evaluator). Values are tagged:
//   { k: 'int', v } | { k: 'num', v } | { k: 'str', v } | { k: 'bool', v } | { k: 'null' } | { k: 'json', v }

import { t } from '../i18n.js';

export const NULL = Object.freeze({ k: 'null' });
export const int = (v) => ({ k: 'int', v: v | 0 });
export const num = (v) => ({ k: 'num', v: Math.fround(v) });
export const str = (v) => ({ k: 'str', v: String(v) });
export const bool = (v) => ({ k: 'bool', v: !!v });

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

// Converts a plain JS/JSON value (from property bags, variables, mock data) to a tagged value.
export function fromJson(x) {
  if (x === null || x === undefined) return NULL;
  if (typeof x === 'boolean') return bool(x);
  if (typeof x === 'number') return Number.isInteger(x) ? int(x) : num(x);
  if (typeof x === 'string') return str(x);
  if (x && typeof x === 'object' && 'k' in x && Object.keys(x).length <= 3 && ['int', 'num', 'str', 'bool', 'null', 'json'].includes(x.k)) return x;
  return { k: 'json', v: x };
}

export function toJson(val) {
  switch (val.k) {
    case 'null': return null;
    case 'json': return val.v;
    default: return val.v;
  }
}

export function truthy(val) {
  switch (val.k) {
    case 'int': case 'num': return val.v !== 0;
    case 'str': return val.v.length > 0;
    case 'bool': return val.v;
    case 'json': return Array.isArray(val.v) ? val.v.length > 0 : val.v && Object.keys(val.v).length > 0;
    default: return false;
  }
}

const isNumeric = (val) => val.k === 'int' || val.k === 'num' || val.k === 'bool' || val.k === 'null';
const numberOf = (val) => (val.k === 'bool' ? (val.v ? 1 : 0) : val.k === 'int' || val.k === 'num' ? val.v : 0);

// Text used when a value is concatenated with `+` (integers in decimal, floats vanish: EXP-22).
function textForConcat(val) {
  switch (val.k) {
    case 'str': return val.v;
    case 'int': return String(val.v);
    case 'bool': return val.v ? 'true' : 'false';
    default: return '';
  }
}
// Text used as the right operand of `-`, `*`, `/` on strings: numbers have no text (CN-28).
function textForStringOp(val) {
  if (val.k === 'str') return val.v;
  if (val.k === 'bool') return val.v ? 'true' : 'false';
  return '';
}

export function utf8Truncate(s, n) {
  const bytes = encoder.encode(s);
  if (bytes.length <= n) return s;
  let end = n;
  // Do not leave a partial multi-byte character behind (EXP-24: cutting mid-character breaks it).
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return decoder.decode(bytes.slice(0, end));
}
export const utf8Length = (s) => encoder.encode(s).length;

// strtol-like: optional sign and at least one digit at the start.
const INT_PREFIX = /^\s*([+-]?\d+)/;
const FLOAT_PREFIX = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?(?:inf(?:inity)?|nan))/i;

const operator = (v) => ({ k: 'op', v });

export function classifyWord(w) {
  if (w === 'or' || w === 'and' || w === 'not') return operator(w);
  if (w.length > 1 && (w[0] === "'" || w[0] === '"') && w[w.length - 1] === w[0]) return str(w.slice(1, -1));
  if (w.startsWith('#')) return str(w);
  const mi = INT_PREFIX.exec(w);
  if (mi) {
    const n = parseInt(mi[1], 10);
    if (n <= 2147483647 && n >= -2147483648) return int(n);
  }
  const mf = FLOAT_PREFIX.exec(w);
  if (mf) return num(parseFloat(mf[1].replace(/inf(inity)?/i, 'Infinity').replace(/nan/i, 'NaN')));
  const lower = w.toLowerCase();
  if (lower === 'true' || lower === 'yes') return bool(true);
  if (lower === 'false' || lower === 'no') return bool(false);
  if (OPS.has(w[0])) return operator(w[0]);
  return str(w);
}

const reinterpret = (val) => (val.k === 'str' && val.v !== '' ? classifyWord(val.v) : val);

function arith(op, a, b) {
  const x = numberOf(a), y = numberOf(b);
  const intMode = (a.k === 'int' || a.k === 'bool' || a.k === 'null') && (b.k === 'int' || b.k === 'bool' || b.k === 'null');
  if (intMode) {
    switch (op) {
      case '+': return int((x + y) | 0);
      case '-': return int((x - y) | 0);
      case '*': return int(Math.imul(x, y));
      case '/': return y === 0 ? a : int(Math.trunc(x / y));
    }
  }
  switch (op) {
    case '+': return num(x + y);
    case '-': return num(x - y);
    case '*': return num(x * y);
    case '/': return y === 0 ? a : num(x / y);
  }
}

// The client reads N as strtoull does: leading whitespace, a plus sign and trailing text are accepted (NB-735).
const FORMAT = /^%\.\s*\+?(\d+)[^]*s$/;

const isNumeral = (v) => v.k === 'str' && /^\d+\+?$/.test(v.v);
const isNumber = (v) => v.k === 'int' || v.k === 'num';

export function applyBinary(op, a, b, opts = {}) {
  const aStr = a.k === 'str', bStr = b.k === 'str';
  if ('=<>'.includes(op) && ((isNumeral(a) && isNumber(b)) || (isNumber(a) && isNumeral(b)))) opts.hazards?.add('EXP-17');
  switch (op) {
    case '+':
      if (aStr || bStr) return reinterpret(str(textForConcat(a) + textForConcat(b)));
      return arith('+', a, b);
    case '-':
      if (aStr) {
        const needle = textForStringOp(b);
        return reinterpret(str(needle === '' ? a.v : a.v.split(needle).join('')));
      }
      if (bStr) return a;
      return arith('-', a, b);
    case '*':
      if (aStr) {
        const m = FORMAT.exec(a.v);
        if (m) {
          return reinterpret(str(utf8Truncate(textForStringOp(b), +m[1])));
        }
        if (!bStr) opts.hazards?.add('EXP-16');
        return reinterpret(str(textForStringOp(b)));
      }
      if (bStr) return a;
      return arith('*', a, b);
    case '/':
      if (aStr) {
        const needle = textForStringOp(b);
        if (needle === '') {
          if (!bStr) opts.hazards?.add('EXP-49');
          else if (a.v !== '') opts.hazards?.add('NB-736');
          return int(1);
        }
        return int(a.v.split(needle).length - 1);
      }
      if (bStr) return a.k === 'num' ? num(0) : int(0);
      return arith('/', a, b);
    case '=':
      if (aStr && bStr) return bool(a.v === b.v);
      if (aStr || bStr) return bool(!truthy(a) && !truthy(b));
      if (a.k === 'bool' || b.k === 'bool') return bool(truthy(a) === truthy(b));
      return bool(Math.fround(numberOf(a)) === Math.fround(numberOf(b)));
    case '<':
    case '>': {
      let x, y;
      if (aStr && bStr) {
        const c = Buffer_compare(a.v, b.v);
        return bool(op === '<' ? c < 0 : c > 0);
      }
      if (aStr || bStr) { x = truthy(a) ? 1 : 0; y = truthy(b) ? 1 : 0; }
      else { x = Math.fround(numberOf(a)); y = Math.fround(numberOf(b)); }
      return bool(op === '<' ? x < y : x > y);
    }
    case 'and': return bool(truthy(a) && truthy(b));
    case 'or': return bool(truthy(a) || truthy(b));
  }
  throw new Error('unknown operator ' + op);
}

function Buffer_compare(s, t) {
  const a = encoder.encode(s), b = encoder.encode(t);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

// ---------- tokenizer ----------
const DELIMS = new Set([' ', '(', ')', '$', '*', '+', '-', '/', '<', '=', '>']);
const OPS = new Set(['*', '+', '-', '/', '<', '=', '>']);

const isName = (val) => val.k === 'str' && val.v.startsWith('#') && val.v.length > 1;
const wordEnd = (src, from) => {
  let end = from + 1;
  while (end < src.length && !DELIMS.has(src[end])) end++;
  return end;
};

export function parseGroups(src, variable = () => undefined) {
  const open = [{ t: 'group', items: [], constant: true }];
  const top = () => open.at(-1);
  const add = (item) => {
    top().items.push(item);
    if (item.t === 'name') top().constant = false;
    if (item.t === 'group') top().constant = item.constant;
  };
  const addValue = (val) => add(val.k === 'op' ? { t: 'op', v: val.v } : isName(val) ? { t: 'name', v: val.v } : { t: 'val', v: val });
  let closable = false;
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === ' ') { closable = false; i++; continue; }
    if (c === '(') { open.push({ t: 'group', items: [], constant: true }); closable = false; i++; continue; }
    if (c === ')') {
      if (closable) {
        if (open.length > 1) add(open.pop());
        closable = false;
        i++;
      } else {
        i = wordEnd(src, i);
        closable = true;
      }
      continue;
    }
    closable = true;
    if (OPS.has(c)) { add({ t: 'op', v: c }); i++; continue; }
    if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1);
      if (end < 0) return { ...top(), unterminated: true };
      add({ t: 'val', v: str(src.slice(i + 1, end)) });
      i = end + 1;
      continue;
    }
    const end = wordEnd(src, i);
    const word = src.slice(i, end);
    i = end;
    addValue(c === '$' ? variable(word) ?? NULL : classifyWord(word));
  }
  return top();
}

export function propertyReads(src, variable) {
  const names = (items) => items.flatMap((item) => (item.t === 'group' ? names(item.items) : item.t === 'name' ? [item.v] : []));
  return names(parseGroups(src, variable).items);
}

export const propertyNames = (src, variable) => [...new Set(propertyReads(src, variable))];

const RANK = { '*': 4, '/': 4, '+': 3, '-': 3, '=': 2, '<': 2, '>': 2, and: 1, or: 1 };
const UNARY = new Set(['+', '-', 'not']);
const rankOf = (item) => (item?.t === 'op' ? RANK[item.v] ?? 0 : 0);

function applyUnary(op, val) {
  if (op === 'not') return bool(!truthy(val));
  if (val.k === 'num') return op === '+' ? val : num(-val.v);
  const n = val.k === 'str' || val.k === 'json' ? 0 : numberOf(val);
  return int(op === '+' ? n : -n);
}

// Evaluates an expression string. ctx: { prop(name) -> tagged|undefined, variable(name) -> tagged|undefined, opts }
// Returns { value, error, props: Set of #names read, vars: Set of $names read, hazards: Set of rule IDs hit }.
export function evaluate(src, ctx = {}) {
  const props = new Set(), vars = new Set(), hazards = new Set();
  const opts = { ...ctx.opts, hazards };
  let brokenGroups = 0;
  const lookupProp = (name) => {
    props.add(name);
    return ctx.prop ? ctx.prop(name) ?? NULL : str(name);
  };
  const resolveName = (val) => (isName(val) ? lookupProp(val.v) : val);
  const valueOf = (item) => {
    if (item.t === 'name') return lookupProp(item.v);
    if (item.t === 'val') return item.v;
    const result = evaluateGroup(item);
    if (result) return resolveName(result);
    brokenGroups++;
    return NULL;
  };
  function evaluateGroup({ items }) {
    const stack = [];
    const isOp = (at) => stack.at(at)?.k === 'op';
    const push = (val) => {
      stack.push(val);
      while (!isOp(-1) && isOp(-2) && UNARY.has(stack.at(-2).v) && (stack.length === 2 || isOp(-3))) {
        const operand = stack.pop();
        stack.push(applyUnary(stack.pop().v, operand));
      }
    };
    items.forEach((item, i) => {
      if (item.t === 'op') { stack.push(operator(item.v)); return; }
      push(valueOf(item));
      const next = rankOf(items[i + 1]);
      while (stack.length >= 3 && !isOp(-1) && isOp(-2) && !isOp(-3) && RANK[stack.at(-2).v] >= next) {
        const [left, op, right] = stack.splice(-3);
        push(applyBinary(op.v, left, right, opts));
      }
    });
    if (stack.length !== 1) return null;
    return isOp(0) ? int(0) : stack[0];
  }
  const parsed = parseGroups(src, (name) => { vars.add(name); return ctx.variable?.(name); });
  const result = evaluateGroup(parsed);
  return {
    value: result ? resolveName(result) : NULL, error: result ? null : 'Invalid expression',
    brokenGroups, props, vars, hazards, constant: parsed.constant,
  };
}

// Operators that do not exist in the language; reported as hints when an expression fails.
export function lintExpression(src) {
  const hints = [];
  const outside = src.replace(/'[^']*'|"[^"]*"/g, "''");
  if (/>=|<=/.test(outside)) hints.push(t('No `>=`/`<=`: use `((a > b) or (a = b))` [EXP-03]'));
  if (/!=|==|&&|\|\|/.test(outside)) hints.push(t('No `!=`, `==`, `&&`, `||`: use `not`, `and`, `or` [EXP-01]'));
  if (/\s%\s|\w%\s|\s%\w/.test(outside)) hints.push(t('No `%` operator (assert in development builds) [EXP-02]'));
  if (/[<>]\s*[#$\w.']+\s*[<>]/.test(outside)) hints.push(t('A chained comparison is not a range check [EXP-28]'));
  if (/\*\s*1(?![\d.])/.test(outside) || /(?<![\d.])1\s*\*/.test(outside)) hints.push(t('`* 1` does not convert to a number. Use `(#v - 0)` [EXP-16]'));
  if (/(?<![\w.])\d+\.\d+/.test(outside)) hints.push(t('A decimal with a leading digit like `0.3` is an integer. Write `.3` [EXP-27]'));
  return hints;
}

export function show(val) {
  switch (val.k) {
    case 'int': return `Int(${val.v})`;
    case 'num': return `Num(${val.v})`;
    case 'str': return `Text(${JSON.stringify(val.v)})`;
    case 'bool': return `Bool(${val.v})`;
    case 'json': return `Json(${JSON.stringify(val.v)})`;
    default: return 'Json(Null)';
  }
}
