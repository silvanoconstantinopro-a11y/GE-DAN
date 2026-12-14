import pg from 'pg';

try { process.loadEnvFile(); } catch { /* sem ficheiro .env */ }

/** Ligação directa (sem pool) para os scripts de base de dados. */
export async function ligar() {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('Defina DATABASE_URL (ver .env.example).');
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  return cliente;
}

export async function emTransaccao(accao) {
  const c = await ligar();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(727274)');
    await accao(c);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
