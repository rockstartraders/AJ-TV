#!/usr/bin/env node
/* ==========================================================================
   XOR Playlist URL Encoder — writes obfuscated byte array into js/m3u-source.js
   Usage:
     node scripts/encode-url.mjs "https://your-provider.com/list.m3u?user=...&pass=..." --write
     node scripts/encode-url.mjs --clear
   Note: XOR encoding prevents plaintext URL strings from appearing in source code.
   For protection against DevTools Network inspection, use the server-side proxy
   (M3U_URL environment variable with Cloudflare Worker or Vercel functions).
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { M3U_XOR_KEY } from '../js/m3u-source.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const targetFile = path.resolve(__dirname, '../js/m3u-source.js');

const args = process.argv.slice(2);
const writeFlag = args.includes('--write');
const clearFlag = args.includes('--clear');
const urlArg = args.find((a) => !a.startsWith('--'));

function encodeUrl(rawUrl) {
  const bytes = Array.from(new TextEncoder().encode(rawUrl));
  return bytes.map((b, i) => b ^ M3U_XOR_KEY[i % M3U_XOR_KEY.length]);
}

let source = fs.readFileSync(targetFile, 'utf8');
let nextBytes;

if (clearFlag) {
  nextBytes = [];
} else if (urlArg) {
  if (!/^https?:\/\//i.test(urlArg)) {
    console.error('Error: Please pass a valid http(s):// playlist URL.');
    process.exit(1);
  }
  nextBytes = encodeUrl(urlArg);
} else {
  console.error('Usage: node scripts/encode-url.mjs "https://..." [--write]  |  --clear');
  process.exit(1);
}

const literal = `export const M3U_XOR_BYTES = [${nextBytes.join(', ')}];`;
console.log(literal);

if (writeFlag) {
  if (!/export const M3U_XOR_BYTES = \[[^\]]*\];/.test(source)) {
    console.error('Could not find M3U_XOR_BYTES declaration in js/m3u-source.js');
    process.exit(1);
  }
  source = source.replace(/export const M3U_XOR_BYTES = \[[^\]]*\];/, literal);
  fs.writeFileSync(targetFile, source, 'utf8');
  console.log(`Updated ${targetFile}`);
}
