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
--  - Endereço antigo reservado depois da troca (`tenants.slug_antigo`).
--  - Papel da conta (`tenant_contas.papel`): o acesso extra vira 'equipe'
--    (sem Ajustes, Pix, endereço, plano, caixa nem acessos). A conta mais
--    antiga de cada borracharia fica 'dono'.
--  - Toda loja antiga com dados e sem linha em `tenants` (setup de PIN ou modo
--    piloto de antes do cadastro, ou só com Ajustes salvos) ganha a linha, para nenhum cadastro novo
--    ou troca de endereço pegar o endereço dela. Conferência ANTES, só leitura:
--      SELECT tenant_id FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
--  - O número da OS passa a vir de um contador único (`_meta.order_counter`),
--    alinhado sozinho ao maior número já usado (feito no código).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
ALTER TABLE tenants ADD COLUMN slug_antigo TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_tenants_slug_antigo ON tenants (slug_antigo);
ALTER TABLE tenant_contas ADD COLUMN papel TEXT NOT NULL DEFAULT 'dono';
UPDATE tenant_contas SET papel = 'equipe' WHERE id NOT IN (SELECT MIN(id) FROM tenant_contas GROUP BY tenant_id);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM tenant_contas WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM clients WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM orders WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM configuracoes WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
