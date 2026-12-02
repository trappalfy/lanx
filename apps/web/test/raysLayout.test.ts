import { KINDS, optionSize, unitPrice, type Kind } from '@lanx/core';
import { describe, expect, it } from 'vitest';
import { barCount, barPath, chooseStep, drawable, isTick, money, percent, priceText, raysBars, raysLayout, raysScene, type RaysInput, type RaysLayout, type Rect } from '@/components/payoff/raysLayout';

const S = 59_450;
const SIGMA = 0.56;
const T = 7 / 365;

function example(kind: Kind, over: Partial<RaysInput> = {}): RaysInput {
  const strike = over.strike ?? S;
  const spot = over.spot ?? S;
  const budget = over.budget ?? 100;
  const t = over.sigmaSqrtT === undefined ? T : (over.sigmaSqrtT / SIGMA) ** 2;
  return { kind, coin: 'BTC', spot, strike, budget, size: optionSize(budget, unitPrice(kind, { S: spot, K: strike, T: t, sigma: SIGMA })), sigmaSqrtT: SIGMA * Math.sqrt(t), variant: 'ticket', ...over };
}
const layout = (i: RaysInput, width = 446, hover: number | null = null) => raysLayout(i, raysScene(i, barCount(i, width)), width, hover);
const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Everything that carries text, with its box. */
function texts(l: RaysLayout): { id: string; rect: Rect }[] {
  return [...(l.pill ? [{ id: 'pill', rect: l.pill.rect }] : []), ...(l.tooltip ? [{ id: 'tooltip', rect: l.tooltip.rect }] : []), ...l.labels.map((x) => ({ id: `${x.id}:${x.text}`, rect: x.rect }))];
}
function problems(l: RaysLayout): string[] {
  const all = texts(l);
  const out: string[] = [];
  all.forEach((a, n) => {
    const r = a.rect;
    if (r.x < -1e-9 || r.y < -1e-9 || r.x + r.w > l.width + 1e-9 || r.y + r.h > l.height + 1e-9) out.push(`${a.id} leaves the area`);
    for (const b of all.slice(n + 1)) if (hits(r, b.rect)) out.push(`${a.id} over ${b.id}`);
  });
  return out;
}

