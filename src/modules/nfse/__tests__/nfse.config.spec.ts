import { getTenantNfseConfigFromEnv, getPlugNotasGlobalConfig, PLUGNOTAS_SANDBOX_URL, PLUGNOTAS_PROD_URL } from '../nfse.config';

describe('nfse.config', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    process.env = { ...OLD_ENV };
  });

  afterEach(() => {
    process.env = OLD_ENV;
  });

  describe('getPlugNotasGlobalConfig()', () => {
    it('returns sandbox URL by default', () => {
      delete process.env.PLUGNOTAS_ENV;
      const cfg = getPlugNotasGlobalConfig();
      expect(cfg.baseUrl).toBe(PLUGNOTAS_SANDBOX_URL);
    });

    it('returns production URL when PLUGNOTAS_ENV=production', () => {
      process.env.PLUGNOTAS_ENV = 'production';
      const cfg = getPlugNotasGlobalConfig();
      expect(cfg.baseUrl).toBe(PLUGNOTAS_PROD_URL);
    });

    it('uses custom timeout and polling interval from env', () => {
      process.env.PLUGNOTAS_TIMEOUT_MS = '5000';
      process.env.PLUGNOTAS_POLLING_FALLBACK_MINUTES = '10';
      const cfg = getPlugNotasGlobalConfig();
      expect(cfg.timeoutMs).toBe(5000);
      expect(cfg.pollingFallbackMinutes).toBe(10);
    });
  });

  describe('getTenantNfseConfigFromEnv()', () => {
    it('returns null when required env vars are missing', () => {
      const result = getTenantNfseConfigFromEnv('some-tenant');
      expect(result).toBeNull();
    });

    it('returns config when all required env vars are set', () => {
      process.env.NFSE_TENANT_TEST_PLUGNOTAS_API_KEY = 'key-123';
      process.env.NFSE_TENANT_TEST_CNPJ = '12345678000195';
      process.env.NFSE_TENANT_TEST_INSCRICAO_MUNICIPAL = '000123';
      process.env.NFSE_TENANT_TEST_MUNICIPIO_CODIGO_IBGE = '3505708';

      const result = getTenantNfseConfigFromEnv('test');

      expect(result).not.toBeNull();
      expect(result!.plugnotasApiKey).toBe('key-123');
      expect(result!.cnpj).toBe('12345678000195');
      expect(result!.serieRpsPadrao).toBe('1');
    });

    it('normalises tenant id with hyphens to underscores for env lookup', () => {
      process.env.NFSE_TENANT_MY_TENANT_PLUGNOTAS_API_KEY = 'key-abc';
      process.env.NFSE_TENANT_MY_TENANT_CNPJ = '11222333000181';
      process.env.NFSE_TENANT_MY_TENANT_INSCRICAO_MUNICIPAL = '999';
      process.env.NFSE_TENANT_MY_TENANT_MUNICIPIO_CODIGO_IBGE = '1234567';

      const result = getTenantNfseConfigFromEnv('my-tenant');

      expect(result).not.toBeNull();
      expect(result!.tenantId).toBe('my-tenant');
    });

    it('returns null when only some required env vars are set', () => {
      process.env.NFSE_TENANT_PARTIAL_PLUGNOTAS_API_KEY = 'key-only';
      // Missing CNPJ, inscricao, municipio

      const result = getTenantNfseConfigFromEnv('partial');
      expect(result).toBeNull();
    });
  });
});
