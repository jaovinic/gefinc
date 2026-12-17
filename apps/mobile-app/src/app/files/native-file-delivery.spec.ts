import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { webFileDelivery } from '@gefinc/ui-shared';
import { clearExportCache } from './export-cache';
import { nativeFileDelivery } from './native-file-delivery';

jest.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: {
    writeFile: jest.fn(async () => undefined),
    getUri: jest.fn(async () => ({ uri: 'file:///cache/exports/r.pdf' })),
    rmdir: jest.fn(async () => undefined),
  },
}));
jest.mock('@capacitor/share', () => ({ Share: { share: jest.fn(async () => ({})) } }));

describe('entrega de arquivo no aparelho', () => {
  const writeFile = Filesystem.writeFile as jest.Mock;
  const rmdir = Filesystem.rmdir as jest.Mock;
  const share = Share.share as jest.Mock;
  const file = { blob: new Blob(['olá']), filename: 'r.pdf' };
  let platform: 'android' | 'ios' | 'web';

  beforeEach(() => {
    platform = 'android';
    jest.spyOn(Capacitor, 'isNativePlatform').mockImplementation(() => platform !== 'web');
    jest.spyOn(Capacitor, 'getPlatform').mockImplementation(() => platform);
    for (const mock of [writeFile, rmdir, share, Filesystem.getUri as jest.Mock]) mock.mockClear();
  });
  afterEach(() => jest.restoreAllMocks());

  const order = (mock: jest.Mock, call = 0) => mock.mock.invocationCallOrder[call];

  it('limpa a pasta, grava em base64 no cache e abre o compartilhamento', async () => {
    await nativeFileDelivery.deliver(file);

    expect(rmdir).toHaveBeenCalledWith({ path: 'exports', directory: Directory.Cache, recursive: true });
    expect(order(rmdir)).toBeLessThan(order(writeFile));
    expect(writeFile).toHaveBeenCalledWith({
      path: 'exports/r.pdf',
      data: Buffer.from('olá', 'utf8').toString('base64'),
      directory: Directory.Cache,
      recursive: true,
    });
    expect(share).toHaveBeenCalledWith({ files: ['file:///cache/exports/r.pdf'] });
  });

  it('no Android mantém o arquivo, que o app de destino ainda pode estar lendo', async () => {
    await nativeFileDelivery.deliver(file);

    expect(rmdir).toHaveBeenCalledTimes(1);
  });

  it('no iOS apaga logo depois de compartilhar', async () => {
    platform = 'ios';
    await nativeFileDelivery.deliver(file);

    expect(rmdir).toHaveBeenCalledTimes(2);
    expect(order(rmdir, 1)).toBeGreaterThan(order(share));
  });

  it('cancelar o compartilhamento não é erro e apaga o arquivo', async () => {
    share.mockRejectedValueOnce(new Error('Share canceled'));

    await expect(nativeFileDelivery.deliver(file)).resolves.toBeUndefined();
    expect(rmdir).toHaveBeenCalledTimes(2);
  });

  it('falha ao gravar ou compartilhar apaga o que ficou e propaga o erro', async () => {
    writeFile.mockRejectedValueOnce(new Error('sem espaço'));

    await expect(nativeFileDelivery.deliver(file)).rejects.toThrow('sem espaço');
    expect(rmdir).toHaveBeenCalledTimes(2);
    expect(share).not.toHaveBeenCalled();
  });

  it('sem plugin nativo usa o download do navegador', async () => {
    platform = 'web';
    const web = jest.spyOn(webFileDelivery, 'deliver').mockResolvedValue();

    await nativeFileDelivery.deliver(file);

    expect(web).toHaveBeenCalledWith(file);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('a limpeza não falha quando a pasta não existe e não faz nada fora do aparelho', async () => {
    rmdir.mockRejectedValueOnce(new Error('Folder does not exist.'));
    await expect(clearExportCache()).resolves.toBeUndefined();

    platform = 'web';
    rmdir.mockClear();
    await clearExportCache();
    expect(rmdir).not.toHaveBeenCalled();
  });
});
