# ANEXO DPA — LICENCIAMENTO WHITE-LABEL B2B2C E ACORDO DE TRATAMENTO DE DADOS

**Última atualização / Versão:** `2026-12-07-v1`
**Aplicabilidade:** Integrante aos Termos de Uso sempre que o CONTRATANTE operar com marca própria (`White-Label`), domínio/subdomínio customizado ou distribuição de acesso para alunos, clientes, investidores ou parceiros.

---

## 1. DEFINIÇÃO DE PAPÉIS NA LGPD (CONTROLADOR vs. OPERADOR)

1.1. No âmbito das operações realizadas pelo ambiente **White-Label** do **LICENCIADO**:
- O **LICENCIADO** (imobiliária, consultoria, infoprodutor, mentoria ou escritório contratante) é o **CONTROLADOR** dos dados pessoais de seus próprios clientes finais, alunos, investidores, cotistas e parceiros cadastrados ou convidados por meio de seu link, subdomínio, domínio próprio ou tokens de acesso (`share_tokens`).
- A **PLATAFORMA** (`[PREENCHER: Razão Social da Fornecedora]`) atua como **OPERADORA** tecnológica, tratando tais dados exclusivamente em nome do **LICENCIADO** e segundo as funcionalidades por ele habilitadas no sistema.

1.2. **Gestão de Usuários Finais:** Cabe ao **LICENCIADO** (por meio do perfil `tenant_admin` no **White-Label Studio**) a gestão operacional direta sobre sua própria base de clientes finais, incluindo:
- Criação, compartilhamento e revogação de links rastreáveis com prazo de validade ou limite de acessos (`share_tokens`);
- Bloqueio ou reativação imediata do acesso de usuários vinculados ao seu ambiente (`tenant_members`);
- Atendimento inicial a solicitações de suporte comercial, cobrança junto aos seus clientes e pedidos de exercício de direitos LGPD no que tange à relação comercial do Licenciado.

1.3. **Papel da Plataforma perante o Licenciado:** A **PLATAFORMA** mantém sob sua gestão direta a relação contratual **com o LICENCIADO** (ativação/suspensão da assinatura do *tenant*, limites globais de plano/créditos de IA, suporte técnico N2/N3 e manutenção da infraestrutura multi-tenant).

---

## 2. DECLARAÇÕES E GARANTIAS DO LICENCIADO (CONTROLADOR)

O **LICENCIADO** declara e garante que:
- Possui base legal válida (art. 7º da LGPD) para cadastrar dados de cotistas (SPE/SCP), parceiros ou convidados em seu ambiente White-Label e para enviar links ou alertas a seus clientes;
- Não comercializará o acesso White-Label como se fosse produto financeiro regulado sem as devidas licenças aplicáveis (CVM/BACEN/CRECI/OAB), caso atue como gestor de recursos de terceiros;
- Reproduzirá ou disponibilizará de forma clara aos seus clientes finais as condições informativas de isenção de responsabilidade sobre leilões e Inteligência Artificial;
- Manterá sigilo de suas credenciais administrativas (`tenant_admin`) e revogará prontamente acessos de ex-colaboradores ou alunos cujo contrato tenha se encerrado.

---

## 3. OBRIGAÇÕES DA PLATAFORMA (OPERADORA)

A **PLATAFORMA** compromete-se a:
- Tratar os dados vinculados ao ambiente do **LICENCIADO** estritamente para execução do serviço SaaS contratado, sem comercializar a carteira de clientes finais do Licenciado para terceiros concorrentes;
- Manter isolamento lógico multi-tenant entre empresas distintas no banco de dados (*Row Level Security* e vinculação por `tenant_id`);
- Adotar medidas técnicas e administrativas razoáveis de segurança da informação;
- Notificar o **LICENCIADO** em prazo razoável (`[PREENCHER PELO JURÍDICO: ex. até 48 horas úteis]`) caso tome ciência de incidente de segurança confirmado que possa acarretar risco ou dano relevante aos dados pessoais vinculados ao seu ambiente, prestando suporte técnico para apuração.

---

## 4. INDEPENDÊNCIA ENTRE AS PARTES E DIREITO DE REGRESSO

4.1. O Licenciamento White-Label **não cria** sociedade, joint venture, vínculo empregatício, franquia formal ou representação comercial entre a **PLATAFORMA** e o **LICENCIADO**.

4.2. O **LICENCIADO** responderá exclusiva e integralmente pelas promessas comerciais, mentorias, ofertas de retorno financeiro garantido, captação de cotas ou prestação de serviços imobiliários/jurídicos ofertados sob sua própria marca aos seus clientes finais, obrigando-se a manter a **PLATAFORMA** indene e reembolsá-la em caso de condenação decorrente de conduta exclusiva do Licenciado.

---

## 5. ENCERRAMENTO DO CONTRATO WHITE-LABEL

5.1. Encerrada ou cancelada a assinatura White-Label, o **LICENCIADO** poderá solicitar a exportação de seus registros cadastrais próprios (Livro Caixa, imóveis gerenciados, cotistas e lista de membros) no prazo de `[PREENCHER PELO JURÍDICO: ex. 30 (trinta) dias]`, após o qual a Plataforma poderá anonimizar ou eliminar os dados do ambiente, ressalvadas obrigações legais de guarda.
