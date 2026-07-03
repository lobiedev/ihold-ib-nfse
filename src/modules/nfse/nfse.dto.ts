export enum NfseStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  AUTHORIZED = 'authorized',
  CANCELLED = 'cancelled',
  ERROR = 'error',
}

export interface ServicoDto {
  /** Código do serviço conforme LC 116/2003 */
  codigoTributacaoMunicipio: string;
  /** Descrição do serviço prestado */
  discriminacao: string;
  /** Código do município onde o serviço foi prestado (IBGE) */
  municipioPrestacao?: string;
  /** Alíquota ISS (0-100) */
  aliquota: number;
  /** Valor total do serviço */
  valorServico: number;
  /** Valor base de cálculo ISS */
  baseCalculo?: number;
  /** Valor do ISS (se retido) */
  valorIss?: number;
  /** ISS retido na fonte */
  issRetido?: boolean;
}

export interface TomadorDto {
  /** CPF ou CNPJ do tomador */
  cpfCnpj: string;
  razaoSocial: string;
  email?: string;
  telefone?: string;
  endereco?: {
    logradouro: string;
    numero: string;
    complemento?: string;
    bairro: string;
    codigoMunicipio: string;
    uf: string;
    cep: string;
  };
}

export interface EmitNfseDto {
  /** Número do RPS (Recibo Provisório de Serviços) */
  numeroRps: number;
  /** Série do RPS */
  serieRps?: string;
  /** Data de competência (ISO 8601, ex: "2026-06-11") */
  dataCompetencia: string;
  servico: ServicoDto;
  tomador: TomadorDto;
  /** Mensagem opcional para o tomador */
  observacoes?: string;
  /** Enviar XML/PDF por email ao tomador */
  enviarEmail?: boolean;
}

export interface NfseJobResponseDto {
  jobId: string;
  status: NfseStatus;
  /** Preenchido quando status = authorized */
  nfseNumero?: string;
  xmlUrl?: string;
  pdfUrl?: string;
  /** Preenchido quando status = error */
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmitNfseResponseDto {
  jobId: string;
  status: NfseStatus.PENDING;
}

// Internal types for PlugNotas API request/response

export interface PlugNotasNfsePayload {
  competencia: string;
  prestador: {
    cpfCnpj: string;
    inscricaoMunicipal?: string;
    nomeFantasia?: string;
  };
  tomador: {
    cpfCnpj: string;
    razaoSocial: string;
    email?: string;
    telefone?: string;
    endereco?: {
      logradouro: string;
      numero: string;
      complemento?: string;
      bairro: string;
      codigoMunicipio: string;
      uf: string;
      cep: string;
    };
  };
  servico: {
    aliquota: number;
    discriminacao: string;
    iss: {
      retido: boolean;
    };
    valor: {
      servico: number;
      baseCalculo?: number;
      iss?: number;
    };
    codigo: {
      tributacaoMunicipio: string;
    };
    municipio?: string;
  };
  rps: {
    numero: number;
    serie: string;
    tipo: string;
    dataEmissao: string;
  };
  config?: {
    email?: {
      enviar: boolean;
    };
  };
}

export interface PlugNotasEmitResponse {
  protocolo: string;
  status: string;
}

export interface PlugNotasStatusResponse {
  protocolo: string;
  situacao: string;
  nfse?: {
    numero: string;
    xml?: string;
    pdf?: string;
  };
  mensagens?: Array<{ codigo: string; descricao: string }>;
}

export interface PlugNotasWebhookPayload {
  protocolo: string;
  situacao: string;
  nfse?: {
    numero: string;
    xml?: string;
    pdf?: string;
  };
  mensagens?: Array<{ codigo: string; descricao: string }>;
  timestamp: string;
}
