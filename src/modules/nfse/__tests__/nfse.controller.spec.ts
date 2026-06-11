import { Request, Response } from 'express';
import { NfseController } from '../nfse.controller';
import { NfseService } from '../nfse.service';
import { NfseStatus } from '../nfse.dto';
import { ConfigNotFoundError, NotFoundError } from '../nfse.service';

// ---------------------------------------------------------------------------
// Minimal req/res mocks
// ---------------------------------------------------------------------------

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    params: {},
    body: {},
    ...overrides,
  } as unknown as Request;
}

function makeRes(): { res: Response; json: jest.Mock; status: jest.Mock } {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const res = { status, json } as unknown as Response;
  // Make res.status(x).json(y) work
  (res as any).status = (code: number) => {
    status(code);
    return { json };
  };
  return { res, json, status };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('NfseController', () => {
  describe('emit()', () => {
    it('returns 202 with jobId on valid request', async () => {
      const serviceMock = {
        emit: jest.fn().mockResolvedValue({ jobId: 'job-1', status: NfseStatus.PENDING }),
      } as unknown as NfseService;

      const controller = new NfseController(serviceMock);
      const { res, json, status } = makeRes();

      const req = makeReq({
        params: { tenantId: 'tenant-acme' } as any,
        body: {
          numeroRps: 1,
          dataCompetencia: '2026-06-11',
          servico: {
            codigoTributacaoMunicipio: '14.01',
            discriminacao: 'Dev',
            aliquota: 2,
            valorServico: 500,
          },
          tomador: { cpfCnpj: '12345678000195', razaoSocial: 'Cliente' },
        },
      });

      await controller.emit(req, res, jest.fn());

      expect(status).toHaveBeenCalledWith(202);
      expect(json).toHaveBeenCalledWith({ jobId: 'job-1', status: NfseStatus.PENDING });
    });

    it('returns 400 when dto is invalid', async () => {
      const serviceMock = { emit: jest.fn() } as unknown as NfseService;
      const controller = new NfseController(serviceMock);
      const { res, json, status } = makeRes();

      const req = makeReq({
        params: { tenantId: 'tenant-acme' } as any,
        body: { /* missing required fields */ },
      });

      await controller.emit(req, res, jest.fn());

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
      expect(serviceMock.emit).not.toHaveBeenCalled();
    });

    it('returns 422 when tenant config not found', async () => {
      const serviceMock = {
        emit: jest.fn().mockRejectedValue(new ConfigNotFoundError('no config')),
      } as unknown as NfseService;

      const controller = new NfseController(serviceMock);
      const { res, json, status } = makeRes();

      const req = makeReq({
        params: { tenantId: 'unknown' } as any,
        body: {
          numeroRps: 1,
          dataCompetencia: '2026-06-11',
          servico: {
            codigoTributacaoMunicipio: '14.01',
            discriminacao: 'Dev',
            aliquota: 2,
            valorServico: 500,
          },
          tomador: { cpfCnpj: '12345678000195', razaoSocial: 'C' },
        },
      });

      await controller.emit(req, res, jest.fn());

      expect(status).toHaveBeenCalledWith(422);
    });
  });

  describe('getStatus()', () => {
    it('returns 200 with job status', async () => {
      const job = {
        jobId: 'job-1',
        status: NfseStatus.AUTHORIZED,
        nfseNumero: '5001',
        createdAt: '2026-06-11T10:00:00Z',
        updatedAt: '2026-06-11T10:05:00Z',
      };
      const serviceMock = {
        getJobStatus: jest.fn().mockResolvedValue(job),
      } as unknown as NfseService;

      const controller = new NfseController(serviceMock);
      const { res, json, status } = makeRes();

      const req = makeReq({
        params: { tenantId: 'tenant-acme', jobId: 'job-1' } as any,
      });

      await controller.getStatus(req, res, jest.fn());

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(job);
    });

    it('returns 404 for unknown job', async () => {
      const serviceMock = {
        getJobStatus: jest.fn().mockRejectedValue(new NotFoundError('not found')),
      } as unknown as NfseService;

      const controller = new NfseController(serviceMock);
      const { res, json, status } = makeRes();

      const req = makeReq({
        params: { tenantId: 'tenant-acme', jobId: 'nonexistent' } as any,
      });

      await controller.getStatus(req, res, jest.fn());

      expect(status).toHaveBeenCalledWith(404);
    });
  });
});
