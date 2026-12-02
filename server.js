// A tiny static file server with no framework, so you only need Node.js + `npm install` (for three.js).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const THREE = path.join(__dirname, 'node_modules', 'three');
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function resolveFile(urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  let base = PUBLIC;
  if (rel.startsWith('/vendor/three/')) {
    base = THREE;
    rel = rel.slice('/vendor/three'.length);
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.normalize(path.join(base, rel));
  // block path traversal (../)
  if (!full.startsWith(base)) return null;
  return full;
}

const server = http.createServer((req, res) => {
  const file = resolveFile(req.url || '/');
  if (!file) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found: ' + req.url);
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`\n  Language Trajectory is running:  http://localhost:${PORT}\n`);
  if (!fs.existsSync(path.join(THREE, 'build', 'three.module.js'))) {
    console.log('  ! three.js not found. Run "npm install" first (3D view needs it; 2D still works).\n');
  }
});
