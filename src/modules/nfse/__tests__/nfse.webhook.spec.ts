import { EventEmitter } from 'events';
import { Request, Response } from 'express';
import { NfseWebhookHandler, createWebhookRouter } from '../nfse.webhook';
import { NfseService } from '../nfse.service';
import { NfseConfigRepository } from '../nfse.service';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function makeConfigRepo(): NfseConfigRepository {
  return { findByTenantId: jest.fn().mockResolvedValue(null) };
}

function makeServiceMock(): NfseService {
  return { handleWebhook: jest.fn().mockResolvedValue(undefined) } as unknown as NfseService;
}

function makeReqWithBody(
  body: object,
  headers: Record<string, string> = {},
): Request {
  const rawBody = Buffer.from(JSON.stringify(body));
  const req = {
    headers: { 'content-type': 'application/json', ...headers },
    body,
    params: {},
  } as unknown as Request;
  (req as any).rawBody = rawBody;
  return req;
}

function makeRes(): { res: Response; json: jest.Mock; statusCode: number } {
  const json = jest.fn();
  let statusCode = 200;
  const status = (code: number) => {
    statusCode = code;
    return { json };
  };
  const res = { status } as unknown as Response;
  return { res, json, get statusCode() { return statusCode; } };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('NfseWebhookHandler', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...OLD_ENV };
    delete process.env.PLUGNOTAS_WEBHOOK_SECRET;
  });

  afterEach(() => {
    process.env = OLD_ENV;
  });

  it('returns 400 when rawBody is missing', async () => {
    const handler = new NfseWebhookHandler(makeServiceMock(), makeConfigRepo());
    const { res, json } = makeRes();
    const req = { headers: {}, body: {}, params: {} } as unknown as Request;
    // No rawBody

    await handler.handle(req, res, jest.fn());

    // The handler calls res.status(400)
    expect(json).toHaveBeenCalledWith({ error: 'Missing raw body' });
  });

  it('accepts webhook without HMAC when no secret configured', async () => {
    const service = makeServiceMock();
    const handler = new NfseWebhookHandler(service, makeConfigRepo());

    const payload = {
      protocolo: 'proto-abc',
      situacao: 'Autorizado',
      timestamp: '2026-06-11T10:00:00Z',
    };
    const req = makeReqWithBody(payload);
    const { res, json } = makeRes();

    await handler.handle(req, res, jest.fn());

    expect(service.handleWebhook).toHaveBeenCalledWith(payload);
    expect(json).toHaveBeenCalledWith({ received: true });
  });

  it('returns 401 when HMAC secret is set but no signature provided', async () => {
    process.env.PLUGNOTAS_WEBHOOK_SECRET = 'my-secret';

    const handler = new NfseWebhookHandler(makeServiceMock(), makeConfigRepo());
    const payload = { protocolo: 'proto-abc', situacao: 'Autorizado', timestamp: '' };
    const req = makeReqWithBody(payload); // no x-plugnotas-signature header
    const { res, json } = makeRes();

    await handler.handle(req, res, jest.fn());

    expect(json).toHaveBeenCalledWith({ error: 'Invalid webhook signature' });
  });

  it('accepts webhook with valid HMAC signature', async () => {
    const { createHmac } = require('crypto');
    const secret = 'my-secret';
    process.env.PLUGNOTAS_WEBHOOK_SECRET = secret;

    const payload = { protocolo: 'proto-abc', situacao: 'Autorizado', timestamp: '2026-06-11T10:00:00Z' };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const sig = createHmac('sha256', secret).update(rawBody).digest('hex');

    const service = makeServiceMock();
    const handler = new NfseWebhookHandler(service, makeConfigRepo());
    const req = makeReqWithBody(payload, { 'x-plugnotas-signature': sig });
    (req as any).rawBody = rawBody;
    const { res, json } = makeRes();

    await handler.handle(req, res, jest.fn());

    expect(service.handleWebhook).toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith({ received: true });
  });

  it('returns 401 with invalid HMAC signature', async () => {
    process.env.PLUGNOTAS_WEBHOOK_SECRET = 'my-secret';

    const payload = { protocolo: 'proto-abc', situacao: 'Autorizado', timestamp: '' };
    const handler = new NfseWebhookHandler(makeServiceMock(), makeConfigRepo());
    const req = makeReqWithBody(payload, { 'x-plugnotas-signature': 'deadbeef' });
    const { res, json } = makeRes();

    await handler.handle(req, res, jest.fn());

    expect(json).toHaveBeenCalledWith({ error: 'Invalid webhook signature' });
  });

  it('returns 400 on invalid JSON body', async () => {
    const handler = new NfseWebhookHandler(makeServiceMock(), makeConfigRepo());
    const req = { headers: {}, body: {}, params: {} } as unknown as Request;
    (req as any).rawBody = Buffer.from('not-valid-json');
    const { res, json } = makeRes();

    await handler.handle(req, res, jest.fn());

    expect(json).toHaveBeenCalledWith({ error: 'Invalid JSON body' });
  });

  it('calls next() for unexpected errors during webhook handling', async () => {
    const boom = new Error('Service crashed');
    const service = { handleWebhook: jest.fn().mockRejectedValue(boom) } as unknown as NfseService;
    const handler = new NfseWebhookHandler(service, makeConfigRepo());

    const payload = { protocolo: 'proto-xyz', situacao: 'Autorizado', timestamp: '' };
    const req = makeReqWithBody(payload);
    const { res } = makeRes();
    const next = jest.fn();

    await handler.handle(req, res, next);

    expect(next).toHaveBeenCalledWith(boom);
  });
});

