import { describe, expect, it } from 'vitest';
import { faq } from '@/lib/copy';

const token = (list: { q: string; a: string }[]) => list.find((f) => f.q === 'Is there a Lanx token?');

describe('FAQ: the token', () => {
  it('says there is none yet and that a token using the name today is not ours', () => {
    const f = token(faq(null, null));
    expect(f?.a).toMatch(/^Not yet\./);
    expect(f?.a).toContain('not ours');
    expect(f?.a).toContain('announced on our X account');
  });

  it('names the ticker once it is set, and still warns about others', () => {
    const f = token(faq(null, 'LANX'));
    expect(f?.a).toMatch(/^\$LANX is the Lanx token\./);
    expect(f?.a).toContain('not ours');
    expect(f?.a).not.toContain('Not yet');
  });

  it('comes last', () => {
    expect(faq('0.05%', null).at(-1)?.q).toBe('Is there a Lanx token?');
  });
});
