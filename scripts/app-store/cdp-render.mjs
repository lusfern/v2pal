import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CHROME = process.env.CHROME_PATH || DEFAULT_CHROME;

/**
 * Launch a single headless Chrome instance communicating over CDP pipes (fd 3/4),
 * so multiple high-res PNGs render in seconds with exact pixel dimensions and no alpha channel.
 */
export async function withCDP(fn) {
  if (!fs.existsSync(CHROME)) {
    throw new Error(
      `Chrome executable not found at "${CHROME}". Set CHROME_PATH=/path/to/chrome to override.`
    );
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v2pal-appstore-'));
  const userDataDir = path.join(tmpRoot, 'profile');
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--remote-debugging-pipe',
      `--user-data-dir=${userDataDir}`,
      '--hide-scrollbars',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }
  );

  const cdpIn = proc.stdio[3];
  const cdpOut = proc.stdio[4];

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  let buf = Buffer.alloc(0);

  cdpOut.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    let idx;
    while ((idx = buf.indexOf(0)) !== -1) {
      const slice = buf.subarray(0, idx).toString('utf8');
      buf = buf.subarray(idx + 1);
      if (!slice) continue;
      const msg = JSON.parse(slice);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        const key = msg.sessionId ? `${msg.sessionId}:${msg.method}` : msg.method;
        const set = listeners.get(key);
        if (set) for (const cb of set) cb(msg.params);
      }
    }
  });

  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      cdpIn.write(JSON.stringify(payload) + '\0');
    });

  const onceEvent = (method, sessionId, timeoutMs = 20000) =>
    new Promise((resolve, reject) => {
      const key = sessionId ? `${sessionId}:${method}` : method;
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${key}`)), timeoutMs);
      const set = listeners.get(key) || new Set();
      const cb = (params) => {
        clearTimeout(timer);
        set.delete(cb);
        resolve(params);
      };
      set.add(cb);
      listeners.set(key, set);
    });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);

  async function renderHTML(html, cssW, cssH, dpr, outPath) {
    const htmlPath = path.join(tmpRoot, `frame_${nextId}.html`);
    fs.writeFileSync(htmlPath, html, 'utf8');
    await send(
      'Emulation.setDeviceMetricsOverride',
      {
        width: cssW,
        height: cssH,
        deviceScaleFactor: dpr,
        mobile: false,
      },
      sessionId
    );
    const loadP = onceEvent('Page.loadEventFired', sessionId);
    await send('Page.navigate', { url: `file://${htmlPath}` }, sessionId);
    await loadP;
    await send(
      'Runtime.evaluate',
      {
        expression:
          'Promise.all([document.fonts.ready, ...Array.from(document.images).map(i => i.decode().catch(() => {}))]).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))',
        awaitPromise: true,
      },
      sessionId
    );
    const { data } = await send(
      'Page.captureScreenshot',
      {
        format: 'png',
        clip: { x: 0, y: 0, width: cssW, height: cssH, scale: 1 },
        captureBeyondViewport: true,
      },
      sessionId
    );
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
  }

  try {
    await fn(renderHTML);
  } finally {
    try {
      await send('Browser.close');
    } catch {
      // ignore close race
    }
    proc.kill('SIGTERM');
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 1500);
      proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore temp cleanup race
    }
  }
}
