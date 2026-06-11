import {
  NfseService,
  NfseJobRepository,
  NfseConfigRepository,
  PlugNotasHttpAdapter,
  NfseJob,
  NotFoundError,
  ConfigNotFoundError,
} from '../nfse.service';
import { NfseStatus, EmitNfseDto } from '../nfse.dto';
import { TenantNfseConfig } from '../nfse.config';

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

const MOCK_CONFIG: TenantNfseConfig = {
  tenantId: 'tenant-acme',
  plugnotasApiKey: 'test-api-key',
  cnpj: '12345678000195',
  inscricaoMunicipal: '123456',
  municipioCodigoIbge: '3505708',
  nomeFantasia: 'Acme Ltda',
  serieRpsPadrao: '1',
  tipoRpsPadrao: '1',
  webhookSecret: 'super-secret',
};

const MOCK_DTO: EmitNfseDto = {
  numeroRps: 42,
  dataCompetencia: '2026-06-11',
  servico: {
    codigoTributacaoMunicipio: '14.01',
    discriminacao: 'Desenvolvimento de software',
    aliquota: 2,
    valorServico: 1000,
    issRetido: false,
  },
  tomador: {
    cpfCnpj: '98765432000188',
    razaoSocial: 'Cliente Corp',
    email: 'financeiro@cliente.com',
  },
};

function makeJob(overrides: Partial<NfseJob> = {}): NfseJob {
  return {
    id: 'job-uuid-1',
    tenantId: 'tenant-acme',
    plugnotasProtocolo: null,
    status: NfseStatus.PENDING,
    nfseNumero: null,
    xmlUrl: null,
    pdfUrl: null,
    error: null,
    payload: MOCK_DTO,
    createdAt: new Date('2026-06-11T10:00:00Z'),
    updatedAt: new Date('2026-06-11T10:00:00Z'),
    ...overrides,
  };
}

function makeJobRepo(overrides: Partial<NfseJobRepository> = {}): NfseJobRepository {
  return {
    create: jest.fn().mockResolvedValue(makeJob()),
    findById: jest.fn().mockResolvedValue(makeJob()),
    findByProtocolo: jest.fn().mockResolvedValue(makeJob({ plugnotasProtocolo: 'proto-123' })),
    updateStatus: jest.fn().mockImplementation((id, patch) =>
      Promise.resolve(makeJob({ ...patch, id } as any)),
    ),
    findStaleJobs: jest.fn().mockResolvedValue([]),
    ...overrides,
  };
}

function makeConfigRepo(
  config: TenantNfseConfig | null = MOCK_CONFIG,
): NfseConfigRepository {
  return {
    findByTenantId: jest.fn().mockResolvedValue(config),
  };
}

