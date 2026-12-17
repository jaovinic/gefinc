import { Capacitor } from '@capacitor/core';

/** Pasta, dentro do cache do app, onde o arquivo fica só para ser compartilhado. */
export const EXPORT_DIRECTORY = 'exports';

/** Apaga os arquivos exportados que ficaram no aparelho. */
export async function clearExportCache(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }
  const { Directory, Filesystem } = await import('@capacitor/filesystem');
  try {
    await Filesystem.rmdir({ path: EXPORT_DIRECTORY, directory: Directory.Cache, recursive: true });
  } catch {
    // A pasta ainda não existe.
  }
}
