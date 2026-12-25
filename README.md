# facin-borracharia

Piloto de produção da borracharia do [facin.app](https://facin.app).

Stack: Hono + D1 (Cloudflare) + Preact + Tailwind 4 + Vite + TypeScript.

```bash
npm install
npm test
npm run build
```

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o app segue como antes (ativação manual pelo suporte).
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o app garante hoje:

- Rotas do dono só com o token assinado pelo segredo da própria
  borracharia (`owner_auth.jwt_secret`). Não há modo aberto, Cloudflare
  Access nem PIN global (`FACIN_OWNER_PIN`/`FACIN_JWT_SECRET` saíram).
- `/api/owner/setup` sem token só cria o primeiro PIN do piloto `default`,
  e só com o segredo do suporte (`x-facin-suporte`); sem ele, 404. O dono
  cria ou troca o PIN em Ajustes (`POST /api/owner/pin`), com o PIN atual
  ou a senha da conta; PIN novo de 6 a 8 dígitos (o antigo de 4 ainda
  entra). A troca derruba os tokens antigos. O suporte cria ou troca o PIN
  de uma loja sem acesso em `POST /api/suporte/acesso?tenant=<slug>`.
- Login com Google conferido no Google (`GOOGLE_CLIENT_ID`); sem ele, 503.
  Conta achada pelo `google_sub` só entra se o e-mail do Google é o da conta.
- Limite de tentativas, contado antes de conferir (rajada em paralelo não
  passa): PIN (5 por borracharia, 20 por IP em 15 min, 20 e 100 por dia),
  senha (5 por e-mail), cadastro (5 por IP por hora) e agendamento público
  (30 por hora por IP em cada borracharia, sem dobrar, contando só o
  pedido válido). A agenda pública para no teto do grátis depois da
  carência, e duas OS nunca ficam no mesmo horário do mesmo borracheiro. PIN e senha em PBKDF2; o hash antigo é refeito no próximo
  login certo.
- Google liga a conta só pelo `google_sub`: e-mail já cadastrado com senha
  responde 409 (entre com a senha).
- Acesso extra (equipe) não é dono: sem Ajustes, Pix, endereço, plano,
  caixa e acessos. O dono remove o acesso no Plano, e o token de quem saiu
  para de valer na hora.
- Agenda pública de borracharia que não existe responde 404. CSV do caixa
  sem fórmula (célula com `=`, `+`, `-`, `@` ganha `'`).
- O plano pago só vem do thelinkpays ou do suporte (`/api/suporte/plano`,
  com o segredo `FACIN_SUPORTE_TOKEN`). O dono não marca o pago.
- Cliente e borracheiro vindos do corpo do pedido são conferidos contra a
  borracharia; todo JOIN filtra `tenant_id`. A agenda pública não mostra o
  nome de outro cliente.
- Pix, WhatsApp e nome são os de cada borracharia (Ajustes). As variáveis
  `FACIN_PIX_*`, `FACIN_WHATSAPP` e `FACIN_SHOP_NAME` só valem para o piloto.
- Número da OS de um contador único e atômico, sem repetir.
- Troca de endereço uma vez só, antes do plano pago, levando todas as
  tabelas numa transação. Endereço com dados em qualquer tabela (mesmo de
  loja antiga sem linha em `tenants`) ou que já foi de outra loja está em
  uso: a troca responde 409 e o cadastro pula para o próximo nome. Nada é
  apagado.
- O núcleo comum fica em `src/server/core/` (igual nos 20 apps; não editar aqui).

Banco existente: aplicar `src/server/migrations/002-seguranca.sql` (uma
instrução por vez, `wrangler d1 execute db-borracharia --remote --command "..."`)
antes de publicar esta versão.

