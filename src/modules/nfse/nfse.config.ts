/**
 * Per-tenant NFS-e configuration.
 * Loaded from `tenant_nfse_config` table or env vars.
 */
export interface TenantNfseConfig {
  tenantId: string;
  /** PlugNotas API Key for this tenant */
  plugnotasApiKey: string;
  /** CNPJ do prestador (sem formatação) */
  cnpj: string;
  /** Inscrição municipal do prestador */
  inscricaoMunicipal: string;
  /** Código IBGE do município do prestador */
  municipioCodigoIbge: string;
  /** Nome fantasia do prestador (opcional) */
  nomeFantasia?: string;
  /** Série padrão do RPS */
  serieRpsPadrao: string;
  /** Tipo padrão do RPS (1 = RPS, 2 = Misto, 3 = Cupom) */
  tipoRpsPadrao: string;
  /** Webhook secret para validação HMAC */
  webhookSecret?: string;
}

/**
 * Global PlugNotas configuration (sandbox vs production).
 */
export interface PlugNotasGlobalConfig {
  baseUrl: string;
  /** Timeout in ms for PlugNotas API calls */
  timeoutMs: number;
  /**
   * Minimum minutes a job must be pending before polling fallback triggers.
   * Default: 5.
   */
  pollingFallbackMinutes: number;
}

export const PLUGNOTAS_SANDBOX_URL = 'https://api.sandbox.plugnotas.com.br';
export const PLUGNOTAS_PROD_URL = 'https://api.plugnotas.com.br';

/**
 * Returns the global PlugNotas config from environment variables.
 * Set `PLUGNOTAS_ENV=production` to target the production API.
 */
export function getPlugNotasGlobalConfig(): PlugNotasGlobalConfig {
  const env = process.env.PLUGNOTAS_ENV ?? 'sandbox';
  return {
    baseUrl: env === 'production' ? PLUGNOTAS_PROD_URL : PLUGNOTAS_SANDBOX_URL,
    timeoutMs: parseInt(process.env.PLUGNOTAS_TIMEOUT_MS ?? '10000', 10),
    pollingFallbackMinutes: parseInt(
      process.env.PLUGNOTAS_POLLING_FALLBACK_MINUTES ?? '5',
      10,
    ),
  };
}

/**
 * Loads per-tenant config from environment variables.
 * Env var pattern: `NFSE_TENANT_{TENANT_ID}_{FIELD}` (uppercased, hyphens → underscores).
 *
 * Example for tenant "acme":
 *   NFSE_TENANT_ACME_PLUGNOTAS_API_KEY=...
 *   NFSE_TENANT_ACME_CNPJ=12345678000195
 *   NFSE_TENANT_ACME_INSCRICAO_MUNICIPAL=123456
 *   NFSE_TENANT_ACME_MUNICIPIO_CODIGO_IBGE=3505708
 *
 * In production, prefer loading from the `tenant_nfse_config` DB table
 * via NfseConfigRepository.
 */
export function getTenantNfseConfigFromEnv(
  tenantId: string,
): TenantNfseConfig | null {
  const prefix = `NFSE_TENANT_${tenantId.toUpperCase().replace(/-/g, '_')}`;
  const apiKey = process.env[`${prefix}_PLUGNOTAS_API_KEY`];
  const cnpj = process.env[`${prefix}_CNPJ`];
  const inscricaoMunicipal = process.env[`${prefix}_INSCRICAO_MUNICIPAL`];
  const municipioCodigoIbge = process.env[`${prefix}_MUNICIPIO_CODIGO_IBGE`];

  if (!apiKey || !cnpj || !inscricaoMunicipal || !municipioCodigoIbge) {
    return null;
  }

  return {
    tenantId,
    plugnotasApiKey: apiKey,
    cnpj,
    inscricaoMunicipal,
    municipioCodigoIbge,
    nomeFantasia: process.env[`${prefix}_NOME_FANTASIA`],
    serieRpsPadrao: process.env[`${prefix}_SERIE_RPS`] ?? '1',
    tipoRpsPadrao: process.env[`${prefix}_TIPO_RPS`] ?? '1',
    webhookSecret: process.env[`${prefix}_WEBHOOK_SECRET`],
  };
}
