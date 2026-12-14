import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { emTransaccao } from './ligacao.mjs';

const pasta = new URL('./migrations/', import.meta.url);

export async function migrar(c) {
  await c.query('CREATE TABLE IF NOT EXISTS migracoes (nome text PRIMARY KEY, aplicada_em timestamptz DEFAULT now())');
  const feitas = new Set((await c.query('SELECT nome FROM migracoes')).rows.map((r) => r.nome));
  for (const nome of (await readdir(pasta)).filter((f) => f.endsWith('.sql')).sort()) {
    if (feitas.has(nome)) continue;
    await c.query(await readFile(new URL(nome, pasta), 'utf8'));
    await c.query('INSERT INTO migracoes (nome) VALUES ($1)', [nome]);
    console.log('Migração aplicada:', nome);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await emTransaccao(migrar);
