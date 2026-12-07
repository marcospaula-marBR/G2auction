# POLÍTICA DE PRIVACIDADE E PROTEÇÃO DE DADOS PESSOAIS (LGPD)

**Última atualização / Versão:** `2026-12-07-v1`
**Conformidade Legal:** Lei Federal nº 13.709/2018 (LGPD), Marco Civil da Internet (Lei nº 12.965/2014) e Código de Defesa do Consumidor.

---

## 1. CONTROLADOR E ENCARREGADO (DPO)

- **Controladora (para assinantes diretos da Plataforma e dados operacionais do SaaS):** `[PREENCHER PELO JURÍDICO: Razão Social Completa]`, CNPJ nº `[PREENCHER: XX.XXX.XXX/0001-XX]`, endereço `[PREENCHER: Endereço Completo]`.
- **Canal Oficial do Encarregado pelo Tratamento de Dados (DPO):** `[PREENCHER: dpo@arremateos.com.br ou e-mail jurídico designado]`.
- **Nota sobre Ambiente White-Label (B2B2C):** Quando o USUÁRIO final acessa a Plataforma por meio de link, subdomínio ou domínio próprio de um **Licenciado White-Label** (consultoria, imobiliária ou escola de leilões), esse **Licenciado atua como Controlador** dos dados de seus clientes/alunos, figurando a Plataforma como **Operadora** técnica nos termos do **Anexo DPA**.

---

## 2. QUAIS DADOS PESSOAIS COLETAMOS

Dependendo de como o titular utiliza a Plataforma, tratamos as seguintes categorias de dados:

| Categoria | Exemplos de Dados Armazenados | Finalidade Principal |
| :--- | :--- | :--- |
| **Cadastro & Autenticação** | Nome completo, e-mail, telefone/WhatsApp, identificador UUID, perfil (`investor` / `partner` / `tenant_admin`), provedor de login (Magic Link / Senha / Google). | Autenticação segura, recuperação de senha, controle de acesso por empresa e comunicações operacionais. |
| **Perfil de Investidor & Radar IA** | Faixas de investimento, estados/cidades de interesse, preferências de imóvel e alertas gerados. | Personalização de filtros e disparo de notificações configuradas pelo próprio usuário (e-mail, push, WhatsApp/Telegram quando habilitados). |
| **Parceiros Especialistas** | Nome, especialidade, registro profissional (ex: CRECI, OAB, CREA), telefone, cidade/UF e chave/identificador de repasse quando cadastrado. | Exibição no Marketplace de Parceiros e viabilização de contratação com divisão de pagamento (*split*). |
| **Documentos & Análises IA** | Matrículas imobiliárias em PDF ou texto enviadas para análise, histórico de simulações de investimento e despesas no Livro Caixa / Obra. | Execução de leitura técnica assistida por IA, cálculo financeiro e geração de relatórios PDF solicitados pelo usuário. |
| **Área do Investidor (SPE/SCP)** | Nome, e-mail e dados de cotas de participação inseridos pelo gestor da empresa assinante (Plano Enterprise). | Controle de aportes, livro-razão, cálculo de ROI vs. CDI/IPCA do Banco Central e emissão de extratos do cotista. |
| **Segurança, Auditoria & Anti-Vazamento** | Registro de aceite dos Termos (`legal_consents`: versão, data/hora, navegador/user-agent), logs de uso de tokens (`share_token_hits`: hash anonimizado de IP/dispositivo e contador de acessos) e logs de consumo de IA. | Cumprimento legal (LGPD/Marco Civil), prevenção a fraudes, bloqueio de viralização indevida e auditoria de cotas do plano. |
| **Faturamento e Pagamentos** | Dados cadastrais básicos de faturamento e identificador de assinatura junto ao gateway (Stripe/Asaas). **Não armazenamos números completos de cartão de crédito ou CVV em nossos servidores.** | Cobrança recorrente, emissão fiscal e controle de status da assinatura (`ACTIVE` / `PAST_DUE` / `CANCELED`). |

---

## 3. BASES LEGAIS UTILIZADAS (ART. 7º DA LGPD)

