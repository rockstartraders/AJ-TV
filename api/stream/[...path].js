import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getStreamRelayResponse, corsHeaders } from '../_core.mjs';

export const maxDuration = 60;

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { ...corsHeaders(), 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const host = req.headers.host || 'localhost';
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const fullUrl = new URL(req.url || '/', `${proto}://${host}`);
  // Strip the /api/stream prefix from the RAW pathname (keep percent-encoding intact).
  const rawPath = fullUrl.pathname.replace(/^\/api\/stream\/?/, '');

  const abort = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) abort.abort();
  };
  req.on('close', onClose);
  res.on('close', onClose);

  try {
    const webRes = await getStreamRelayResponse({
      rawTarget: rawPath,
      rawSearch: fullUrl.search,
      headers: req.headers,
      basePath: '/api/stream',
      env: process.env,
      signal: abort.signal,
    });

    const headers = {};
    webRes.headers.forEach((value, key) => {
      headers[key] = value;
    });
    res.writeHead(webRes.status, headers);

    if (!webRes.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(webRes.body);
    try {
      await pipeline(nodeStream, res);
    } catch {
      // Client disconnected or upstream aborted — ensure downstream socket is closed cleanly.
      if (!res.writableEnded) res.destroy();
    }
  } catch {
    if (!res.headersSent) {
      res.writeHead(502, { ...corsHeaders(), 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Stream relay error.' }));
    } else {
      res.destroy();
    }
  } finally {
    req.off('close', onClose);
    res.off('close', onClose);
  }
}
