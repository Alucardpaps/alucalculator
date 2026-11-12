/**
 * Numeric field expressions for the sheet metal inspector: + − * / ^, parentheses, constants
 * (pi) and variables (t = thickness, r = bend radius, ...), functions sqrt, sin, cos, tan
 * (degrees), abs, min, max. Recursive-descent parser; never uses eval.
 */
export function evalExpr(src: string, vars: Record<string, number> = {}): number | null {
  const s = src.replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/').replace(/\s+/g, '');
  if (!s) return null;
  let i = 0;
  const peek = () => s[i];
  const num = (): number => {
    const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const ident = () => { const m = /^[a-z_][a-z0-9_]*/i.exec(s.slice(i)); if (!m) return null; i += m[0].length; return m[0].toLowerCase(); };
  const fns: Record<string, (...a: number[]) => number> = {
    sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max,
    sin: (x) => Math.sin((x * Math.PI) / 180), cos: (x) => Math.cos((x * Math.PI) / 180), tan: (x) => Math.tan((x * Math.PI) / 180),
  };
  const atom = (): number => {
    const c = peek();
    if (c === '(') { i++; const v = add(); if (peek() !== ')') throw new Error(')'); i++; return v; }
    if (c === '-') { i++; return -pow(); }
    if (c === '+') { i++; return pow(); }
    if (/[a-z_]/i.test(c ?? '')) {
      const id = ident()!;
      if (peek() === '(') {
        i++;
        const args: number[] = [];
        if (peek() !== ')') { args.push(add()); while (peek() === ';') { i++; args.push(add()); } }
        if (peek() !== ')') throw new Error(')');
        i++;
        const f = fns[id];
        if (!f) throw new Error('fn');
        return f(...args);
      }
      if (id === 'pi') return Math.PI;
      if (id in vars) return vars[id];
      throw new Error('var');
    }
    return num();
  };
  const pow = (): number => { const b = atom(); if (peek() === '^') { i++; return Math.pow(b, pow()); } return b; };
  const mul = (): number => { let v = pow(); while (peek() === '*' || peek() === '/') { const o = s[i++]; const r = pow(); v = o === '*' ? v * r : v / r; } return v; };
  const add = (): number => { let v = mul(); while (peek() === '+' || peek() === '-') { const o = s[i++]; const r = mul(); v = o === '+' ? v + r : v - r; } return v; };
  try {
    const v = add();
    if (i !== s.length || !Number.isFinite(v)) return null;
    return v;
  } catch { return null; }
}