describe('range and bars', () => {
  it('reproduces the control example', () => {
    const rows: [number, number, number, number, number][] = [
      [-12, 52_316, -100, 287.96, 93.98],
      [-8, 54_694, -100, 158.64, 29.32],
      [-5, 56_477.5, -100, 61.65, -19.17],
      [0, 59_450, -100, -100, -100],
      [5, 62_422.5, 61.65, -100, -19.17],
      [8, 64_206, 158.64, -100, 29.32],
      [12, 66_584, 287.96, -100, 93.98],
    ];
    KINDS.forEach((kind, k) => {
      const s = raysScene(example(kind), 25);
      expect(s.stepPct).toBe(1);
      expect(s.range).toBeCloseTo(0.12, 12);
      expect(s.values).toHaveLength(25);
      for (const row of rows) {
        const i = 12 + row[0];
        expect(Math.abs((s.prices[i] as number) - row[1])).toBeLessThanOrEqual(0.01);
        expect(Math.abs((s.values[i] as number) - (row[2 + k] as number))).toBeLessThanOrEqual(0.01);
      }
    });
  });

  it('puts the current price exactly on the middle bar', () => {
    for (const n of [17, 25, 33]) expect(raysScene(example('both'), n).prices[(n - 1) / 2]).toBe(S);
  });

  it('counts bars by variant and width', () => {
    const i = example('up');
    expect(barCount({ ...i, variant: 'hero' }, 900)).toBe(25);
    expect(barCount(i, 640)).toBe(25);
    expect(barCount(i, 641)).toBe(33);
    expect(barCount({ ...i, variant: 'mini' }, 300)).toBe(17);
    expect(barCount({ ...i, bars: 21 }, 900)).toBe(21);
  });

  it('takes the smallest step that covers the range', () => {
    expect(chooseStep(0.119, 25)).toBe(1);
    expect(chooseStep(0.12, 25)).toBe(1);
    expect(chooseStep(0.1201, 25)).toBe(1.5);
    expect(chooseStep(0.001, 25)).toBe(0.25);
    expect(chooseStep(5, 25)).toBe(5);
  });

  it('keeps the step while the price moves inside 60 to 100 percent of the range', () => {
    expect(chooseStep(0.119, 25, 1.5)).toBe(1.5); // 0.66 of 18%
    expect(chooseStep(0.107, 25, 1.5)).toBe(1); // under 0.6
    expect(chooseStep(0.181, 25, 1.5)).toBe(2); // out of the range
  });

  it('tells a moving market from a change made by the person', () => {
    const a = example('up');
    expect(isTick(a, { ...a, spot: S + 20, strike: S + 20, size: a.size * 1.001 })).toBe(true);
    expect(isTick(a, { ...a, kind: 'both' })).toBe(false);
    expect(isTick(a, { ...a, coin: 'ETH' })).toBe(false);
    expect(isTick(a, { ...a, budget: 250 })).toBe(false);
    expect(isTick(a, { ...a, strike: S * 1.02 })).toBe(false);
    expect(isTick(a, { ...a, sigmaSqrtT: a.sigmaSqrtT * 1.4 })).toBe(false);
  });

  it('picks round axis ticks, six at most', () => {
    const ticks = (kind: Kind, over?: Partial<RaysInput>) => raysScene(example(kind, over), 25).ticks;
    expect(ticks('both')).toEqual([-10, -5, 0, 5, 10]);
    for (const sigmaSqrtT of [0.004, 0.01, 0.03, 0.0775, 0.15, 0.25, 0.6, 2]) {
      const t = ticks('both', { sigmaSqrtT });
      expect(t.length).toBeLessThanOrEqual(6);
      expect(t.length).toBeGreaterThanOrEqual(3);
      expect(t).toContain(0);
    }
  });
});

it('draws only from real numbers', () => {
  const i = example('up');
  expect(drawable(i)).toBe(true);
  for (const bad of [{ spot: NaN }, { size: Infinity }, { size: 0 }, { budget: 0 }, { sigmaSqrtT: 0 }, { strike: -1 }]) expect(drawable({ ...i, ...bad })).toBe(false);
});

describe('geometry', () => {
  it('follows the sizes of the task', () => {
    const l = layout(example('up'));
    expect([l.height, l.plotTop, l.plotBottom]).toEqual([236, 30, 208]);
    expect(layout(example('up'), 419).height).toBe(210);
    expect(layout({ ...example('up'), variant: 'mini' }, 300).height).toBe(72);
    expect(l.stepPx).toBeCloseTo(18.25, 10);
    expect(l.barW).toBeCloseTo(9.49, 10);
  });

  it('keeps the zero line on a half pixel and at 78% of the height or above', () => {
    for (const kind of KINDS)
      for (const k of [0.9, 1, 1.1])
        for (const sigmaSqrtT of [0.01, 0.0775, 0.3]) {
          const l = layout(example(kind, { strike: S * k, sigmaSqrtT }));
          expect(l.y0 % 1).toBe(0.5);
          expect((l.y0 - l.plotTop) / (l.plotBottom - l.plotTop)).toBeLessThanOrEqual(0.785);
        }
  });

  it('leaves room for the loss when every bar loses', () => {
    const s = raysScene({ ...example('up'), size: 1e-9 }, 25);
    expect(s.yMax).toBe(25);
    expect(s.yMin).toBeCloseTo(-138, 9);
  });

  it('never loses a bar next to breakeven', () => {
    const l = layout(example('both'));
    const b = raysBars(l, l.values.map((v, i) => (i === 18 ? 1e-6 : i === 6 ? -1e-6 : v)), l.yMax, l.yMin);
    expect(b.y0 - (b.bars[18]?.y1 as number)).toBeCloseTo(1.5, 10);
    expect((b.bars[6]?.y1 as number) - b.y0).toBeCloseTo(1.5, 10);
  });

  it('rounds the outer end of a bar only', () => {
    expect(barPath(10, 8, 100, 60, 3)).toBe('M6,100 V63 Q6,60 9,60 H11 Q14,60 14,63 V100 Z');
    expect(barPath(10, 8, 100, 140, 3)).toBe('M6,100 V137 Q6,140 9,140 H11 Q14,140 14,137 V100 Z');
  });

  it('frames the middle bar, ten pixels high at least', () => {
    const l = layout(example('both'));
    const mid = l.bars[12];
    expect(l.frame.x).toBeLessThanOrEqual((mid?.cx as number) - l.barW / 2 - 2.5);
    expect(l.frame.h).toBeGreaterThan((mid?.y1 as number) - l.y0 + 5);
    const flat = raysBars(l, l.values.map(() => 0.01), l.yMax, l.yMin);
    expect(flat.frame.h).toBeGreaterThanOrEqual(10);
  });

  it('marks the strike only when it is away from the price', () => {
    expect(layout(example('up')).strikeX).toBeNull();
    expect(layout(example('up', { strike: S * 1.004 })).strikeX).toBeNull();
    expect(layout(example('up', { strike: S * 1.05 })).strikeX).toBeGreaterThan(223);
  });
});

