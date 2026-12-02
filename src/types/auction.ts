export type AcquisitionType = 'Leilão Judicial' | 'Leilão Extrajudicial' | 'Venda Direta Banco' | 'REO';
export type OccupancyStatus = 'Ocupado' | 'Desocupado' | 'Em Desocupação' | 'Desconhecido';
export type ProvenanceType = 'CONFIRMADO' | 'DADO OFICIAL' | 'ESTIMATIVA IA' | 'DADO DE MERCADO' | 'REQUER VALIDAÇÃO';
export type LifecycleStep = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8; // 1: Cadastro, 2: Escolha, 3: Edital, 4: Habilitação, 5: Lance, 6: Arrematação, 7: Posse/Reforma, 8: Venda/Locação

export interface ComparableProperty {
  id: string;
  title: string;
  area: number;
  price: number;
  pricePerM2: number;
  distanceMeters: number;
  bedrooms: number;
  source: string;
  listingUrl?: string;
}

export interface NewsItem {
  id: string;
  headline: string;
  summary: string;
  source: string;
  date: string;
  verificationStatus: 'CONFIRMED' | 'UNVERIFIED' | 'USER_REPORT';
  impact: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
}

export interface Property {
  id: string;
  code: string;
  sourcePropertyId?: string;
  sourceCode?: string;
  title: string;
  description: string;
  category: 'Apartamento' | 'Casa' | 'Terreno' | 'Comercial' | 'Galpão';
  acquisitionType: AcquisitionType;
  occupancyStatus: OccupancyStatus;

  // Endereço e Geolocalização
  address: {
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
    zip: string;
    lat: number;
    lng: number;
    geocodePrecision?: 'EXACT_ADDRESS' | 'STREET' | 'NEIGHBORHOOD' | 'CITY_CENTER';
  };

  // Valores do Leilão
  appraisalValue: number; // Valor de avaliação oficial
  firstAuctionPrice: number;
  firstAuctionDate: string;
  secondAuctionPrice: number; // Mínimo no 2º leilão
  secondAuctionDate: string;
  currentBid?: number;

  // Características Físicas
  area: number;
  bedrooms: number;
  bathrooms: number;
  parkingSpaces: number;
  floor?: number;

  // Leiloeiro e Antifraude
  auctioneerName: string;
  auctioneerSite: string;
  isAuctioneerVerified: boolean;
  bankName: string; // Origem do Banco: Caixa Econômica Federal, Bradesco, Itaú, BB, etc.
  originBank?: 'Caixa Econômica Federal' | 'Banco do Brasil' | 'Bradesco' | 'Itaú' | 'Santander' | 'Outro Banco';
  caixaModalidad?: 'Venda Direta Extrajudicial Caixa' | '1º Leilão Caixa (100% Avaliação)' | '2º Leilão Caixa (Deságio Mínimo)' | 'Licitação Aberta Caixa' | 'Leilão Extrajudicial Banco';
  acceptsFGTS?: boolean;
  acceptsBankFinancing?: boolean;
  paymentConditions?: string;
  maxInstallments?: number;
  minDownPayment?: number;
  minInstallmentValue?: number;
  hasBothAuctions?: boolean;
  caixaContractNumber?: string;
  processNumber?: string;
  courtName?: string;

  // Passivos e Débitos
  debts: {
    iptu: number;
    condominium: number;
    legalDebts: number;
    utilityDebts: number;
    isBuyerResponsible: boolean;
  };

  // Inteligência de Mercado e Preço/m²
  estimatedMarketPrice: number;
  askingPricePerM2Range: [number, number];
  estimatedMarketPricePerM2: number;
  acquisitionPricePerM2: number;
  apparentDiscountPercentage: number;

  // Scores
  opportunityScore: number;
  riskScore: number;
  liquidityScore: number;
  locationScore: number;
  legalComplexityScore: number;
  renovationEstimate: number;

  // Inteligência Geográfica e de Entorno
  safetyIndex: {
    level: 'Baixo Risco' | 'Risco Moderado' | 'Atenção Estatística';
    score: number; // 0 a 10
    recentIncidentsCount: number;
    summary: string;
    provenance: ProvenanceType;
  };
  floodRisk: {
    level: 'Mínimo' | 'Moderado' | 'Elevado';
    distanceToRiskZoneMeters: number;
    summary: string;
  };
  noiseIndex: {
    level: 'Silencioso' | 'Moderado' | 'Intenso (Vida Noturna/Vias)';
    sources: string[];
    summary: string;
  };
  urbanAmenities: {
    walkabilityScore: number;
    schoolsNearby: number;
    hospitalsNearby: number;
    supermarketsNearby: number;
    publicTransportNearby: number;
  };

  // Notícias e Comparáveis
  newsIntelligence: NewsItem[];
  comparables: ComparableProperty[];

  // Mídia e Documentos
  images: string[];
  editalUrl: string;
  matriculaUrl: string;

  // Estágio no Funil
  lifecycleStep: LifecycleStep;

  // Financiabilidade
  isFinancable: boolean;
  minDownPaymentPercentage: number;
}

export type LedgerEntryType = 'INFLOW' | 'OUTFLOW';

