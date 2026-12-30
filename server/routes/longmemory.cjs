/**
 * Optional LongMemory memory provider.
 *
 * This route module is disabled by default. Opt in with
 * LONG_MEMORY_ENABLED=1 and install the official npm package.
 *
 * Runtime:
 *   - Node.js 20 or newer (longmemory@2.1.6 declares engines.node >=20)
 *   - npm install longmemory@2.1.6
 *     (also declared as an optionalDependency, so a normal npm install
 *     picks it up unless optional dependencies are disabled)
 *
 * Environment:
 *   LONG_MEMORY_ENABLED=1                         enable these routes
 *   LONG_MEMORY_STORE=sqlite                      optional persistent store
 *   LONG_MEMORY_DB_PATH=./longmemory.db           persistent database path
 *   LONG_MEMORY_TENANT_ID=acme                    optional tenant id
 *   LONG_MEMORY_USER_ID=alice                     default user id
 *
 * API:
 *   POST /api/memory/ingest  { text, user_id? }
 *   POST /api/memory/recall  { text, mode? }      mode defaults to "strict"
 *
 * The SDK is loaded lazily so the default LobsterBoard path never imports it.
 */

const { sendJson, sendError } = require('../response.cjs');

const MAX_BODY_BYTES = 1024 * 1024;

let memoryPromise = null;

function isEnabled() {
  const value = String(process.env.LONG_MEMORY_ENABLED || '').toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

function memoryOptions() {
  const options = {};
  const store = process.env.LONG_MEMORY_STORE;
  const dbPath = process.env.LONG_MEMORY_DB_PATH;
  const tenantId = process.env.LONG_MEMORY_TENANT_ID;
  const userId = process.env.LONG_MEMORY_USER_ID;
  if (store) options.store = store;
  if (dbPath) options.db_path = dbPath;
  if (tenantId) options.tenant_id = tenantId;
  if (userId) options.user_id = userId;
  return options;
}

async function getMemory() {
  if (!memoryPromise) {
    memoryPromise = (async () => {
      const major = Number(process.versions.node.split('.')[0]);
      if (major < 20) {
        throw new Error(`LongMemory requires Node.js 20 or newer (current ${process.version})`);
      }

      let createMemory;
      try {
        ({ createMemory } = await import('longmemory'));
      } catch (e) {
        if (e && (e.code === 'ERR_MODULE_NOT_FOUND' || /Cannot find package 'longmemory'/.test(e.message || ''))) {
          throw new Error('LongMemory is not installed. Requires Node.js 20+; run `npm install longmemory@2.1.6`.');
        }
        throw e;
      }

      const options = memoryOptions();
      return Object.keys(options).length ? createMemory(options) : createMemory();
    })();
    memoryPromise.catch(() => { memoryPromise = null; });
  }
  return memoryPromise;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let overflow = false;
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > MAX_BODY_BYTES) {
        overflow = true;
        req.destroy();
      }
    });
    req.on('end', () => {
      if (overflow) {
        const err = new Error('Request body too large');
        err.statusCode = 413;
        reject(err);
        return;
      }
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (_) {
        const err = new Error('Invalid JSON');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function textFrom(body) {
  return typeof body.text === 'string' ? body.text.trim() : '';
}

async function ingest(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    sendError(res, e.message, e.statusCode || 400);
    return;
  }

  const text = textFrom(body);
  if (!text) {
    sendError(res, 'Missing text', 400);
    return;
  }

  const userId = (typeof body.user_id === 'string' && body.user_id.trim())
    || process.env.LONG_MEMORY_USER_ID
    || 'default';

  try {
    const memory = await getMemory();
    const result = await memory.ingest({ user_id: userId, text });
    sendJson(res, 200, { status: 'ok', result });
  } catch (e) {
    sendError(res, e.message);
  }
}

async function recall(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    sendError(res, e.message, e.statusCode || 400);
    return;
  }

  const text = textFrom(body);
  if (!text) {
    sendError(res, 'Missing text', 400);
    return;
  }

  const mode = (typeof body.mode === 'string' && body.mode.trim()) || 'strict';

  try {
    const memory = await getMemory();
    const result = await memory.recall({ text, mode });
    sendJson(res, 200, { status: 'ok', result });
  } catch (e) {
    sendError(res, e.message);
  }
}

async function handle(req, res, pathname) {
  if (!isEnabled()) return false;

  if (pathname === '/api/memory/ingest') {
    if (req.method !== 'POST') {
      sendError(res, 'Method not allowed', 405);
      return true;
    }
    await ingest(req, res);
    return true;
  }

  if (pathname === '/api/memory/recall') {
    if (req.method !== 'POST') {
      sendError(res, 'Method not allowed', 405);
      return true;
    }
    await recall(req, res);
    return true;
  }

  return false;
}

module.exports = function () {
  return { handle };
};
