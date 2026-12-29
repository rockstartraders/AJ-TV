import { getPlaylistPayload, corsHeaders } from './_core.mjs';

export default async function handler(req, res) {
  const headers = corsHeaders();
  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers);
    res.end();
    return;
  }

  const result = await getPlaylistPayload(process.env, { epgProxyPath: '/api/epg' });
  res.writeHead(result.status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=60, s-maxage=120',
  });
  res.end(JSON.stringify(result.body));
}
