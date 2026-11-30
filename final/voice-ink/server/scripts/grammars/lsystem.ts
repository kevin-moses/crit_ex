// A (stochastic) bracketed L-system: the axiom, the productions and the turtle angle are the whole definition.
export type Production = { readonly from: string; readonly to: string; readonly p?: number };
export type LSystem = {
  readonly variables: readonly string[];
  readonly constants: readonly string[];
  readonly axiom: string;
  readonly productions: readonly Production[];
  readonly angle: number; // degrees
};

export function check(system: LSystem): void {
  const symbols = new Set([...system.variables, ...system.constants]);
  if (symbols.size !== system.variables.length + system.constants.length) throw new Error('a symbol is both a variable and a constant');
  for (const c of system.axiom) if (!symbols.has(c)) throw new Error(`axiom uses undeclared symbol ${c}`);
  for (const v of system.variables) {
    const options = system.productions.filter(rule => rule.from === v);
    if (!options.length) throw new Error(`variable ${v} has no production`);
    if (options.length > 1 && Math.abs(options.reduce((sum, rule) => sum + (rule.p ?? NaN), 0) - 1) > 1e-9) {
      throw new Error(`productions for ${v} must give probabilities that sum to 1`);
    }
  }
  for (const rule of system.productions) {
    if (!system.variables.includes(rule.from)) throw new Error(`production ${rule.from} is not a variable`);
    for (const c of rule.to) if (!symbols.has(c)) throw new Error(`production ${rule.from} uses undeclared symbol ${c}`);
  }
}

// Rewrites every variable at once, generation by generation. Constants copy through. Draws from `random` only
// when a variable has more than one production.
export function expand(system: LSystem, generations: number, random: () => number = Math.random): string {
  check(system);
  let word = system.axiom;
  for (let g = 0; g < generations; g++) {
    word = [...word].map(c => {
      const options = system.productions.filter(rule => rule.from === c);
      if (!options.length) return c;
      if (options.length === 1) return options[0].to;
      let u = random();
      for (const rule of options) if ((u -= rule.p!) < 0) return rule.to;
      return options[options.length - 1].to;
    }).join('');
  }
  return word;
}

export function describe(system: LSystem, generations: number): string[] {
  const percent = (p: number) => `${Math.round(p * 1000) / 10}%`;
  return [
    `variables: ${system.variables.join(' ')}`,
    `constants: ${system.constants.join(' ')}`,
    `axiom: ${system.axiom}`,
    'rules:',
    ...system.productions.map(rule => `  ${rule.from} → ${rule.to}${rule.p === undefined ? '' : `   p = ${percent(rule.p)}`}`),
    `generations: ${generations}`,
    `angle: ${system.angle}°`,
  ];
}

export type Line = { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };

// Turtle graphics for the bracketed alphabet. F draws a step. + turns anticlockwise and - clockwise on screen.
// [ and ] push and pop the pose. Every other symbol moves nothing. Heading 0 points right, so -π/2 points up.
export function trace(word: string, angle: number, step: number, start = { x: 0, y: 0, heading: -Math.PI / 2 }): Line[] {
  const turn = angle * Math.PI / 180;
  const lines: Line[] = [];
  const stack: (typeof start)[] = [];
  let pose = { ...start };
  for (const c of word) {
    if (c === '+') pose.heading -= turn;
    else if (c === '-') pose.heading += turn;
    else if (c === '[') stack.push({ ...pose });
    else if (c === ']') {
      const saved = stack.pop();
      if (!saved) throw new Error('unbalanced ]');
      pose = saved;
    } else if (c === 'F') {
      const x = pose.x + Math.cos(pose.heading) * step, y = pose.y + Math.sin(pose.heading) * step;
      lines.push({ x0: pose.x, y0: pose.y, x1: x, y1: y });
      pose = { ...pose, x, y };
    }
  }
  if (stack.length) throw new Error('unbalanced [');
  return lines;
}
