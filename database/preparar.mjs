// Executado no "build" (Vercel): aplica migrações e dados de base quando há base de dados.
import { emTransaccao } from './ligacao.mjs';
import { migrar } from './migrate.mjs';
import { semear } from './seed.mjs';

try { process.loadEnvFile(); } catch { /* sem .env */ }
const temBd = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!temBd || process.env.MIGRAR_NO_BUILD === '0') {
  console.log('Base de dados: migrações não executadas neste build.');
} else {
  await emTransaccao(async (c) => { await migrar(c); await semear(c); });
  console.log('Base de dados pronta.');
}
