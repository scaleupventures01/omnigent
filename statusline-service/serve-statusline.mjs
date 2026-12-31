import { readFile, statfs } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { readLinuxDisk } from './linux-disk.mjs';

const HOST = '127.0.0.1';
const PORT = Number(process.env.OMNI_STATUSLINE_PORT ?? 6789);
const DATA_PATH = process.env.OMNI_STATUSLINE_DATA ?? path.join(homedir(), '.claude', 'statusline-data.json');
const DISK_PATH = process.env.OMNI_STATUSLINE_DISK_PATH ?? homedir();
// Saved once a minute by linux-record.sh.
const LINUX_RECORD = process.env.OMNI_STATUSLINE_LINUX_RECORD ?? path.join(homedir(), '.claude', 'statusline-linux.json');
const LINUX_MAX_AGE_MS = Number(process.env.OMNI_STATUSLINE_LINUX_MAX_AGE_MS) || 5 * 60_000;
const ALLOWED_ORIGINS = new Set([
  'http://localhost:6767',
  'http://127.0.0.1:6767',
  'http://localhost:6768',
  'http://127.0.0.1:6768',
]);

// Free space on this machine's internal disk, read on every request. A failed
// read is omitted, never reported as zero.
async function readDisk() {
  try {
    const { bavail, bsize } = await statfs(DISK_PATH);
    return { freeBytes: bavail * bsize };
  } catch (error) {
    console.error('Failed to read free disk space:', error);
    return undefined;
  }
}

function corsHeaders(request) {
  const origin = request.headers.origin;

  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return {};
  }

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

const server = createServer(async (request, response) => {
  const headers = corsHeaders(request);

  if (request.method === 'OPTIONS' && request.url === '/statusline') {
    response.writeHead(204, {
      ...headers,
      'Cache-Control': 'no-store',
    });
    response.end();
    return;
  }

  if (request.method !== 'GET' || request.url !== '/statusline') {
    response.writeHead(404, {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  try {
    const contents = await readFile(DATA_PATH, 'utf8');
    const data = JSON.parse(contents);
    data.disk = await readDisk();
    data.linux = await readLinuxDisk(LINUX_RECORD, { maxAgeMs: LINUX_MAX_AGE_MS });
    response.writeHead(200, {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(JSON.stringify(data));
  } catch (error) {
    console.error('Failed to serve statusline data:', error);
    response.writeHead(500, {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(JSON.stringify({ error: 'Unable to read statusline data' }));
  }
});

server.on('clientError', (error, socket) => {
  console.error('HTTP client error:', error);
  socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.on('error', (error) => {
  console.error('Statusline server error:', error);
});

server.listen(PORT, HOST);