describe('labels', () => {
  it('match the reference for the control example', () => {
    const up = layout(example('up'));
    const be = up.labels.find((x) => x.id === 'be');
    expect(be?.text).toBe('61,289');
    expect(be?.y).toBe(up.y0 - 10);
    const loss = up.labels.find((x) => x.id === 'loss');
    expect(loss?.text).toBe('max loss −$100');
    expect(loss?.rect.x).toBeLessThan(10);

    const down = layout(example('down'));
    const dl = down.labels.find((x) => x.id === 'loss')?.rect as Rect;
    expect(dl.x + dl.w).toBeGreaterThan(436);

    const both = layout(example('both'));
    const two = both.labels.filter((x) => x.id === 'be');
    expect(two.map((x) => x.text)).toEqual(['55,772', '63,128']);
    for (const x of two) expect(x.y).toBe(both.y0 + 18);
    const bl = both.labels.find((x) => x.id === 'loss');
    expect(bl?.text).toBe('−$100');
    expect(bl?.x).toBeCloseTo(223, 6);
    expect(both.labels.filter((x) => x.id === 'axis').map((x) => x.text)).toEqual(['−10%', '−5%', '0', '+5%', '+10%']);
    expect(both.pill?.text).toBe('59,450');
  });

  it('never overlap or leave the area', () => {
    const bad: string[] = [];
    for (const kind of KINDS)
      for (const k of [0.9, 0.95, 1, 1.05, 1.1])
        for (const budget of [20, 100, 1000])
          for (const width of [320, 446, 520])
            for (const hover of [null, ...Array.from({ length: 25 }, (_, i) => i)])
              for (const p of problems(layout(example(kind, { strike: S * k, budget }), width, hover))) bad.push(`${kind} ${k} $${budget} ${width}px hover ${hover}: ${p}`);
    expect(bad).toEqual([]);
  });

  it('keep clear of the frame of the current price', () => {
    // 360 px phone: step 1.5%, the breakeven two bars away from the middle.
    const l = layout({ ...example('up'), size: 0.05202, sigmaSqrtT: 0.081 }, 274);
    expect(l.stepPct).toBe(1.5);
    const be = l.labels.find((x) => x.id === 'be')?.rect as Rect;
    expect(hits(be, { x: l.frame.x - 2.5, y: l.frame.y - 2.5, w: l.frame.w + 5, h: l.frame.h + 5 })).toBe(false);
  });

  it('are all there when nothing is hovered', () => {
    for (const kind of KINDS)
      for (const k of [0.9, 0.95, 1, 1.05, 1.1])
        for (const budget of [20, 100, 1000])
          for (const width of [320, 446, 520]) {
            const l = layout(example(kind, { strike: S * k, budget }), width);
            const count = (id: string) => l.labels.filter((x) => x.id === id).length;
            expect([count('be'), count('loss'), count('axis')]).toEqual([l.beX.length, 1, l.ticks.length]);
            expect(l.beX.length).toBe(kind === 'both' ? 2 : 1);
          }
  });

  it('hold for other ranges, widths, prices and for lopsided positions', () => {
    const bad: string[] = [];
    for (const kind of KINDS)
      for (const spot of [S, 1.2345, 0.00012345, 187.4])
        for (const k of [0.8, 0.97, 1, 1.01, 1.15])
          for (const sigmaSqrtT of [0.002, 0.01, 0.0775, 0.3])
            for (const width of [280, 346, 446, 700])
              for (const grow of [1, 40])
                for (const hover of [null, 0, 11, 12, 13, 20]) {
                  const i = example(kind, { spot, strike: spot * k, sigmaSqrtT });
                  if (!drawable(i)) continue; // an option this far away has no price
                  for (const p of problems(layout({ ...i, size: i.size * grow }, width, hover))) bad.push(`${kind} ${spot} ${k} ${sigmaSqrtT} ${width}px x${grow} hover ${hover}: ${p}`);
                }
    expect(bad).toEqual([]);
  });

  it('join two breakevens that are close', () => {
    const i = example('both');
    const l = layout({ ...i, size: 100 / (S * 0.004) });
    const be = l.labels.filter((x) => x.id === 'be');
    expect(be).toHaveLength(1);
    expect(be[0]?.text).toBe('59,212 / 59,688');
    expect(l.beX).toHaveLength(2);
  });

  it('are absent in the mini variant', () => {
    const l = layout({ ...example('both'), variant: 'mini' }, 300);
    expect(l.labels).toEqual([]);
    expect(l.pill).toBeNull();
    expect(l.tooltip).toBeNull();
    expect(l.beX).toHaveLength(2);
    expect(l.values).toHaveLength(17);
  });
});

