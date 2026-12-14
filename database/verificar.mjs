import pg from 'pg';

const cliente = new pg.Client({
  connectionString: process.env.DATABASE_URL
});

try {
  await cliente.connect();

  const resultado = await cliente.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
    ORDER BY table_name
  `);

  console.table(resultado.rows);
  console.log('Total de tabelas:', resultado.rowCount);

} catch (erro) {
  console.error('Erro:', erro.message);
} finally {
  await cliente.end();
}
