import { describe, expect, it } from 'vitest';
import { GUIDE_STEPS, clipHoles, holesFor, markSeen, placeCard, revealBy, seen, type Rect } from '@/lib/client/guide';

const VP = { w: 1440, h: 900 };
const CARD = { w: 340, h: 220 };

describe('guide steps', () => {
  it('has seven steps in screen order', () => {
    expect(GUIDE_STEPS.map((s) => s.id)).toEqual(['markets', 'direction', 'budget', 'strike', 'payoff', 'loss', 'open']);
  });

  it('keeps the copy inside the site rules', () => {
    const banned = [/audited/i, /risk-free/i, /guarantee/i, /no liquidation/i, /exactly your budget/i, /can.?t lose more/i, /revolutionary|\bunlock|seamless/i, /[—→]/];
    for (const s of GUIDE_STEPS) for (const b of banned) expect(`${s.title} ${s.body}`).not.toMatch(b);
  });

  it('says plainly that a loss can pass the budget', () => {
    const loss = GUIDE_STEPS.find((s) => s.id === 'loss');
    expect(loss?.body).toMatch(/past the budget/);
    expect(loss?.body).toMatch(/70%/);
    expect(loss?.body).toMatch(/97%/);
  });

  it('shows the list first on phones and the ticket sheet for the ticket steps', () => {
    const m = Object.fromEntries(GUIDE_STEPS.map((s) => [s.id, s.mobile]));
    expect(m.markets).toEqual({ view: 'list', sheet: false });
    for (const id of ['direction', 'budget', 'strike', 'payoff', 'loss']) expect(m[id]).toEqual({ view: 'market', sheet: true });
    expect(m.open).toEqual({ view: 'market', sheet: false });
  });
});

describe('placeCard on desktop', () => {
  it('goes right of the hole when there is room, aligned to its top', () => {
    const hole: Rect = { x: 10, y: 74, w: 248, h: 800 };
    expect(placeCard([hole], CARD, VP, false)).toEqual({ x: 10 + 248 + 16, y: 74 });
  });

  it('goes left of the hole when the right side is too narrow', () => {
    const hole: Rect = { x: 1046, y: 200, w: 384, h: 60 };
    expect(placeCard([hole], CARD, VP, false)).toEqual({ x: 1046 - 16 - 340, y: 200 });
  });

  it('stays inside the window when the hole sits low', () => {
    const hole: Rect = { x: 1046, y: 820, w: 384, h: 60 };
    const p = placeCard([hole], CARD, VP, false);
    expect(p.y + CARD.h).toBeLessThanOrEqual(VP.h - 12);
    expect(p.x).toBe(1046 - 16 - 340);
  });

  it('goes below a wide hole when neither side has room', () => {
    const hole: Rect = { x: 100, y: 100, w: 1240, h: 200 };
    expect(placeCard([hole], CARD, VP, false)).toEqual({ x: 100, y: 316 });
  });

  it('places by the first hole only', () => {
    const a: Rect = { x: 1046, y: 800, w: 384, h: 56 };
    const b: Rect = { x: 120, y: 20, w: 80, h: 24 };
    expect(placeCard([a, b], CARD, VP, false).x).toBe(1046 - 16 - 340);
  });

  it('centers the card when there is no hole', () => {
    expect(placeCard([], CARD, VP, false)).toEqual({ x: (1440 - 340) / 2, y: (900 - 220) / 2 });
  });
});

describe('placeCard on phones', () => {
  const PHONE = { w: 360, h: 780 };
  const card = { w: 336, h: 230 };

  it('sits at the bottom when the hole is in the top half', () => {
    expect(placeCard([{ x: 10, y: 120, w: 340, h: 60 }], card, PHONE, true)).toEqual({ x: 12, y: 780 - 12 - 230 });
  });

  it('sits at the top when the hole is in the bottom half', () => {
    expect(placeCard([{ x: 16, y: 650, w: 328, h: 56 }], card, PHONE, true)).toEqual({ x: 12, y: 12 });
  });

  it('sits at the bottom under a tall hole that starts high, so its top stays in sight', () => {
    expect(placeCard([{ x: 4, y: 68, w: 352, h: 900 }], card, PHONE, true)).toEqual({ x: 12, y: 780 - 12 - 230 });
  });

  it('sits at the top over a hole that only fits below it', () => {
    expect(placeCard([{ x: 10, y: 300, w: 340, h: 300 }], card, PHONE, true)).toEqual({ x: 12, y: 12 });
  });
});