describe('tooltip', () => {
  it('says what happens at the bar', () => {
    const l = layout(example('both'), 446, 20);
    expect(l.tooltip).toMatchObject({ title: 'if BTC ends +8%', result: '+$29', price: '64,206', profit: true });
    expect((l.tooltip?.rect.x as number) + (l.tooltip?.rect.w as number)).toBeLessThan(l.bars[20]?.cx as number);
    expect(layout(example('both'), 446, 12).tooltip?.title).toBe('if BTC stays here');
    expect(layout(example('both', { coin: 'xyz:NVDA' }), 446, 4).tooltip?.title).toBe('if NVDA ends −8%');
    expect(layout(example('both'), 446, 4).tooltip?.rect.x).toBeGreaterThan(l.bars[4]?.cx as number);
  });
});

describe('formats', () => {
  it('money', () => {
    expect([29.3, -100, 12_400, -10_000, 9999.4, 0.2, -0.2].map(money)).toEqual(['+$29', '−$100', '+$12.4k', '−$10.0k', '+$9,999', '$0', '$0']);
  });
  it('percent', () => {
    expect([8, -5, 0, 0.25, -2.5].map(percent)).toEqual(['+8%', '−5%', '0', '+0.25%', '−2.5%']);
  });
  it('price', () => {
    expect([59_450.4, 1000, 999.999, 187.4, 1, 0.12345, 0.00001234567].map(priceText)).toEqual(['59,450', '1,000', '1,000', '187.40', '1.00', '0.1235', '0.00001235']);
  });
});

describe('words for a screen reader', () => {
  it('name the kind, the breakevens and the loss', () => {
    expect(layout(example('both')).label).toBe('Result at expiry for Both on BTC. Breakeven 55,772 and 63,128. Max loss $100.');
    expect(layout(example('up')).label).toBe('Result at expiry for Up on BTC. Breakeven 61,289. Max loss $100.');
    expect(layout(example('both'), 446, 20).spoken).toBe('If BTC ends at 64,206, result +$29');
  });
});
