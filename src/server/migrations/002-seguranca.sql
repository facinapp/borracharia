-- Segurança antes da venda no thelinkpays (24/12/2026).
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES,
-- aplicar ANTES do merge (cada merge publica o Worker), uma instrução por vez:
--   wrangler d1 execute db-borracharia --remote --command "<instrução>"
--
-- O que muda:
--  - Pix por borracharia (antes vinha de FACIN_PIX_* do Worker, igual para
--    todas as borracharias). O tenant piloto `default` continua com o Pix do
--    Worker; as outras borracharias cadastram o próprio Pix em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes de pagar).
--  - Tabela de tentativas para o limite de login e de cadastro.
--  - O número da OS passa a vir de um contador único (`_meta.order_counter`),
--    alinhado sozinho ao maior número já usado (feito no código).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