function makeHttpAdapter(
  overrides: Partial<PlugNotasHttpAdapter> = {},
): PlugNotasHttpAdapter {
  return {
    emit: jest.fn().mockResolvedValue({ protocolo: 'proto-123', status: 'processando' }),
    getStatus: jest.fn().mockResolvedValue({
      protocolo: 'proto-123',
      situacao: 'Autorizado',
      nfse: { numero: '1001', xml: 'https://plugnotas/xml', pdf: 'https://plugnotas/pdf' },
    }),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('NfseService', () => {
  describe('emit()', () => {
    it('returns 202 + jobId immediately', async () => {
      const jobRepo = makeJobRepo();
      const service = new NfseService(jobRepo, makeConfigRepo(), makeHttpAdapter());

      const result = await service.emit('tenant-acme', MOCK_DTO);

      expect(result.jobId).toBe('job-uuid-1');
      expect(result.status).toBe(NfseStatus.PENDING);
      expect(jobRepo.create).toHaveBeenCalledTimes(1);
    });

    it('throws ConfigNotFoundError when tenant has no config', async () => {
      const service = new NfseService(
        makeJobRepo(),
        makeConfigRepo(null),
        makeHttpAdapter(),
      );

      await expect(service.emit('unknown-tenant', MOCK_DTO)).rejects.toThrow(
        ConfigNotFoundError,
      );
    });

    it('fires background PlugNotas call and updates protocolo', async () => {
      const jobRepo = makeJobRepo();
      const http = makeHttpAdapter();
      const service = new NfseService(jobRepo, makeConfigRepo(), http);

      await service.emit('tenant-acme', MOCK_DTO);

      // Allow the fire-and-forget to settle
      await new Promise((r) => setTimeout(r, 50));

      expect(http.emit).toHaveBeenCalledWith(
        MOCK_CONFIG.plugnotasApiKey,
        expect.objectContaining({
          prestador: expect.objectContaining({ cpfCnpj: MOCK_CONFIG.cnpj }),
          rps: expect.objectContaining({ numero: 42 }),
        }),
      );

      expect(jobRepo.updateStatus).toHaveBeenCalledWith(
        'job-uuid-1',
        expect.objectContaining({
          status: NfseStatus.PROCESSING,
          plugnotasProtocolo: 'proto-123',
        }),
      );
    });

    it('marks job as error when PlugNotas emit fails', async () => {
      const jobRepo = makeJobRepo();
      const http = makeHttpAdapter({
        emit: jest.fn().mockRejectedValue(new Error('network error')),
      });
      const service = new NfseService(jobRepo, makeConfigRepo(), http);

      await service.emit('tenant-acme', MOCK_DTO);
      await new Promise((r) => setTimeout(r, 50));

      expect(jobRepo.updateStatus).toHaveBeenCalledWith(
        'job-uuid-1',
        expect.objectContaining({ status: NfseStatus.ERROR }),
      );
    });
  });

  describe('getJobStatus()', () => {
    it('returns job status DTO', async () => {
      const job = makeJob({
        status: NfseStatus.AUTHORIZED,
        nfseNumero: '1001',
        xmlUrl: 'https://x',
        pdfUrl: 'https://p',
      });
      const service = new NfseService(
        makeJobRepo({ findById: jest.fn().mockResolvedValue(job) }),
        makeConfigRepo(),
        makeHttpAdapter(),
      );

      const result = await service.getJobStatus('tenant-acme', 'job-uuid-1');

      expect(result.status).toBe(NfseStatus.AUTHORIZED);
      expect(result.nfseNumero).toBe('1001');
    });

    it('throws NotFoundError for unknown job', async () => {
      const service = new NfseService(
        makeJobRepo({ findById: jest.fn().mockResolvedValue(null) }),
        makeConfigRepo(),
        makeHttpAdapter(),
      );

      await expect(
        service.getJobStatus('tenant-acme', 'nonexistent'),
      ).rejects.toThrow(NotFoundError);
    });

    it('throws NotFoundError when job belongs to different tenant', async () => {
      const job = makeJob({ tenantId: 'other-tenant' });
      const service = new NfseService(
        makeJobRepo({ findById: jest.fn().mockResolvedValue(job) }),
        makeConfigRepo(),
        makeHttpAdapter(),
      );

      await expect(
        service.getJobStatus('tenant-acme', 'job-uuid-1'),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('handleWebhook()', () => {
    it('updates job to authorized on authorized webhook', async () => {
      const jobRepo = makeJobRepo({
        findByProtocolo: jest.fn().mockResolvedValue(makeJob({ plugnotasProtocolo: 'proto-123' })),
      });
      const service = new NfseService(jobRepo, makeConfigRepo(), makeHttpAdapter());

      await service.handleWebhook({
        protocolo: 'proto-123',
        situacao: 'Autorizado',
        nfse: { numero: '5001', xml: 'https://x', pdf: 'https://p' },
        timestamp: '2026-06-11T10:05:00Z',
      });

      expect(jobRepo.updateStatus).toHaveBeenCalledWith(
        'job-uuid-1',
        expect.objectContaining({
          status: NfseStatus.AUTHORIZED,
          nfseNumero: '5001',
        }),
      );
    });

    it('updates job to error on rejected webhook', async () => {
      const jobRepo = makeJobRepo({
        findByProtocolo: jest.fn().mockResolvedValue(makeJob({ plugnotasProtocolo: 'proto-123' })),
      });
      const service = new NfseService(jobRepo, makeConfigRepo(), makeHttpAdapter());

      await service.handleWebhook({
        protocolo: 'proto-123',
        situacao: 'Erro',
        mensagens: [{ codigo: 'E001', descricao: 'CNPJ inválido' }],
        timestamp: '2026-06-11T10:05:00Z',
      });

      expect(jobRepo.updateStatus).toHaveBeenCalledWith(
        'job-uuid-1',
        expect.objectContaining({ status: NfseStatus.ERROR }),
      );
    });

    it('logs warning for unknown protocolo but does not throw', async () => {
      const consoleSpy = jest.spyOn(console, 'warn').mockImplementation();
      const jobRepo = makeJobRepo({
        findByProtocolo: jest.fn().mockResolvedValue(null),
      });
      const service = new NfseService(jobRepo, makeConfigRepo(), makeHttpAdapter());

      await expect(
        service.handleWebhook({
          protocolo: 'unknown-proto',
          situacao: 'Autorizado',
          timestamp: '2026-06-11T10:05:00Z',
        }),
      ).resolves.not.toThrow();

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('unknown-proto'),
      );
      consoleSpy.mockRestore();
    });
  });

  describe('runPollingFallback()', () => {
    it('polls stale jobs and updates status', async () => {
      const staleJob = makeJob({
        id: 'stale-job',
        status: NfseStatus.PROCESSING,
        plugnotasProtocolo: 'proto-stale',
      });
      const jobRepo = makeJobRepo({
        findStaleJobs: jest.fn().mockResolvedValue([staleJob]),
      });
      const http = makeHttpAdapter({
        getStatus: jest.fn().mockResolvedValue({
          protocolo: 'proto-stale',
          situacao: 'Autorizado',
          nfse: { numero: '9999' },
        }),
      });
      const service = new NfseService(jobRepo, makeConfigRepo(), http);

      await service.runPollingFallback();

      expect(http.getStatus).toHaveBeenCalledWith(
        MOCK_CONFIG.plugnotasApiKey,
        'proto-stale',
      );
      expect(jobRepo.updateStatus).toHaveBeenCalledWith(
        'stale-job',
        expect.objectContaining({ status: NfseStatus.AUTHORIZED }),
      );
    });

    it('skips stale jobs without protocolo', async () => {
      const staleJob = makeJob({ id: 'stale-job', plugnotasProtocolo: null });
      const http = makeHttpAdapter();
      const service = new NfseService(
        makeJobRepo({ findStaleJobs: jest.fn().mockResolvedValue([staleJob]) }),
        makeConfigRepo(),
        http,
      );

      await service.runPollingFallback();

      expect(http.getStatus).not.toHaveBeenCalled();
    });
  });
});
