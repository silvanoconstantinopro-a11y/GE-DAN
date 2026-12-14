// Servidor próprio (computador da escola ou desenvolvimento). No Vercel usa-se api/index.ts.
import './env.js';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import app from './app.js';

const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => (req.method === 'GET' && !req.path.startsWith('/api') ? res.sendFile('index.html', { root: dist }) : next()));
}
const porta = Number(process.env.PORT || 3000);
app.listen(porta, () => console.log(`SIGE-DAN em http://localhost:${porta}`));
