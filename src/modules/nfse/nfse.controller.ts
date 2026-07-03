import { Request, Response, NextFunction, Router } from 'express';
import { NfseService, NotFoundError, ConfigNotFoundError } from './nfse.service';
import { EmitNfseDto } from './nfse.dto';

/**
 * NfseController
 *
 * Mounts two route groups:
 *   POST   /v1/tenants/:tenantId/nfse/emit
 *   GET    /v1/tenants/:tenantId/nfse/:jobId
 *
 * Wired via createNfseRouter(service).
 */
export class NfseController {
  constructor(private readonly service: NfseService) {}

  /**
   * POST /v1/tenants/:tenantId/nfse/emit
   * Body: EmitNfseDto
   * Response 202: { jobId, status: "pending" }
   */
  async emit(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { tenantId } = req.params;
      const dto = req.body as EmitNfseDto;

      // Basic validation
      const validationError = validateEmitDto(dto);
      if (validationError) {
        res.status(400).json({ error: validationError });
        return;
      }

      const result = await this.service.emit(tenantId, dto);
      res.status(202).json(result);
    } catch (err) {
      if (err instanceof ConfigNotFoundError) {
        res.status(422).json({ error: err.message });
        return;
      }
      next(err);
    }
  }

  /**
   * GET /v1/tenants/:tenantId/nfse/:jobId
   * Response 200: NfseJobResponseDto
   */
  async getStatus(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { tenantId, jobId } = req.params;
      const result = await this.service.getJobStatus(tenantId, jobId);
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  }
}

/**
 * Factory function that creates an Express Router with the NFS-e routes.
 * Mount this at the app level:
 *   app.use('/v1', createNfseRouter(service));
 */
export function createNfseRouter(service: NfseService): Router {
  const controller = new NfseController(service);
  const router = Router();

  router.post(
    '/tenants/:tenantId/nfse/emit',
    (req, res, next) => controller.emit(req, res, next),
  );

  router.get(
    '/tenants/:tenantId/nfse/:jobId',
    (req, res, next) => controller.getStatus(req, res, next),
  );

  return router;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function validateEmitDto(dto: EmitNfseDto): string | null {
  if (!dto.numeroRps || typeof dto.numeroRps !== 'number') {
    return 'numeroRps is required and must be a number';
  }
  if (!dto.dataCompetencia || !/^\d{4}-\d{2}-\d{2}$/.test(dto.dataCompetencia)) {
    return 'dataCompetencia is required in YYYY-MM-DD format';
  }
  if (!dto.servico) return 'servico is required';
  if (!dto.servico.codigoTributacaoMunicipio) {
    return 'servico.codigoTributacaoMunicipio is required';
  }
  if (!dto.servico.discriminacao) return 'servico.discriminacao is required';
  if (typeof dto.servico.aliquota !== 'number') {
    return 'servico.aliquota is required and must be a number';
  }
  if (typeof dto.servico.valorServico !== 'number' || dto.servico.valorServico <= 0) {
    return 'servico.valorServico must be a positive number';
  }
  if (!dto.tomador) return 'tomador is required';
  if (!dto.tomador.cpfCnpj) return 'tomador.cpfCnpj is required';
  if (!dto.tomador.razaoSocial) return 'tomador.razaoSocial is required';
  return null;
}
