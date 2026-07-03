import https from 'https';
import http from 'http';
import { URL } from 'url';
import {
  PlugNotasEmitResponse,
  PlugNotasNfsePayload,
  PlugNotasStatusResponse,
} from './nfse.dto';
import { PlugNotasHttpAdapter } from './nfse.service';
import { getPlugNotasGlobalConfig } from './nfse.config';

/**
 * Production HTTP adapter for the PlugNotas REST API.
 * Uses Node's built-in http/https — no external dependencies required.
 */
export class PlugNotasHttpClient implements PlugNotasHttpAdapter {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor() {
    const config = getPlugNotasGlobalConfig();
    this.baseUrl = config.baseUrl;
    this.timeoutMs = config.timeoutMs;
  }

  async emit(
    apiKey: string,
    payload: PlugNotasNfsePayload,
  ): Promise<PlugNotasEmitResponse> {
    const body = JSON.stringify(payload);
    const response = await this.request('POST', '/nfse', apiKey, body);
    return response as PlugNotasEmitResponse;
  }

  async getStatus(
    apiKey: string,
    protocolo: string,
  ): Promise<PlugNotasStatusResponse> {
    const response = await this.request(
      'GET',
      `/nfse/${encodeURIComponent(protocolo)}`,
      apiKey,
    );
    return response as PlugNotasStatusResponse;
  }

  private request(
    method: string,
    path: string,
    apiKey: string,
    body?: string,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.baseUrl);
      const isHttps = url.protocol === 'https:';
      const lib = isHttps ? https : http;

      const options: https.RequestOptions = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method,
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
        },
        timeout: this.timeoutMs,
      };

      const req = lib.request(options, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf-8');
          try {
            const parsed = JSON.parse(raw);
            if (res.statusCode && res.statusCode >= 400) {
              reject(
                new PlugNotasApiError(
                  `PlugNotas API error ${res.statusCode}: ${raw}`,
                  res.statusCode,
                  parsed,
                ),
              );
            } else {
              resolve(parsed);
            }
          } catch {
            reject(new Error(`PlugNotas returned non-JSON: ${raw}`));
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`PlugNotas request timed out after ${this.timeoutMs}ms`));
      });

      req.on('error', reject);

      if (body) req.write(body);
      req.end();
    });
  }
}

export class PlugNotasApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly body: unknown,
  ) {
    super(message);
    this.name = 'PlugNotasApiError';
  }
}
