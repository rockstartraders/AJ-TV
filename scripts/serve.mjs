#!/usr/bin/env node
/* ==========================================================================
   Zero-dependency Local Dev / Preview Server
   - Serves the app over HTTP (ES modules require http://, not file://)
   - Implements /api/playlist and /api/epg using the configured playlist (or M3U_URL / EPG_URL env overrides)
   Usage:
     npm start
     PORT=8080 M3U_URL="https://..." npm start
   ========================================================================== */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { getPlaylistPayload, getEpgPayload, getStreamRelayResponse, corsHeaders } from '../api/_core.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const portArgIdx = process.argv.indexOf('--port');
const PORT = Number(
  (portArgIdx >= 0 && process.argv[portArgIdx + 1]) || process.env.PORT || 3000
);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(reqUrl.pathname);

    // Stream relay — stream binary segments/manifests/audio without full buffering.
    // Match on RAW reqUrl.pathname so upstream percent-encoded paths stay byte-identical.
    if (reqUrl.pathname === '/api/stream' || reqUrl.pathname.startsWith('/api/stream/')) {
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

      const rawTarget = reqUrl.pathname.replace(/^\/api\/stream\/?/, '');
      const abort = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) abort.abort();
      };
      req.on('close', onClose);
      res.on('close', onClose);

      try {
        const webRes = await getStreamRelayResponse({
          rawTarget,
          rawSearch: reqUrl.search,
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
        } else {
          try {
            await pipeline(Readable.fromWeb(webRes.body), res);
          } catch {
            if (!res.writableEnded) res.destroy();
          }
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
      return;
    }

    // CORS preflight for local proxy testing
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept, Range, If-Range, X-Relay-UA, X-Relay-Ref',
        'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
      });
      res.end();
      return;
    }

    // API endpoints (configured playlist, with env overrides)
    if (pathname === '/api/playlist') {
      const result = await getPlaylistPayload(process.env, { epgProxyPath: '/api/epg' });
      res.writeHead(result.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify(result.body));
      return;
    }

    if (pathname === '/api/epg') {
      const result = await getEpgPayload(process.env);
      if (result.xml) {
        res.writeHead(200, {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=900',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(result.xml);
        return;
      }
      res.writeHead(result.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify(result.body));
      return;
    }

    // Normalize & guard path traversal
    if (pathname === '/') pathname = '/index.html';
    const safeRel = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
    const filePath = path.resolve(ROOT, safeRel);

    if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    let stat;
    try {
      stat = await fs.stat(filePath);
      if (stat.isDirectory()) {
        const indexPath = path.join(filePath, 'index.html');
        const html = await fs.readFile(indexPath);
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(html);
        return;
      }
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal server error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Live OTT dev server running at http://localhost:${PORT}/`);
  console.log(`Upstream playlist: ${process.env.M3U_URL ? 'M3U_URL env override' : 'configured XOR playlist'}`);
});