export type LedgerCategory =
  | 'Aporte de Capital'
  | 'Venda do Imóvel'
  | 'Aluguel / Renda'
  | 'Reembolso / Restituição'
  | 'Outras Entradas'
  | 'Arrematação'
  | 'Comissão Leiloeiro'
  | 'ITBI'
  | 'Escritura & Cartório'
  | 'Honorários Advocatícios'
  | 'Mão de Obra Reforma'
  | 'Materiais Reforma'
  | 'Desocupação'
  | 'IPTU / Condomínio'
  | 'Corretagem de Venda'
  | 'Imposto de Renda'
  | 'Outros';

export interface LedgerEntry {
  id: string;
  tenantId?: string;
  propertyId: string;
  type?: LedgerEntryType;
  category: LedgerCategory;
  amount: number;
  date: string;
  supplier: string;
  description: string;
  provenance: 'VOICE_REGISTERED' | 'DOCUMENT_EXTRACTED' | 'MANUAL';
  invoiceUrl?: string;
  source?: 'supabase' | 'local';
}

export type ManagedPropertyStatus =
  | 'EM_ANALISE'
  | 'ARREMATADO'
  | 'EM_REFORMA'
  | 'A_VENDA'
  | 'VENDIDO';

export interface ManagedPropertyRecord {
  id: string;
  tenantId: string;
  sourcePropertyId?: string;
  title: string;
  address: string;
  city: string;
  state: string;
  neighborhood?: string;
  bankName?: string;
  imageUrl?: string;
  status: ManagedPropertyStatus;
  acquisitionPrice: number;
  appraisalValue: number;
  estimatedMarketPrice: number;
  renovationEstimate: number;
  auctionDate?: string;
  linkedVehicleId?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PropertyProposalNote {
  id: string;
  propertyId: string;
  date: string;
  kind: 'PROPOSTA' | 'LANCE' | 'VISTORIA' | 'JURIDICO' | 'OBSERVACAO';
  title: string;
  amount?: number;
  counterparty?: string;
  status?: 'ABERTA' | 'ACEITA' | 'RECUSADA' | 'CONCLUIDA';
  details?: string;
}

export interface InvestorProfileRecord {
  id: string;
  tenantId: string;
  userId?: string;
  fullName: string;
  documentCode?: string;
  email: string;
  phone: string;
  whatsapp: string;
  city: string;
  state: string;
  avatar?: string;
  availableCapital: number;
  riskProfile: 'CONSERVADOR' | 'MODERADO' | 'ARROJADO';
  targetRoiPct: number;
  updatedAt: string;
}

export interface RenovationItem {
  id: string;
  tenantId?: string;
  propertyId: string;
  category: string;
  task: string;
  estimatedCost: number;
  status: 'Pendente' | 'Em Andamento' | 'Concluído';
  assignedContractor: string;
  source?: 'supabase' | 'local';
}

export interface RenovationPhoto {
  id: string;
  tenantId?: string;
  propertyId: string;
  label: string;
  stage: 'ANTES' | 'EM_REFORMA' | 'DEPOIS';
  imageDataUrl: string;
  createdAt: string;
  source?: 'supabase' | 'local';
}

export interface PartnerService {
  id: string;
  title: string;
  description: string;
  price: number;
  billingModel: 'Fixo' | 'Por m²' | 'Comissão %' | 'Por Hora';
  turnaroundDays: number;
}

export interface Partner {
  id: string;
  name: string;
  role:
  | 'Advogado Especialista'
  | 'Corretor de Imóveis'
  | 'Administrador / Despachante'
  | 'Pedreiro / Reforma'
  | 'Engenheiro / Arquiteto'
  | 'Avaliador Imobiliário'
  | 'Despachante Imobiliário'
  | 'Mestre de Obras / Empreiteiro'
  | 'Pedreiro'
  | 'Leiloeiro Homologado'
  | 'Engenheiro Civil';
  city: string;
  state: string;
  rating: number;
  completedJobsCount: number;
  onTimeRate: number;
  trustScore: number; // 0-100
  phone: string;
  whatsapp?: string;
  avatar: string;
  specialty: string;
  verified?: boolean;
  registrationCode?: string;
  startingPrice?: number;
  responseTimeHours?: number;
  splitReady?: boolean;
  approvalStatus?: 'HOMOLOGADO' | 'EM_HOMOLOGACAO' | 'SUSPENSO';
  source?: 'supabase' | 'demo';
  tenantId?: string;
  userId?: string;
  email?: string;
  pixKey?: string;
  dbStatus?: 'PENDING' | 'APPROVED' | 'SUSPENDED';
  services?: PartnerService[];
}

export interface InvestmentScenario {
  name: 'Pessimista' | 'Base' | 'Otimista';
  salePrice: number;
  renovationCost: number;
  holdingTimeMonths: number;
  netProfit: number;
  roi: number;
  irrAnnual: number;
}

export interface UserProfile {
  id: string;
  name: string;
  role: 'Investidor Iniciante' | 'Flipper Profissional' | 'Family Office' | 'Operador G2';
  totalCapital: number;
  allocatedCapital: number;
  activeInvestmentsCount: number;
  targetRoi: number;
  targetIrr: number;
}
