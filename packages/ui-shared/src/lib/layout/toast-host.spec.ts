import { TestBed } from '@angular/core/testing';
import { NoticeService } from '../api/notice.service';
import { ToastHost } from './toast-host';

describe('gef-toast-host', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function render() {
    const fixture = TestBed.createComponent(ToastHost);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, notices: TestBed.inject(NoticeService) };
  }

  it('mostra as confirmações em uma região anunciada de forma discreta', () => {
    const { fixture, el, notices } = render();
    notices.toast('Pagamento registrado.');
    fixture.detectChanges();
    const region = el.querySelector('[data-testid="toast-region"]') as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toContain('Pagamento registrado.');
    expect(region.querySelector('svg')).not.toBeNull();
  });

  it('o botão Desfazer executa a ação e some', () => {
    const { fixture, el, notices } = render();
    const undo = jest.fn();
    notices.toast('Despesa paga.', { undo });
    fixture.detectChanges();
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Desfazer') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(undo).toHaveBeenCalled();
    expect(el.textContent).not.toContain('Despesa paga.');
  });

  it('o botão Fechar dispensa o aviso e ele some sozinho se ninguém mexer', () => {
    const { fixture, el, notices } = render();
    notices.toast('Salvo.');
    fixture.detectChanges();
    (el.querySelector('button[aria-label="Fechar aviso"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Salvo.');

    notices.toast('Outro.');
    fixture.detectChanges();
    jest.advanceTimersByTime(6000);
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Outro.');
  });
});

describe('gef-toast-host com ação', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function render() {
    const fixture = TestBed.createComponent(ToastHost);
    const notices = TestBed.inject(NoticeService);
    const run = jest.fn();
    notices.toast('Há aviso.', { tone: 'warning', durationMs: 12_000, action: { label: 'Ver metas', run } });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const tick = (ms: number) => {
      jest.advanceTimersByTime(ms);
      fixture.detectChanges();
    };
    return { fixture, el, run, tick, toast: () => el.querySelector<HTMLElement>('[data-testid="toast"]') };
  }

  it('é uma região de status, não toma o foco e traz ação e fechar', () => {
    const { el, toast } = render();
    expect(el.querySelector('[data-testid="toast-region"]')?.getAttribute('role')).toBe('status');
    expect(toast()?.textContent).toContain('Há aviso.');
    expect(toast()?.querySelector('button[aria-label="Fechar aviso"]')).not.toBeNull();
    expect(el.contains(document.activeElement)).toBe(false);
  });

  it('a ação executa e fecha o toast', () => {
    const { fixture, el, run, toast } = render();
    ([...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Ver metas') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(run).toHaveBeenCalled();
    expect(toast()).toBeNull();
  });

  it('dura mais que uma confirmação e some sozinho', () => {
    const { tick, toast } = render();
    tick(6000);
    expect(toast()).not.toBeNull();
    tick(6000);
    expect(toast()).toBeNull();
  });

  it.each([
    ['foco', 'focusin', 'focusout'],
    ['mouse', 'mouseenter', 'mouseleave'],
  ])('não some enquanto está com o %s', (_name, enter, leave) => {
    const { tick, toast } = render();
    toast()?.dispatchEvent(new Event(enter, { bubbles: true }));
    tick(60_000);
    expect(toast()).not.toBeNull();
    toast()?.dispatchEvent(new Event(leave, { bubbles: true }));
    tick(12_000);
    expect(toast()).toBeNull();
  });
});