describe('createWebhookRouter()', () => {
  it('returns an Express Router with POST /webhooks/plugnotas route', () => {
    const serviceMock = { handleWebhook: jest.fn() } as unknown as NfseService;
    const configRepo = { findByTenantId: jest.fn() } as unknown as NfseConfigRepository;

    const router = createWebhookRouter(serviceMock, configRepo);

    expect(typeof router).toBe('function');
    const layers: Array<{ route?: { path: string; methods: Record<string, boolean> } }> =
      (router as any).stack ?? [];
    const routes = layers.flatMap((l) =>
      l.route ? [{ path: l.route.path, methods: Object.keys(l.route.methods) }] : [],
    );
    expect(routes.some((r) => r.path === '/webhooks/plugnotas' && r.methods.includes('post'))).toBe(true);
  });

  it('captureRawBody middleware assembles rawBody from stream chunks', (done) => {
    // Access captureRawBody indirectly by simulating a stream-based request
    // through the router's internal middleware
    const serviceMock = { handleWebhook: jest.fn().mockResolvedValue(undefined) } as unknown as NfseService;
    const configRepo = { findByTenantId: jest.fn() } as unknown as NfseConfigRepository;
    const router = createWebhookRouter(serviceMock, configRepo);

    const payload = { protocolo: 'p1', situacao: 'Autorizado', timestamp: '2026-06-11T00:00:00Z' };
    const bodyStr = JSON.stringify(payload);

    // Build a fake streaming request
    const emitter = new EventEmitter() as any;
    emitter.headers = { 'content-type': 'application/json' };
    emitter.body = {};
    emitter.params = {};
    emitter.url = '/webhooks/plugnotas';
    emitter.method = 'POST';
    emitter.path = '/webhooks/plugnotas';

    const json = jest.fn();
    let statusCode = 200;
    const res = {
      status(code: number) { statusCode = code; return { json }; },
      json,
    } as unknown as Response;

    // Run the route's first layer (captureRawBody) manually
    const stack: Array<{ handle: Function }> = (router as any).stack;
    // The stack contains one route which has two handlers: [captureRawBody, handle]
    const routeHandlers: Array<Function> = (stack[0] as any).route?.stack?.map((l: any) => l.handle) ?? [];
    const captureRawBodyFn = routeHandlers[0];

    if (!captureRawBodyFn) {
      done(new Error('captureRawBody not found in route stack'));
      return;
    }

    captureRawBodyFn(emitter, res, () => {
      expect((emitter as any).rawBody).toBeInstanceOf(Buffer);
      expect((emitter as any).rawBody.toString('utf-8')).toBe(bodyStr);
      expect(emitter.body).toEqual(payload);
      done();
    });

    // Emit stream events
    emitter.emit('data', Buffer.from(bodyStr));
    emitter.emit('end');
  });
});
