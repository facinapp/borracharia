# facin.app · borracharia

Agenda, ordens de serviço, estoque de pneus e caixa para borracharias. Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Worker `facin-borracharia`, D1 `db-borracharia` (o `wrangler.toml` ainda chama o deploy de staging/piloto).

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; 58 testes em ~3 s
npm run build    # vite build, gera dist/
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (245 erros, quase todos de import com `.ts` e tipos do Workers ausentes), então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda os dois em todo PR.

## Mapa

- `src/server/index.ts`: entrada do Worker. Monta o app Hono e a guarda de `/api/*`. A lista `ABERTO` e o prefixo `/api/public/` são as únicas rotas de API sem login; `/api/owner/*` passa por `requireOwnerStrict`, o resto por `requireOwner`.
- `src/server/routes/`: `public` (vitrine e agendamento), `owner` (OS, CRUD de clientes, veículos, peças, serviços, borracheiros), `auth`, `settings`, `plano`, `thelinkpays`, `lembretes`, `retencao`, `mensagens`.
- `src/server/lib/`: `tenancy.ts` resolve a loja do pedido (`?tenant=`, header `x-facin-tenant`, `FACIN_TENANT_ID`, senão `default`); `auth.ts` valida o dono (token por tenant, PIN, Cloudflare Access); `thelinkpays.ts`, `thelinkpays-sdk.ts` e `plg*.ts` cuidam do plano e dos limites.
- `src/server/schema.sql`: o schema inteiro. Os testes sobem este arquivo num SQLite em memória (`test-db.ts`).
- `src/server/migrations/001-plg.sql`: tabelas do plano. Em produção quem as cria é `ensurePlg()` (`lib/plg.ts`), com SQL próprio embutido, a cada pedido.
- `src/client/`: painel em Preact e Tailwind 4; `src/client/public/` são as telas sem login. `src/shared/`: código dos dois lados.
- Não há código morto de outro servidor aqui (sem Express, Dockerfile ou PHP).

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada borracharia cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`client_id`, `vehicle_id`, `mechanic_id`, `part_id`...) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
   Estado atual: `POST/PATCH /api/vehicles` grava `client_id` sem conferir (`routes/owner.ts:344`), `PATCH /api/orders/:id` aceita `mechanic_id` livre (`routes/owner.ts:279`) e os JOINs de `clients`, `vehicles` e `mechanics` não filtram tenant (`routes/owner.ts:54-56`, `87-89`). Com Cloudflare Access, o tenant vem do header ou de `?tenant=`, sem vínculo com o e-mail (`lib/auth.ts:127-128`, `148-149`).
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. Rota nova de API nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: ainda existe modo piloto aberto: sem token, sem Access e sem PIN, `verifyOwner` devolve o tenant (`lib/auth.ts:130-133`). `/api/owner/setup` está em `ABERTO` e cria o PIN de qualquer tenant sem PIN (`index.ts:47`, `routes/owner.ts:124-134`). `/api/auth/google` lê o `id_token` sem verificar assinatura, `aud` nem `exp` (`routes/auth.ts:34-48`, `113-128`). O caminho do PIN global `FACIN_OWNER_PIN` continua no código (`lib/auth.ts:78-83`, `112-116`).
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
4. **O plano só muda pelo thelinkpays ou pelo suporte.** O dono não se promove sozinho.
   Estado atual: `POST /api/owner/plano` só é bloqueado quando o thelinkpays está ligado (`routes/thelinkpays.ts:15-20`); sem `THELINKPAYS_SECRET` o dono ainda marca `pago` sozinho (`routes/plano.ts:44-59`).
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET` e PINs são secrets do Worker. `wrangler.toml` só leva vars públicas.

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, a loja B tentando ler a loja A e recebendo 404 ou 401).

## Testes

Não existe `makeClient`. Cada arquivo de teste monta o seu `setup()`: `makeTestDb()` de `src/server/test-db.ts` (SQLite em memória com o `schema.sql`), `createApp()` e `app.request(path, init, { DB: db, ...env })`. Sem vars de Access nem PIN o banco de teste cai no modo piloto; para testar o 401, passe `CF_ACCESS_TEAM_DOMAIN` e `CF_ACCESS_AUD` no env ou crie conta e use o token. Os testes ficam ao lado do código, em `src/**/*.test.ts`.

## Entrega

- Branch padrão: `main`. O README diz que **todo merge nela publica** pelo Workers Builds. Por isso o trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1 que já tem dados. Inclua a migração em `src/server/migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
