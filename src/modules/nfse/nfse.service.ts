import { randomUUID } from 'crypto';
import {
  EmitNfseDto,
  EmitNfseResponseDto,
  NfseJobResponseDto,
  NfseStatus,
  PlugNotasEmitResponse,
  PlugNotasNfsePayload,
  PlugNotasStatusResponse,
  PlugNotasWebhookPayload,
} from './nfse.dto';
import {
  TenantNfseConfig,
  getPlugNotasGlobalConfig,
  PlugNotasGlobalConfig,
} from './nfse.config';

// ---------------------------------------------------------------------------
// Repository interfaces (implementations wired by DI / ORM layer)
// ---------------------------------------------------------------------------

export interface NfseJob {
  id: string;
  tenantId: string;
  plugnotasProtocolo: string | null;
  status: NfseStatus;
  nfseNumero: string | null;
  xmlUrl: string | null;
  pdfUrl: string | null;
  error: string | null;
  payload: EmitNfseDto;
  createdAt: Date;
  updatedAt: Date;
}

export interface NfseJobRepository {
  create(data: Omit<NfseJob, 'id' | 'createdAt' | 'updatedAt'>): Promise<NfseJob>;
  findById(id: string): Promise<NfseJob | null>;
  findByProtocolo(protocolo: string): Promise<NfseJob | null>;
  updateStatus(
    id: string,
    patch: Partial<
      Pick<NfseJob, 'status' | 'nfseNumero' | 'xmlUrl' | 'pdfUrl' | 'error' | 'plugnotasProtocolo'>
    >,
  ): Promise<NfseJob>;
  /** Returns jobs in 'pending' or 'processing' status older than `olderThanMs` ms */
  findStaleJobs(olderThanMs: number): Promise<NfseJob[]>;
}

export interface NfseConfigRepository {
  findByTenantId(tenantId: string): Promise<TenantNfseConfig | null>;
}

// ---------------------------------------------------------------------------
// HTTP adapter interface (keeps service testable without real HTTP calls)
// ---------------------------------------------------------------------------

export interface PlugNotasHttpAdapter {
  emit(
    apiKey: string,
    payload: PlugNotasNfsePayload,
  ): Promise<PlugNotasEmitResponse>;
  getStatus(
    apiKey: string,
    protocolo: string,
  ): Promise<PlugNotasStatusResponse>;
}

// ---------------------------------------------------------------------------
// NfseService
// ---------------------------------------------------------------------------

export class NfseService {
  private readonly globalConfig: PlugNotasGlobalConfig;

