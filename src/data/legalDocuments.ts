export const LEGAL_TERMS_VERSION = '2026-12-07-v1';

export type LegalDocTab = 'terms' | 'privacy' | 'dpa' | 'risk';

export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDocumentContent {
  id: LegalDocTab;
  title: string;
  shortTitle: string;
  subtitle: string;
  version: string;
  sections: LegalSection[];
}

export function buildLegalDocuments(
  brandName: string = 'ArremateOS',
  supportEmail: string = 'suporte@arremateos.com.br'
): Record<LegalDocTab, LegalDocumentContent> {
  const brand = brandName.trim() || 'ArremateOS';
  const email = supportEmail.trim() || 'suporte@arremateos.com.br';

  return {
    terms: {
      id: 'terms',
      title: `Termos e Condições Gerais de Uso — ${brand}`,
      shortTitle: 'Termos de Uso',
      subtitle: 'Regras de acesso, planos comerciais, cotas de IA, propriedade intelectual e responsabilidade.',
      version: LEGAL_TERMS_VERSION,
      sections: [
        {
          heading: '1. Objeto e Natureza da Plataforma',
          paragraphs: [
            `A plataforma ${brand} opera como Software as a Service (SaaS) de apoio à pesquisa, triagem, análise financeira e gestão pós-arrematação de imóveis provenientes de leilões judiciais e extrajudiciais.`,
            `${brand} não é casa leiloeira, não realiza corretagem imobiliária, não presta consultoria jurídica/financeira regulada (OAB/CVM/CRECI) e não garante arrematação, desocupação, regularização registral ou retorno financeiro.`,
          ],
        },
        {
          heading: '2. Planos, Degustação (Trial) e Cotas de Inteligência Artificial',
          paragraphs: [
            'Os planos comerciais (Starter, Pro e Enterprise) possuem limites mensais específicos de análises completas de IA (25, 150 e 500 análises/mês, respectivamente), além de módulos diferenciados como Melhores Ofertas IA, Livro Caixa, Rede de Parceiros e Área do Investidor SPE/SCP.',
            'Quando habilitado, o período de degustação gratuita (Trial) tem duração padrão de 7 dias com cota limitada de 10 análises de IA. As cotas mensais não são cumulativas entre ciclos.',
          ],
        },
        {
          heading: '3. Uso Aceitável e Proteção Anti-Vazamento',
          paragraphs: [
            'É expressamente proibido realizar extração automatizada (scraping/crawling), compartilhar credenciais administrativas ou burlar travas de plano, limites de visualização anônima e links protegidos temporários (share_tokens).',
            'Relatórios PDF exportados preservam a identificação de origem e avisos técnicos da empresa emissora, sendo vedada sua adulteração para fins fraudulentos.',
          ],
        },
        {
          heading: '4. Cancelamento, Inadimplência e Suporte',
          paragraphs: [
            'Em caso de contratação online por consumidor final, aplica-se o direito de arrependimento em até 7 dias corridos (Art. 49 do CDC). Cancelamentos após esse prazo encerram a renovação do próximo ciclo, mantendo o acesso até o fim do período já quitado.',
            `Falhas recorrentes de pagamento podem suspender o acesso da empresa até regularização. Canal oficial de suporte: ${email}.`,
          ],
        },
      ],
    },
    privacy: {
      id: 'privacy',
      title: `Política de Privacidade e LGPD — ${brand}`,
      shortTitle: 'Privacidade (LGPD)',
      subtitle: 'Tratamento de dados pessoais em conformidade com a Lei Federal nº 13.709/2018 (LGPD).',
      version: LEGAL_TERMS_VERSION,
      sections: [
        {
          heading: '1. Dados Pessoais Tratados e Finalidades',
          paragraphs: [
            'Tratamos apenas dados necessários ao funcionamento da conta e dos módulos contratados: nome completo, e-mail, telefone/WhatsApp, identificador de sessão, preferências do Radar IA, registro profissional de parceiros (quando aplicável), arquivos enviados pelo usuário (matrículas/despesas), registro de aceite legal e metadados técnicos de segurança.',
            'Dados de cartão de crédito não são armazenados diretamente pela plataforma, sendo processados exclusivamente pelos gateways homologados.',
          ],
        },
        {
          heading: '2. Bases Legais (Art. 7º da LGPD) e Suboperadores',
          paragraphs: [
            'O tratamento fundamenta-se na execução contratual (Art. 7º, V), cumprimento de obrigação legal/regulatória (Art. 7º, II — Marco Civil e registros fiscais) e legítimo interesse para segurança anti-fraude (Art. 7º, IX).',
            'A infraestrutura utiliza suboperadores em nuvem com criptografia em trânsito e repouso (Supabase, Vercel, Google Gemini API para processamento sob demanda e processadores de pagamento).',
          ],
        },
        {
          heading: '3. Papel no Ambiente White-Label',
          paragraphs: [
            'Quando o usuário acessa um ambiente licenciado sob marca própria de terceiros, o respectivo Licenciado White-Label atua como Controlador dos dados de seus clientes/alunos, atuando a plataforma como Operadora técnica.',
          ],
        },
        {
          heading: '4. Direitos do Titular (Art. 18 da LGPD)',
          paragraphs: [
            'Você pode solicitar a qualquer momento confirmação de tratamento, acesso, correção, portabilidade ou eliminação de dados pessoais tratados com base em consentimento, observadas as guardas legais obrigatórias.',
            `Para exercer seus direitos, envie solicitação para: ${email}.`,
          ],
        },
      ],
    },
    dpa: {
      id: 'dpa',
      title: `Anexo DPA — Licenciamento White-Label B2B2C`,
      shortTitle: 'White-Label / DPA',
      subtitle: 'Responsabilidades entre a Plataforma (Operadora) e o Licenciado White-Label (Controlador).',
      version: LEGAL_TERMS_VERSION,
      sections: [
        {
          heading: '1. Controlador vs. Operadora',
          paragraphs: [
            'O Licenciado contratante dos planos White-Label é o único Controlador dos dados de seus clientes finais, alunos, investidores, cotistas SPE/SCP e convidados por link protegido.',
            'A Plataforma atua exclusivamente como Operadora tecnológica, provendo isolamento multi-tenant, autenticação e ferramentas para o Licenciado gerenciar seus próprios usuários e links.',
          ],
        },
        {
          heading: '2. Autonomia e Deveres do Licenciado',
          paragraphs: [
            'Cabe ao Licenciado (perfil tenant_admin) gerar/revogar tokens de compartilhamento, bloquear ou reativar usuários vinculados ao seu ambiente no White-Label Studio e responder pelas ofertas comerciais feitas sob sua marca.',
            'É dever do Licenciado garantir base legal válida ao cadastrar dados de terceiros (como cotistas ou parceiros) no sistema.',
          ],
        },
        {
          heading: '3. Segurança e Retenção ao Encerramento',
          paragraphs: [
            'Cada empresa contratante possui vínculo lógico segregado por tenant_id. Encerrada a assinatura White-Label, o Licenciado pode solicitar exportação de seus registros cadastrais no prazo contratual vigente antes da eliminação definitiva.',
          ],
        },
      ],
    },
    risk: {
      id: 'risk',
      title: 'Aviso de Risco — Leilões Imobiliários & Inteligência Artificial',
      shortTitle: 'Aviso de Risco & IA',
      subtitle: 'Declaração obrigatória sobre limitações da IA e dever de diligência antes de ofertar lances.',
      version: LEGAL_TERMS_VERSION,
      sections: [
        {
          heading: '1. Uso Estritamente Auxiliar da Inteligência Artificial',
          paragraphs: [
            'Os módulos Raio-X Local, Matrícula IA, Comitê IA, Melhores Ofertas IA, Assistente IA e Calculadora de Lance Máximo produzem estimativas automatizadas sujeitas a imprecisões ou variações de fontes públicas.',
            'Nenhuma análise automatizada substitui parecer jurídico imobiliário, perícia de engenharia ou análise contábil/tributária independente.',
          ],
        },
        {
          heading: '2. Diligência Obrigatória Antes do Lance',
          paragraphs: [
            'Antes de ofertar qualquer lance, o interessado deve obrigatoriamente: (a) ler o Edital Oficial completo do leilão e confirmar a praça ativa (1ª ou 2ª fase) e comissão do leiloeiro; (b) analisar certidão de matrícula atualizada do CRI; (c) apurar débitos de IPTU, condomínio (propter rem) e ações judiciais; e (d) verificar a situação física e de ocupação do imóvel.',
          ],
        },
        {
          heading: '3. Dados Bancários e Índices Econômicos',
          paragraphs: [
            'Imóveis exibidos são sincronizados de fontes externas e podem ser suspensos, alterados ou retirados pelos bancos/juízos a qualquer momento. Séries do IBGE e do Banco Central (BCB — CDI/Selic/IPCA) são referências históricas informativas e não garantem rentabilidade futura.',
          ],
        },
      ],
    },
  };
}
