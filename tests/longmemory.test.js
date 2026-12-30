import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, postJson } from '../helpers/server.js';

const hasLongMemory = await import('longmemory').then(() => true, () => false);

describe('LongMemory provider is opt-in', () => {
  it('leaves the memory routes disabled by default', async () => {
    const srv = await startServer({ env: { LONG_MEMORY_ENABLED: '' } });
    try {
      const res = await postJson(srv.baseUrl, '/api/memory/ingest', { text: 'I prefer TypeScript' });
      expect(res.status).toBe(404);
    } finally {
      await srv.kill();
    }
  });
});

describe.skipIf(!hasLongMemory)('LongMemory provider', () => {
  let srv;

  beforeAll(async () => {
    srv = await startServer({ env: { LONG_MEMORY_ENABLED: '1', LONG_MEMORY_USER_ID: 'alice' } });
  });

  afterAll(async () => {
    if (srv) await srv.kill();
  });

  it('ingests and recalls a memory through the adapter', async () => {
    const text = 'I prefer TypeScript';
    const ingestRes = await postJson(srv.baseUrl, '/api/memory/ingest', { user_id: 'alice', text });
    expect(ingestRes.status).toBe(200);
    const ingest = await ingestRes.json();
    expect(ingest.status).toBe('ok');
    expect(ingest.result.node.content.raw).toBe(text);

    const recallRes = await postJson(srv.baseUrl, '/api/memory/recall', { text: 'What language?', mode: 'strict' });
    expect(recallRes.status).toBe(200);
    const recall = await recallRes.json();
    expect(recall.status).toBe('ok');
    expect(recall.result.items.map(item => item.node.content.raw)).toContain(text);
    expect(recall.result.context.text).toContain(text);
  });

  it('rejects an empty text payload', async () => {
    const res = await postJson(srv.baseUrl, '/api/memory/recall', { text: '   ' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ status: 'error', message: 'Missing text' });
  });
});
