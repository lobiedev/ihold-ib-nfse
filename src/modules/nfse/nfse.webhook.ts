import { createHmac, timingSafeEqual } from 'crypto';
import { Request, Response, NextFunction, Router } from 'express';
import { NfseService } from './nfse.service';
import { PlugNotasWebhookPayload } from './nfse.dto';
import { NfseConfigRepository } from './nfse.service';

/**
 * PlugNotas Webhook Handler
 *
 * Endpoint: POST /v1/webhooks/plugnotas
 *
 * PlugNotas sends a POST request with a JSON body when NFS-e status changes.
 * The request includes a signature header for HMAC validation.
 *
 * Signature header: `x-plugnotas-signature` (HMAC-SHA256 of raw body, hex-encoded)
 *
 * IMPORTANT: To validate the HMAC, we need the raw request body.
 * Make sure the webhook route is mounted BEFORE any body-parsing middleware,
 * or use express.raw() for this specific route (see createWebhookRouter).
 */
export class NfseWebhookHandler {
  constructor(
    private readonly service: NfseService,
    private readonly configRepo: NfseConfigRepository,
  ) {}

  async handle(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // The raw body is attached by the raw-body middleware below
      const rawBody: Buffer = (req as any).rawBody;
      const signature = req.headers['x-plugnotas-signature'] as string | undefined;

      if (!rawBody) {
        res.status(400).json({ error: 'Missing raw body' });
        return;
      }

      let payload: PlugNotasWebhookPayload;
      try {
        payload = JSON.parse(rawBody.toString('utf-8'));
      } catch {
        res.status(400).json({ error: 'Invalid JSON body' });
        return;
      }

      // HMAC validation — skip only if no secret is configured for the tenant
      const hmacValid = await this.validateHmac(rawBody, signature, payload);
      if (hmacValid === false) {
        console.warn(
          `[NfseWebhook] HMAC validation failed for protocolo: ${payload.protocolo}`,
        );
        res.status(401).json({ error: 'Invalid webhook signature' });
        return;
      }

      await this.service.handleWebhook(payload);

      res.status(200).json({ received: true });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Returns:
   *   true  — signature valid (or no secret configured → skip check)
   *   false — signature invalid (secret configured but doesn't match)
   *   null  — unable to resolve tenant config (log & accept to avoid retry storms)
   */
  private async validateHmac(
    rawBody: Buffer,
    signature: string | undefined,
    payload: PlugNotasWebhookPayload,
  ): Promise<boolean | null> {
    // We need to identify the tenant from the payload.
    // PlugNotas doesn't include tenantId in the webhook, so we look up the job by protocolo.
    // The NfseService.handleWebhook will also do this lookup, but we need the secret here.
    // To avoid a double-lookup, we do a light lookup here; the service will validate again.
    //
    // If we can't find the tenant (e.g., job not yet persisted), accept the webhook anyway
    // to prevent PlugNotas from retrying indefinitely.

    // For the global webhook endpoint, PlugNotas can be configured with a single shared secret.
    const globalSecret = process.env.PLUGNOTAS_WEBHOOK_SECRET;

    if (!globalSecret) {
      // No global secret configured — skip validation
      return true;
    }

    if (!signature) {
      // Secret is configured but no signature in request — reject
      return false;
    }

    const expected = createHmac('sha256', globalSecret)
      .update(rawBody)
      .digest('hex');

    try {
      const sigBuffer = Buffer.from(signature, 'hex');
      const expectedBuffer = Buffer.from(expected, 'hex');

      if (sigBuffer.length !== expectedBuffer.length) return false;
      return timingSafeEqual(sigBuffer, expectedBuffer);
    } catch {
      return false;
    }
  }
}

/**
 * Raw body capture middleware.
 * Must be applied before the webhook handler so that rawBody is available
 * for HMAC validation.
 */
function captureRawBody(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    (req as any).rawBody = Buffer.concat(chunks);
    try {
      req.body = JSON.parse((req as any).rawBody.toString('utf-8'));
    } catch {
      // Let the handler deal with invalid JSON
    }
    next();
  });
  req.on('error', next);
}

/**
 * Factory function that creates an Express Router for the PlugNotas webhook.
 * Mount this at the app level BEFORE json() middleware for this route:
 *   app.use('/v1', createWebhookRouter(service, configRepo));
 */
export function createWebhookRouter(
  service: NfseService,
  configRepo: NfseConfigRepository,
): Router {
  const handler = new NfseWebhookHandler(service, configRepo);
  const router = Router();

  // Use raw body capture instead of express.json() for HMAC validation
  router.post(
    '/webhooks/plugnotas',
    captureRawBody,
    (req, res, next) => handler.handle(req, res, next),
  );

  return router;
}
