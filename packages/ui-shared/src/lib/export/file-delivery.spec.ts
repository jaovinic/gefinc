import { TestBed } from '@angular/core/testing';
import { FILE_DELIVERY, webFileDelivery } from './file-delivery';

describe('entrega de arquivo no navegador', () => {
  const create = jest.fn(() => 'blob:gefinc');
  const revoke = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    create.mockClear();
    revoke.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('é a entrega padrão', async () => {
    expect(await TestBed.inject(FILE_DELIVERY)()).toBe(webFileDelivery);
  });

  it('baixa pelo link com o nome do arquivo e libera o endereço depois', async () => {
    const clicked: { href: string; download: string }[] = [];
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });
    const blob = new Blob(['x']);

    await webFileDelivery.deliver({ blob, filename: 'gefinc-relatorio-2026.pdf' });

    expect(create).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([{ href: 'blob:gefinc', download: 'gefinc-relatorio-2026.pdf' }]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:gefinc');
    click.mockRestore();
  });
});