- **Execução de contrato ou procedimentos preliminares (Art. 7º, V):** entrega do software, autenticação, análises solicitadas, cobrança e suporte técnico.
- **Cumprimento de obrigação legal ou regulatória (Art. 7º, II):** guarda de registros de acesso e comprovação de consentimentos eletrônicos, obrigações fiscais e contábeis.
- **Legítimo interesse (Art. 7º, IX):** prevenção contra abuso, *scraping*, compartilhamento não autorizado de links (`share_tokens`) e segurança da infraestrutura.
- **Consentimento (Art. 7º, I):** quando exigido para envio de alertas facultativos de oportunidades, comunicações comerciais ou aceites específicos.

---

## 4. COMPARTILHAMENTO COM SUBOPERADORES E TRANSFERÊNCIA INTERNACIONAL

Para operar em nuvem com alta disponibilidade, os dados estritamente necessários trafegam e são processados pelos seguintes suboperadores tecnológicos sob padrões de criptografia TLS em trânsito e proteção em repouso:
1. **Supabase (Infraestrutura de Banco de Dados PostgreSQL e Autenticação):** armazenamento isolado por políticas de segurança (*Row Level Security — RLS*).
2. **Vercel (Hospedagem Web e Funções Serverless):** entrega da aplicação e processamento de requisições de API.
3. **Google Gemini API (Processamento de Linguagem Natural / IA):** envio pontual do texto de matrícula ou contexto do imóvel para geração da análise solicitada. **Recomendação:** configurar uso via plano pago/API corporativa onde prompts não treinam modelos públicos. `[PREENCHER PELO JURÍDICO: confirmar tier da API Gemini utilizada em produção]`.
4. **Stripe / Gateways de Pagamento (Stripe, Asaas, Pagar.me):** processamento financeiro e *split* de pagamentos.
5. **Fontes Públicas Consultadas (IBGE / Banco Central SGS):** consultas agregadas de indicadores públicos municipais e taxas econômicas (sem envio de dados pessoais do usuário).

---

## 5. RETENÇÃO, EXCLUSÃO E DIREITOS DO TITULAR (ART. 18 DA LGPD)

5.1. **Direitos Garantidos:** O titular pode, a qualquer momento, solicitar:
- Confirmação da existência de tratamento e acesso aos dados;
- Correção de dados incompletos, inexatos ou desatualizados;
- Portabilidade ou eliminação de dados pessoais tratados com base em consentimento, ressalvadas as hipóteses legais de guarda obrigatória;
- Revogação de consentimento e revisão de bloqueios de acesso em seu ambiente.

5.2. **Como Solicitar:** Pelo botão **"Exercer Direitos LGPD"** dentro da Plataforma ou via e-mail oficial para `[PREENCHER: dpo@arremateos.com.br]`. Caso o titular seja cliente de uma empresa White-Label, a Plataforma encaminhará/coordenará a solicitação com o respectivo Licenciado Controlador.

5.3. **Prazos de Retenção:** Dados cadastrais e operacionais permanecem ativos enquanto durar a conta/assinatura. Após encerramento ou solicitação de exclusão, logs fiscais e registros de segurança/aceite legal poderão ser mantidos pelo prazo prescricional ou legal aplicável (até 5 anos para registros fiscais/contratuais e 6 meses nos termos do Marco Civil da Internet, Art. 15).

---

## 6. COOKIES E ARMAZENAMENTO LOCAL (LOCALSTORAGE)

Utilizamos armazenamento local estritamente necessário no navegador para:
- Manter sessão autenticada e preferências visuais do ambiente White-Label;
- Contabilizar o limite de prévias anônimas antes do login;
- Viabilizar instalação como aplicativo (PWA) e cache de atualização de versão.

---

## 7. SEGURANÇA DA INFORMAÇÃO

Aplicamos autenticação criptografada, tokens assinados, controles de acesso baseados em papel (*RBAC* e *RLS* no banco de dados), proteção contra SSRF no proxy de imagens, bloqueio imediato de usuários/tokens pelo gestor e backups criptografados periódicos.
