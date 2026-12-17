import { Component, inject } from '@angular/core';
import { Icon, ProfilePage } from '@gefinc/ui-shared';
import { LogoutAction } from '../core/logout';

/** Minha conta: só o que é da conta (perfil, senha, privacidade, sair e excluir). As preferências do app ficam em Configurações. */
@Component({
  selector: 'gef-account-page',
  imports: [Icon, ProfilePage],
  template: `
    <gef-profile-page [appearance]="false" [alertPreferences]="false">
      <button type="button" class="gef-btn-secondary flex w-full items-center justify-center gap-2" (click)="logout.run()">
        <gef-icon name="logout" [size]="18" />Sair
      </button>
    </gef-profile-page>
  `,
})
export class AccountPage {
  protected readonly logout = inject(LogoutAction);
}
