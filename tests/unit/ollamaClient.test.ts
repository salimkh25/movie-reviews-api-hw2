import { createServer, type RequestListener, type Server } from 'http';
import type { AddressInfo } from 'net';
import { OllamaClient } from '../../src/llm/OllamaClient';

const SCHEMA = { type: 'object' };
const MESSAGES = [
  { role: 'system' as const, content: 'Be brief.' },
  { role: 'user' as const, content: 'Hi' },
];
const ANSWER = {
  message: { role: 'assistant', content: '{"ok":true}' },
  done_reason: 'stop',
  prompt_eval_count: 12,
  eval_count: 5,
};

let server: Server | undefined;

/** A local HTTP server standing in for Ollama, so the real request and response handling is exercised. */
async function fakeOllama(handler: RequestListener, timeoutMs = 2000): Promise<OllamaClient> {
  server = createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return new OllamaClient({ baseUrl: `http://127.0.0.1:${port}`, model: 'test-model', timeoutMs });
}

const reply =
  (status: number, body: unknown): RequestListener =>
  (_req, res) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe('OllamaClient', () => {
  it('asks for a deterministic, schema-constrained answer with an explicit context size', async () => {
    let seen: any;
    const client = await fakeOllama((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        seen = { method: req.method, url: req.url, body: JSON.parse(raw) };
        res.end(JSON.stringify(ANSWER));
      });
    });
    await client.chat(MESSAGES, SCHEMA);
    expect(seen).toEqual({
      method: 'POST',
      url: '/api/chat',
      body: {
        model: 'test-model',
        messages: MESSAGES,
        format: SCHEMA,
        stream: false,
        think: false,
        keep_alive: '10m',
        options: { temperature: 0, seed: 42, num_ctx: 8192, num_predict: 1024 },
      },
    });
  });

  it.each(['/ollama', '/ollama/'])('keeps the path of a server that runs under %s', async (path) => {
    let url: string | undefined;
    await fakeOllama((req, res) => {
      url = req.url;
      res.end(JSON.stringify(ANSWER));
    });
    const { port } = server!.address() as AddressInfo;
    const client = new OllamaClient({ baseUrl: `http://127.0.0.1:${port}${path}`, model: 'm', timeoutMs: 2000 });
    await client.chat(MESSAGES, SCHEMA);
    expect(url).toBe('/ollama/api/chat');
  });

  it('returns the content and the token counts', async () => {
    const client = await fakeOllama(reply(200, ANSWER));
    expect(await client.chat(MESSAGES, SCHEMA)).toEqual({
      content: '{"ok":true}',
      promptTokens: 12,
      outputTokens: 5,
    });
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'model "test-model" not found'],
    [429, 'too many requests'],
    [500, 'out of memory'],
  ])('reports HTTP %i as UNAVAILABLE, with the reason Ollama gave', async (status, error) => {
    const client = await fakeOllama(reply(status, { error }));
    await expect(client.chat(MESSAGES, SCHEMA)).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: expect.stringContaining(error),
    });
  });

  it.each([400, 413, 422])('reports HTTP %i as REJECTED, because the same request would fail again', async (status) => {
    const client = await fakeOllama(reply(status, { error: 'invalid format' }));
    await expect(client.chat(MESSAGES, SCHEMA)).rejects.toMatchObject({
      code: 'REJECTED',
      message: expect.stringContaining('invalid format'),
    });
  });

  it('reports a server that is not running as UNAVAILABLE', async () => {
    const client = await fakeOllama(reply(200, ANSWER));
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
    await expect(client.chat(MESSAGES, SCHEMA)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('gives up after the timeout', async () => {
    const client = await fakeOllama(() => undefined, 50);
    await expect(client.chat(MESSAGES, SCHEMA)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it.each([
    ['an answer cut off by the token limit', { ...ANSWER, done_reason: 'length' }],
    ['a reply without a message', { done_reason: 'stop' }],
  ])('rejects %s as INVALID_RESPONSE', async (_name, body) => {
    const client = await fakeOllama(reply(200, body));
    await expect(client.chat(MESSAGES, SCHEMA)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('rejects a reply that is not JSON as INVALID_RESPONSE', async () => {
    const client = await fakeOllama((_req, res) => res.end('<html>'));
    await expect(client.chat(MESSAGES, SCHEMA)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});
