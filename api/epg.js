import { getEpgPayload, corsHeaders } from './_core.mjs';

export default async function handler(req, res) {
  const headers = corsHeaders();
  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers);
    res.end();
    return;
  }

  const result = await getEpgPayload(process.env);
  if (result.xml) {
    res.writeHead(result.status, {
      ...headers,
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=900, s-maxage=900',
    });
    res.end(result.xml);
    return;
  }

  res.writeHead(result.status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(result.body));
}
