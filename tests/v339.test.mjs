import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isBestOffersAllowedForTenant } from '../api/_bestOffersHelper.js';
import { canActorManageTenantMember } from '../api/_tenantUsersHelper.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// 1. Verificar existência e conteúdo mínimo dos 5 documentos jurídicos para revisão
const legalDir = path.join(ROOT, 'docs', 'juridico');
const expectedDocs = [
  { file: '01-TERMOS-DE-USO.md', mustContain: ['Starter', 'Pro', 'Enterprise', 'Art. 49', 'PREENCHER'] },
  { file: '02-POLITICA-DE-PRIVACIDADE-LGPD.md', mustContain: ['13.709/2018', 'LGPD', 'Art. 18', 'Google Gemini', 'PREENCHER'] },
  { file: '03-ANEXO-DPA-WHITELABEL-B2B2C.md', mustContain: ['CONTROLADOR', 'OPERADORA', 'tenant_admin', 'share_tokens'] },
  { file: '04-AVISO-DE-RISCO-LEILOES-E-IA.md', mustContain: ['Certidão de Matrícula', 'Edital Oficial', 'BCB', 'IBGE'] },
  { file: '05-CHECKLIST-VALIDACAO-JURIDICA.md', mustContain: ['legal_consents', 'tenant_members', 'PREENCHER'] },
];

for (const doc of expectedDocs) {
  const fullPath = path.join(legalDir, doc.file);
  assert.ok(fs.existsSync(fullPath), `Documento jurídico ausente: ${doc.file}`);
  const text = fs.readFileSync(fullPath, 'utf8');
  assert.ok(text.length > 500, `Documento muito curto: ${doc.file}`);
  for (const snippet of doc.mustContain) {
    assert.ok(
      text.toLowerCase().includes(snippet.toLowerCase()),
      `Documento ${doc.file} deveria conter trecho obrigatório: ${snippet}`
    );
  }
}

// 2. Validar regra pura isBestOffersAllowedForTenant
assert.equal(isBestOffersAllowedForTenant({ plan: 'STARTER', features: {} }), false, 'STARTER padrão bloqueado');
assert.equal(
  isBestOffersAllowedForTenant({ plan: 'STARTER', features: { bestOffersIa: true } }),
  true,
  'STARTER com override explícito liberado'
);
assert.equal(isBestOffersAllowedForTenant({ plan: 'PRO', features: {} }), true, 'PRO liberado');
assert.equal(isBestOffersAllowedForTenant({ plan: 'ENTERPRISE', features: {} }), true, 'ENTERPRISE liberado');
assert.equal(
  isBestOffersAllowedForTenant({ plan: 'PRO', features: { bestOffersIa: false } }),
  false,
  'PRO com override false bloqueado'
);
assert.equal(isBestOffersAllowedForTenant(null), false, 'Tenant nulo bloqueado');

// 3. Validar regra pura canActorManageTenantMember (isolamento White-Label)
assert.deepEqual(
  canActorManageTenantMember({
    actorRolesForTargetTenant: ['tenant_admin'],
    isSuperadmin: false,
    targetRole: 'investor',
    sameTenant: true,
  }),
  { allowed: true },
  'tenant_admin pode gerenciar investor do próprio tenant'
);

assert.deepEqual(
  canActorManageTenantMember({
    actorRolesForTargetTenant: ['tenant_admin'],
    isSuperadmin: false,
    targetRole: 'partner',
    nextRole: 'investor',
    sameTenant: true,
  }),
  { allowed: true },
  'tenant_admin pode alternar partner <-> investor no próprio tenant'
);

assert.equal(
  canActorManageTenantMember({
    actorRolesForTargetTenant: ['tenant_admin'],
    isSuperadmin: false,
    targetRole: 'investor',
    sameTenant: false,
  }).allowed,
  false,
  'tenant_admin bloqueado em outro tenant'
);

assert.equal(
  canActorManageTenantMember({
    actorRolesForTargetTenant: ['tenant_admin'],
    isSuperadmin: false,
    targetRole: 'tenant_admin',
    sameTenant: true,
  }).allowed,
  false,
  'tenant_admin não pode alterar outro admin'
);

assert.equal(
  canActorManageTenantMember({
    actorRolesForTargetTenant: ['tenant_admin'],
    isSuperadmin: false,
    targetRole: 'investor',
    nextRole: 'tenant_admin',
    sameTenant: true,
  }).allowed,
  false,
  'tenant_admin não pode promover ninguém a tenant_admin'
);

assert.deepEqual(
  canActorManageTenantMember({
    actorRolesForTargetTenant: [],
    isSuperadmin: true,
    targetRole: 'tenant_admin',
    nextRole: 'tenant_admin',
    sameTenant: false,
  }),
  { allowed: true },
  'superadmin gerencia qualquer tenant e admin'
);

// 4. Garantir limite de Serverless Functions Vercel Hobby (<= 12 arquivos sem prefixo _)
const apiFiles = fs
  .readdirSync(path.join(ROOT, 'api'))
  .filter((f) => f.endsWith('.js') && !f.startsWith('_'));
assert.ok(
  apiFiles.length <= 12,
  `Limite de 12 funções Vercel Hobby excedido! Encontradas: ${apiFiles.length} (${apiFiles.join(', ')})`
);

console.log('ALL_V339_TESTS_PASSED');
