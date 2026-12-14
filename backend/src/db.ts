import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

pg.types.setTypeParser(1082, (v) => v);      // date -> "AAAA-MM-DD"
pg.types.setTypeParser(1700, Number);        // numeric
pg.types.setTypeParser(20, Number);          // bigint

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || process.env.POSTGRES_URL,
  max: 5,
  idleTimeoutMillis: 5000,
});
if (process.env.VERCEL) attachDatabasePool(pool);

export type Linha = Record<string, any>;
export type Db = pg.Pool | pg.PoolClient;

export async function q<T = Linha>(sql: string, p: unknown[] = [], db: Db = pool): Promise<T[]> {
  return (await db.query(sql, p)).rows as T[];
}
export async function um<T = Linha>(sql: string, p: unknown[] = [], db: Db = pool): Promise<T | undefined> {
  return (await q<T>(sql, p, db))[0];
}

/** Transacção com o utilizador identificado, para a auditoria feita pela base de dados. */
export async function tx<T>(usuarioId: number | null, accao: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('sige.usuario_id', $1, true)", [usuarioId ? String(usuarioId) : '']);
    const r = await accao(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
