# Certificados TLS somente para testes automatizados

`test-cert.pem` e `test-key.pem` são um par chave/certificado autoassinado (`CN=localhost`,
`SAN=DNS:localhost,IP:127.0.0.1`) usado exclusivamente pelo teste de integração `MailStartTlsIT`
com o contêiner Testcontainers do Mailpit.

**Nunca** utilize estes arquivos em produção ou fora da suíte de testes.