describe('clipHoles', () => {
  it('trims a hole that runs under a card at the bottom', () => {
    const tall: Rect = { x: 10, y: 80, w: 340, h: 900 };
    const card: Rect = { x: 12, y: 538, w: 336, h: 230 };
    expect(clipHoles([tall], card, { w: 360, h: 780 })).toEqual([{ x: 10, y: 80, w: 340, h: 538 - 12 - 80 }]);
  });

  it('trims a hole that runs under a card at the top', () => {
    const tall: Rect = { x: 10, y: 0, w: 340, h: 500 };
    const card: Rect = { x: 12, y: 12, w: 336, h: 230 };
    expect(clipHoles([tall], card, { w: 360, h: 780 })).toEqual([{ x: 10, y: 254, w: 340, h: 246 }]);
  });

  it('keeps holes to the window and drops the ones outside it', () => {
    const card: Rect = { x: 12, y: 12, w: 336, h: 230 };
    const out = clipHoles([{ x: 10, y: 700, w: 340, h: 200 }, { x: 10, y: 900, w: 340, h: 50 }], card, { w: 360, h: 780 });
    expect(out).toEqual([{ x: 10, y: 700, w: 340, h: 80 }]);
  });

  it('leaves holes beside a desktop card alone', () => {
    const hole: Rect = { x: 10, y: 74, w: 248, h: 800 };
    expect(clipHoles([hole], { x: 274, y: 74, w: 340, h: 220 }, VP)).toEqual([hole]);
  });
});

describe('holesFor', () => {
  it('pads each element and joins the ones stacked close together', () => {
    const strike: Rect = { x: 1064, y: 300, w: 348, h: 60 };
    const expiry: Rect = { x: 1064, y: 376, w: 348, h: 50 };
    expect(holesFor([strike, expiry], 6)).toEqual([{ x: 1058, y: 294, w: 360, h: 138 }]);
  });

  it('keeps far apart elements separate and puts the largest first', () => {
    const nav: Rect = { x: 200, y: 22, w: 70, h: 20 };
    const button: Rect = { x: 1064, y: 820, w: 348, h: 48 };
    expect(holesFor([nav, button], 0)).toEqual([button, nav]);
  });

  it('does not join a small element under a wide one, such as a tab under a button', () => {
    const pill: Rect = { x: 16, y: 658, w: 328, h: 56 };
    const tab: Rect = { x: 120, y: 728, w: 120, h: 52 };
    expect(holesFor([pill, tab], 0)).toEqual([pill, tab]);
  });

  it('skips empty rectangles', () => {
    expect(holesFor([{ x: 0, y: 0, w: 0, h: 0 }], 6)).toEqual([]);
  });
});

describe('revealBy', () => {
  it('does not scroll when the elements are already in sight', () => {
    expect(revealBy({ top: 200, bottom: 400 }, { top: 74, bottom: 760 })).toBe(0);
  });

  it('scrolls down to bring rows out from under the sticky open button', () => {
    expect(revealBy({ top: 450, bottom: 700 }, { top: 74, bottom: 650 })).toBe(700 - (650 - 16));
  });

  it('scrolls up to a row above the view', () => {
    expect(revealBy({ top: 40, bottom: 100 }, { top: 80, bottom: 650 })).toBe(40 - 96);
  });

  it('leaves a tall element alone when its top is in the upper half of the view', () => {
    expect(revealBy({ top: 100, bottom: 1000 }, { top: 74, bottom: 500 })).toBe(0);
  });

  it('brings the top of a tall element into the view', () => {
    expect(revealBy({ top: -200, bottom: 600 }, { top: 0, bottom: 500 })).toBe(-216);
  });
});

describe('seen flag', () => {
  it('is false on a first visit and true after markSeen', () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(seen(store)).toBe(false);
    markSeen(store);
    expect(m.get('lanx.guide')).toBe('1');
    expect(seen(store)).toBe(true);
  });

  it('treats blocked storage as seen, so the guide never loops', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(seen(broken)).toBe(true);
    expect(() => markSeen(broken)).not.toThrow();
  });
});
