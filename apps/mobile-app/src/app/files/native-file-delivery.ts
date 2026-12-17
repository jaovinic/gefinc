import { Capacitor } from '@capacitor/core';
import { type FileDelivery, webFileDelivery } from '@gefinc/ui-shared';
import { EXPORT_DIRECTORY, clearExportCache } from './export-cache';

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // O resultado é "data:<tipo>;base64,<dados>": o Filesystem espera só os dados.
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function isShareCanceled(error: unknown): boolean {
  return error instanceof Error && /cancel/i.test(error.message);
}

/**
 * Grava o arquivo no cache do app e abre o compartilhamento do sistema. A cópia anterior é apagada
 * antes; no iOS também logo depois, e no Android ela fica até a próxima exportação ou o fim da
 * sessão, porque o app de destino pode ainda estar lendo o arquivo.
 */
export const nativeFileDelivery: FileDelivery = {
  async deliver(file) {
    if (!Capacitor.isNativePlatform()) {
      return webFileDelivery.deliver(file);
    }
    const { Directory, Filesystem } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    await clearExportCache();
    const location = { path: `${EXPORT_DIRECTORY}/${file.filename}`, directory: Directory.Cache };
    try {
      await Filesystem.writeFile({ ...location, data: await toBase64(file.blob), recursive: true });
      const { uri } = await Filesystem.getUri(location);
      await Share.share({ files: [uri] });
    } catch (error) {
      await clearExportCache();
      if (isShareCanceled(error)) {
        return;
      }
      throw error;
    }
    if (Capacitor.getPlatform() === 'ios') {
      await clearExportCache();
    }
  },
};