  constructor(
    private readonly jobRepo: NfseJobRepository,
    private readonly configRepo: NfseConfigRepository,
    private readonly http: PlugNotasHttpAdapter,
  ) {
    this.globalConfig = getPlugNotasGlobalConfig();
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Emits an NFS-e for the given tenant.
   * Creates a job record and calls PlugNotas asynchronously.
   * Returns 202 + jobId in < 500ms — the actual NFS-e number arrives via webhook.
   */
  async emit(
    tenantId: string,
    dto: EmitNfseDto,
  ): Promise<EmitNfseResponseDto> {
    const config = await this.requireTenantConfig(tenantId);

    const job = await this.jobRepo.create({
      tenantId,
      plugnotasProtocolo: null,
      status: NfseStatus.PENDING,
      nfseNumero: null,
      xmlUrl: null,
      pdfUrl: null,
      error: null,
      payload: dto,
    });

    // Fire-and-forget: call PlugNotas in background
    this.submitToPlugNotas(job.id, config, dto).catch((err) =>
      console.error(
        `[NfseService] Background submit failed for job ${job.id}:`,
        err,
      ),
    );

    return { jobId: job.id, status: NfseStatus.PENDING };
  }

  /**
   * Returns the current status of an NFS-e job.
   */
  async getJobStatus(
    tenantId: string,
    jobId: string,
  ): Promise<NfseJobResponseDto> {
    const job = await this.jobRepo.findById(jobId);
    if (!job || job.tenantId !== tenantId) {
      throw new NotFoundError(`NFS-e job ${jobId} not found for tenant ${tenantId}`);
    }
    return this.toResponseDto(job);
  }

  /**
   * Handles an incoming PlugNotas webhook payload.
   * Updates the corresponding job status.
   */
  async handleWebhook(payload: PlugNotasWebhookPayload): Promise<void> {
    const job = await this.jobRepo.findByProtocolo(payload.protocolo);
    if (!job) {
      console.warn(
        `[NfseService] Webhook received for unknown protocolo: ${payload.protocolo}`,
      );
      return;
    }

    const patch = this.mapPlugNotasSituacaoToJobPatch(payload);
    await this.jobRepo.updateStatus(job.id, patch);
  }

  /**
   * Polling fallback: finds stale jobs and polls PlugNotas for their status.
   * Called by a scheduled job every minute.
   */
  async runPollingFallback(): Promise<void> {
    const olderThanMs =
      this.globalConfig.pollingFallbackMinutes * 60 * 1000;
    const staleJobs = await this.jobRepo.findStaleJobs(olderThanMs);

    if (staleJobs.length === 0) return;

    console.log(
      `[NfseService] Polling fallback: ${staleJobs.length} stale job(s)`,
    );

    await Promise.allSettled(
      staleJobs.map((job) => this.pollJobStatus(job)),
    );
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private async submitToPlugNotas(
    jobId: string,
    config: TenantNfseConfig,
    dto: EmitNfseDto,
  ): Promise<void> {
    const payload = this.buildPlugNotasPayload(config, dto);

    let response: PlugNotasEmitResponse;
    try {
      response = await this.http.emit(config.plugnotasApiKey, payload);
    } catch (err) {
      await this.jobRepo.updateStatus(jobId, {
        status: NfseStatus.ERROR,
        error: `PlugNotas emit error: ${String(err)}`,
      });
      return;
    }

    await this.jobRepo.updateStatus(jobId, {
      status: NfseStatus.PROCESSING,
      plugnotasProtocolo: response.protocolo,
    });
  }

  private async pollJobStatus(job: NfseJob): Promise<void> {
    if (!job.plugnotasProtocolo) return;

    const config = await this.configRepo.findByTenantId(job.tenantId);
    if (!config) return;

    let statusResponse: PlugNotasStatusResponse;
    try {
      statusResponse = await this.http.getStatus(
        config.plugnotasApiKey,
        job.plugnotasProtocolo,
      );
    } catch (err) {
      console.error(
        `[NfseService] Poll failed for job ${job.id} (protocolo ${job.plugnotasProtocolo}):`,
        err,
      );
      return;
    }

    const patch = this.mapPlugNotasSituacaoToJobPatch(statusResponse);
    await this.jobRepo.updateStatus(job.id, patch);
  }

  private buildPlugNotasPayload(
    config: TenantNfseConfig,
    dto: EmitNfseDto,
  ): PlugNotasNfsePayload {
    return {
      competencia: dto.dataCompetencia,
      prestador: {
        cpfCnpj: config.cnpj,
        inscricaoMunicipal: config.inscricaoMunicipal,
        nomeFantasia: config.nomeFantasia,
      },
      tomador: {
        cpfCnpj: dto.tomador.cpfCnpj,
        razaoSocial: dto.tomador.razaoSocial,
        email: dto.tomador.email,
        telefone: dto.tomador.telefone,
        endereco: dto.tomador.endereco,
      },
      servico: {
        aliquota: dto.servico.aliquota,
        discriminacao: dto.servico.discriminacao,
        iss: {
          retido: dto.servico.issRetido ?? false,
        },
        valor: {
          servico: dto.servico.valorServico,
          baseCalculo: dto.servico.baseCalculo,
          iss: dto.servico.valorIss,
        },
        codigo: {
          tributacaoMunicipio: dto.servico.codigoTributacaoMunicipio,
        },
        municipio: dto.servico.municipioPrestacao ?? config.municipioCodigoIbge,
      },
      rps: {
        numero: dto.numeroRps,
        serie: dto.serieRps ?? config.serieRpsPadrao,
        tipo: config.tipoRpsPadrao,
        dataEmissao: new Date().toISOString().split('T')[0],
      },
      config: dto.enviarEmail !== undefined
        ? { email: { enviar: dto.enviarEmail } }
        : undefined,
    };
  }

  private mapPlugNotasSituacaoToJobPatch(
    data: Pick<
      PlugNotasStatusResponse | PlugNotasWebhookPayload,
      'situacao' | 'nfse' | 'mensagens'
    >,
  ): Partial<
    Pick<NfseJob, 'status' | 'nfseNumero' | 'xmlUrl' | 'pdfUrl' | 'error'>
  > {
    const situacao = (data.situacao ?? '').toLowerCase();

    if (situacao.includes('autorizado') || situacao.includes('autorizada')) {
      return {
        status: NfseStatus.AUTHORIZED,
        nfseNumero: data.nfse?.numero ?? null,
        xmlUrl: data.nfse?.xml ?? null,
        pdfUrl: data.nfse?.pdf ?? null,
      };
    }

    if (situacao.includes('cancelado') || situacao.includes('cancelada')) {
      return { status: NfseStatus.CANCELLED };
    }

    if (situacao.includes('erro') || situacao.includes('rejeitado')) {
      const errorMsgs = (data.mensagens ?? [])
        .map((m) => `[${m.codigo}] ${m.descricao}`)
        .join('; ');
      return {
        status: NfseStatus.ERROR,
        error: errorMsgs || `PlugNotas error: situacao=${data.situacao}`,
      };
    }

    // Still processing
    return { status: NfseStatus.PROCESSING };
  }

  private async requireTenantConfig(
    tenantId: string,
  ): Promise<TenantNfseConfig> {
    const config = await this.configRepo.findByTenantId(tenantId);
    if (!config) {
      throw new ConfigNotFoundError(
        `NFS-e config not found for tenant ${tenantId}`,
      );
    }
    return config;
  }

  private toResponseDto(job: NfseJob): NfseJobResponseDto {
    return {
      jobId: job.id,
      status: job.status,
      nfseNumero: job.nfseNumero ?? undefined,
      xmlUrl: job.xmlUrl ?? undefined,
      pdfUrl: job.pdfUrl ?? undefined,
      error: job.error ?? undefined,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };
  }
}

// ---------------------------------------------------------------------------
// Domain errors
// ---------------------------------------------------------------------------

export class NotFoundError extends Error {
  readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConfigNotFoundError extends Error {
  readonly statusCode = 422;
  constructor(message: string) {
    super(message);
    this.name = 'ConfigNotFoundError';
  }
}
