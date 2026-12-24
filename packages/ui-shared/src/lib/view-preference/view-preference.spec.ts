import {
  applyViewPreference,
  clearDesktopViewPreference,
  hasDesktopViewPreference,
  setDesktopViewPreference,
  type ViewWindow,
} from './view-preference';

function mockDoc(initial = ''): { cookie: string; written: string[] } {
  const written: string[] = [];
  let current = initial;
  return {
    written,
    get cookie() {
      return current;
    },
    set cookie(value: string) {
      written.push(value);
      current = value;
    },
  };
}

function mockWin(href: string): { win: ViewWindow; replaceState: jest.Mock } {
  const parsed = new URL(href);
  const replaceState = jest.fn();
  return {
    win: {
      location: { href, hostname: parsed.hostname, protocol: parsed.protocol },
      history: { replaceState },
    },
    replaceState,
  };
}

describe('view-preference', () => {
  it('grava cookie gefinc_view=desktop em produção com Domain e Secure e limpa view da URL mantendo demais params e hash', () => {
    const doc = mockDoc();
    const { win, replaceState } = mockWin('https://app.gefinc.tech/transactions?view=desktop&month=2026-12#top');

    applyViewPreference(doc, win);

    expect(doc.written).toEqual([
      'gefinc_view=desktop; Path=/; Max-Age=2592000; SameSite=Lax; Domain=.gefinc.tech; Secure',
    ]);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/transactions?month=2026-12#top');
  });

  it('em localhost HTTP não define Domain nem Secure', () => {
    const doc = mockDoc();
    const { win, replaceState } = mockWin('http://localhost:4200/?view=desktop');

    applyViewPreference(doc, win);

    expect(doc.written).toEqual(['gefinc_view=desktop; Path=/; Max-Age=2592000; SameSite=Lax']);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
  });

  it('view=mobile expira o cookie e remove view da URL', () => {
    const doc = mockDoc('gefinc_view=desktop');
    const { win, replaceState } = mockWin('https://app.gefinc.tech/?view=mobile');

    applyViewPreference(doc, win);

    expect(doc.written).toEqual([
      'gefinc_view=; Path=/; Max-Age=0; SameSite=Lax; Domain=.gefinc.tech; Secure',
    ]);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
  });

  it('ignora outros valores ou ausência do parâmetro view', () => {
    const doc = mockDoc();
    const { win, replaceState } = mockWin('https://app.gefinc.tech/?view=other');

    applyViewPreference(doc, win);

    expect(doc.written).toEqual([]);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('hasDesktopViewPreference faz comparação exata entre cookies', () => {
    expect(hasDesktopViewPreference({ cookie: '' })).toBe(false);
    expect(hasDesktopViewPreference({ cookie: 'other=1; gefinc_view=desktop; x=2' })).toBe(true);
    expect(hasDesktopViewPreference({ cookie: 'gefinc_view=desktop2' })).toBe(false);
    expect(hasDesktopViewPreference({ cookie: 'x_gefinc_view=desktop' })).toBe(false);
  });

  it('clearDesktopViewPreference expira o cookie', () => {
    const doc = mockDoc('gefinc_view=desktop');
    const { win } = mockWin('https://app.gefinc.tech/');

    clearDesktopViewPreference(doc, win);

    expect(doc.written).toEqual([
      'gefinc_view=; Path=/; Max-Age=0; SameSite=Lax; Domain=.gefinc.tech; Secure',
    ]);
  });

  it('setDesktopViewPreference em m.gefinc.tech grava o cookie com Domain e Secure, sem mexer no histórico', () => {
    const doc = mockDoc();
    const { win, replaceState } = mockWin('https://m.gefinc.tech/mais');

    setDesktopViewPreference(doc, win);

    expect(doc.written).toEqual([
      'gefinc_view=desktop; Path=/; Max-Age=2592000; SameSite=Lax; Domain=.gefinc.tech; Secure',
    ]);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('setDesktopViewPreference em localhost HTTP não define Domain nem Secure', () => {
    const doc = mockDoc();
    const { win } = mockWin('http://localhost:8100/mais');

    setDesktopViewPreference(doc, win);

    expect(doc.written).toEqual(['gefinc_view=desktop; Path=/; Max-Age=2592000; SameSite=Lax']);
  });
});
