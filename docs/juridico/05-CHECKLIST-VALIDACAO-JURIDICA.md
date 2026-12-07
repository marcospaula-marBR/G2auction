# CHECKLIST DE VALIDAÇÃO JURÍDICA PRÉ-COMERCIALIZAÇÃO (BLOCO 1)

Este roteiro foi preparado para agilizar a revisão do seu advogado sobre os 4 documentos em `docs/juridico/` e confirmar que o código da plataforma reflete fielmente as obrigações legais.

---

## 1. Pontos que dependem de preenchimento societário (`[PREENCHER]`)
Busque por `[PREENCHER` nos arquivos `01` a `03` e insira os dados finais da empresa operadora:
- [ ] **Razão Social completa, CNPJ/MF e Endereço da Sede** (`01-TERMOS-DE-USO.md` e `02-POLITICA-DE-PRIVACIDADE-LGPD.md`).
- [ ] **E-mail oficial do Encarregado (DPO)** para requisições LGPD (`02-POLITICA-DE-PRIVACIDADE-LGPD.md` — ex: `dpo@arremateos.com.br` e `support_email` padrão no banco).
- [ ] **Foro de eleição (Comarca/UF)** (`01-TERMOS-DE-USO.md`).
- [ ] **Política de reembolso/cancelamento para planos anuais e contratos B2B White-Label** (`01-TERMOS-DE-USO.md`, cláusula 4.2/4.3).
- [ ] **Teto contratual de indenização** (ex: soma dos últimos 3 ou 12 meses pagos) (`01-TERMOS-DE-USO.md`, cláusula 7.3).
- [ ] **Prazo de comunicação de incidente de segurança ao Licenciado White-Label** (ex: 48h úteis) e prazo para exportação de dados após cancelamento (`03-ANEXO-DPA-WHITELABEL-B2B2C.md`, cláusulas 3 e 5).

---

## 2. Verificações Técnicas e de LGPD já implementadas no Software (`v3.39.0`)
Confirme com seu jurídico que estas salvaguardas técnicas atendem à expectativa regulatória:
- [x] **Registro de Consentimento Auditável (`public.legal_consents` + `public.tenant_members`):** ao criar conta ou solicitar Magic Link / Google Auth, o usuário marca o aceite obrigatório vinculado à versão vigente (`2026-12-07-v1`), gravando `user_id`, `tenant_id`, `document_type`, `document_version`, `accepted_at` e `user_agent`.
- [x] **Segregação White-Label por Empresa (`tenant_id`):** clientes que entram pelo domínio/link de um Licenciado White-Label são gravados no `tenant_id` daquele Licenciado (e não misturados no tenant global da plataforma).
- [x] **Autonomia do Controlador White-Label:** o Licenciado (`tenant_admin`) consegue visualizar os usuários vinculados à sua empresa no **White-Label Studio**, conferir o aceite LGPD e **bloquear/reativar** acessos imediatamente, além de revogar `share_tokens`.
- [x] **Recuperação de Senha Completa:** fluxo nativo de *"Esqueci minha senha"* (`resetPasswordForEmail`) + tela segura de *"Definir Nova Senha"* (`PASSWORD_RECOVERY` + `updateUser`).
- [x] **Anonimização de Logs de Token (`share_token_hits`):** registra hash SHA-256 truncado de IP+User-Agent (`visitor_hash`), sem armazenar IP bruto em texto claro na listagem pública.
- [x] **Trava Backend de Plano e Cota IA:** mesmo que alguém tente chamar `/api/location-intelligence` diretamente fora da interface, o servidor exige plano Pro/Enterprise para `Melhores Ofertas IA` e debita cota atômica por empresa.

---

## 3. Pontos operacionais recomendados antes de escalar tráfego pago / cursos
- [ ] **Google Gemini API (Tier Pago / Cloud Billing):** garantir que a chave `GEMINI_API_KEY` configurada na Vercel esteja vinculada a projeto com faturamento ativo (nos termos do Google Workspace/Cloud Gemini API Paid Services, os prompts enviados via API paga não são usados para treinar modelos públicos).
- [ ] **SMTP Personalizado no Supabase:** confirmar no painel do Supabase (*Authentication → SMTP Settings*) o envio com domínio próprio (`noreply@seudominio.com.br`) com SPF/DKIM configurados para evitar que e-mails de *Magic Link* e *Recuperação de Senha* caiam em spam ou expirem por *Safe Links* corporativos.
- [ ] **Redirect URLs no Supabase Auth:** adicionar na lista *Authentication → URL Configuration → Redirect URLs* do Supabase tanto o domínio oficial quanto o padrão `https://*` (ou domínios customizados dos clientes White-Label) para que o link de recuperação de senha funcione em qualquer domínio próprio.
- [ ] **Bloco 2 (Automação Stripe):** criar os produtos/preços na Stripe (Starter R$ 597, Pro R$ 1.390, Enterprise R$ 2.990 + variantes anuais) quando estiver pronto para ligar o Checkout + Webhook automático.
