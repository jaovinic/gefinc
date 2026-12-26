import { Component, input } from '@angular/core';
import { ForgotPassword, Login, Register, ResetPassword, SessionCheck } from '@gefinc/ui-shared';

/** Páginas que apenas envolvem as telas de acesso compartilhadas com o web em uma tela rolável. */
@Component({
  selector: 'gef-login-page',
  imports: [Login],
  template: '<div class="gef-screen"><gef-login /></div>',
})
export class LoginPage {}

@Component({
  selector: 'gef-register-page',
  imports: [Register],
  template: '<div class="gef-screen"><gef-register /></div>',
})
export class RegisterPage {}

@Component({
  selector: 'gef-forgot-password-page',
  imports: [ForgotPassword],
  template: '<div class="gef-screen"><gef-forgot-password /></div>',
})
export class ForgotPasswordPage {}

/** Destino do link do e-mail de recuperação: o `?token=` chega à tela compartilhada pela ligação de parâmetros da rota. */
@Component({
  selector: 'gef-reset-password-page',
  imports: [ResetPassword],
  template: '<div class="gef-screen"><gef-reset-password [token]="token()" /></div>',
})
export class ResetPasswordPage {
  readonly token = input<string>();
}

/** Aviso de sessão não verificada; repassa o `?retorno=` à tela compartilhada. */
@Component({
  selector: 'gef-session-check-page',
  imports: [SessionCheck],
  template: '<div class="gef-screen"><gef-session-check [retorno]="retorno()" /></div>',
})
export class SessionCheckPage {
  readonly retorno = input<string | string[]>();
}
