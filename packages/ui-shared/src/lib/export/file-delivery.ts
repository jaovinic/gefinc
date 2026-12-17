import { InjectionToken } from '@angular/core';

export interface ExportedFile {
  blob: Blob;
  filename: string;
}

/** Como o arquivo gerado chega ao usuário: download no navegador, compartilhamento no aparelho. */
export interface FileDelivery {
  deliver(file: ExportedFile): Promise<void>;
}

/** Tempo para o navegador começar o download antes de o endereço temporário ser liberado. */
const REVOKE_AFTER_MS = 10_000;

export const webFileDelivery: FileDelivery = {
  async deliver({ blob, filename }) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  },
};

/** Carregador da entrega, para o aplicativo trocar pela nativa sem pesar no pacote inicial. */
export const FILE_DELIVERY = new InjectionToken<() => Promise<FileDelivery>>('FILE_DELIVERY', {
  providedIn: 'root',
  factory: () => () => Promise.resolve(webFileDelivery),
});
