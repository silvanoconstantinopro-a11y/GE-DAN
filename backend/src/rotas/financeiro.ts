import { Router } from 'express';
import { z } from 'zod';
import { exigir } from '../auth.js';
import { crud, data, dinheiro, id, idOpc, texto, textoOpc } from '../crud.js';
import { q, tx, um } from '../db.js';
import { Erro, naoEncontrado } from '../erros.js';
import { enviar } from '../servicos/ficheiros.js';
import { gerarPdf } from '../servicos/pdf.js';

const r = Router();
const ver = ['financeiro:ver'];
const editar = ['financeiro:editar'];
const kz = (v: number, m: string) => `${v.toLocaleString('pt-PT', { minimumFractionDigits: 2 })} ${m}`;

r.use('/tipos', crud({
  tabela: 'tipos_cobranca', ver, editar, eliminar: true, ordem: 'nome', pesquisa: ['nome'],
  esquema: z.object({ nome: texto(80), valor: dinheiro, periodicidade: z.enum(['unica', 'mensal', 'trimestral', 'anual']).optional(), activo: z.boolean().optional() }),
}));
r.use('/descontos', crud({
  tabela: 'descontos', ver, editar, ordem: 'aluno',
  select: `SELECT x.*, e.nome AS aluno, t.nome AS tipo FROM descontos x JOIN estudantes e ON e.id=x.estudante_id LEFT JOIN tipos_cobranca t ON t.id=x.tipo_cobranca_id`,
  esquema: z.object({ estudante_id: id, tipo_cobranca_id: idOpc, percentagem: z.coerce.number().min(0).max(100), motivo: texto(300), activo: z.boolean().optional() }),
}));

r.get('/cobrancas', exigir(...ver), async (req, res) => {
  const p: unknown[] = [];
  const cond: string[] = [];
  if (req.query.q) { p.push(`%${req.query.q}%`); cond.push(`(e.nome ILIKE $1 OR e.numero_processo ILIKE $1)`); }
  if (req.query.estado) { p.push(req.query.estado); cond.push(`c.estado=$${p.length}`); }
  if (req.query.estudante) { p.push(req.query.estudante); cond.push(`c.estudante_id=$${p.length}`); }
  const pagina = Math.max(Number(req.query.pagina) || 1, 1);
  const linhas = await q(
    `SELECT c.*, e.nome AS aluno, e.numero_processo, t.nome AS tipo, c.valor - c.desconto AS total,
            coalesce((SELECT sum(valor) FROM pagamentos p WHERE p.cobranca_id=c.id AND NOT anulado), 0) AS pago, count(*) OVER() AS _total
       FROM cobrancas c JOIN estudantes e ON e.id=c.estudante_id JOIN tipos_cobranca t ON t.id=c.tipo_cobranca_id
       ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY c.vencimento DESC, e.nome LIMIT 20 OFFSET ${(pagina - 1) * 20}`, p);
  res.json({ total: linhas[0]?._total ?? 0, itens: linhas.map(({ _total, ...l }) => ({ ...l, divida: l.estado === 'anulada' ? 0 : l.total - l.pago })) });
});

r.post('/cobrancas/gerar', exigir(...editar), async (req, res) => {
  const b = z.object({ tipo_cobranca_id: id, ano_lectivo_id: id, referencia: texto(60), vencimento: data, turma_id: idOpc, classe_id: idOpc, estudante_id: idOpc }).parse(req.body);
  const x = await tx(req.u.id, async (c) => {
    const tipo = await um('SELECT * FROM tipos_cobranca WHERE id=$1 AND activo', [b.tipo_cobranca_id], c);
    if (!tipo) throw new Erro(400, 'Tipo de cobrança inválido.');
    // O desconto é o maior aplicável ao aluno; 100% corresponde a isenção.
    return c.query(
      `INSERT INTO cobrancas (estudante_id,ano_lectivo_id,tipo_cobranca_id,referencia,valor,desconto,vencimento,estado)
       SELECT DISTINCT m.estudante_id, $2::int, $1::int, $3::text, $4::numeric, round($4::numeric * d.pct / 100, 2), $5::date,
              CASE WHEN d.pct >= 100 OR $4::numeric = 0 THEN 'paga' ELSE 'pendente' END
         FROM matriculas m
         CROSS JOIN LATERAL (SELECT coalesce(max(percentagem), 0) AS pct FROM descontos
            WHERE estudante_id=m.estudante_id AND activo AND (tipo_cobranca_id IS NULL OR tipo_cobranca_id=$1)) d
        WHERE m.ano_lectivo_id=$2 AND m.estado IN ('pendente','confirmada','condicional')
          AND ($6::int IS NULL OR m.turma_id=$6) AND ($7::int IS NULL OR m.classe_id=$7) AND ($8::int IS NULL OR m.estudante_id=$8)
       ON CONFLICT DO NOTHING`,
      [tipo.id, b.ano_lectivo_id, b.referencia, tipo.valor, b.vencimento, b.turma_id ?? null, b.classe_id ?? null, b.estudante_id ?? null]);
  });
  res.status(201).json({ criadas: x.rowCount });
});

r.post('/cobrancas/:id/anular', exigir(...editar), async (req, res) => {
  const x = await tx(req.u.id, (c) => c.query(
    `UPDATE cobrancas SET estado='anulada' WHERE id=$1 AND estado<>'anulada' AND NOT EXISTS (SELECT 1 FROM pagamentos WHERE cobranca_id=$1 AND NOT anulado)`,
    [id.parse(req.params.id)]));
  if (!x.rowCount) throw new Erro(409, 'Anule primeiro os recibos desta cobrança.');
  res.json({ ok: true });
});

r.get('/pagamentos', exigir(...ver), async (req, res) => {
  const p: unknown[] = [];
  const cond: string[] = [];
  if (req.query.q) { p.push(`%${req.query.q}%`); cond.push(`(aluno ILIKE $1 OR recibo_numero ILIKE $1)`); }
  if (req.query.de) { p.push(req.query.de); cond.push(`data >= $${p.length}`); }
  if (req.query.ate) { p.push(req.query.ate); cond.push(`data <= $${p.length}`); }
  res.json(await q(`SELECT * FROM movimentos_financeiros ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`, p));
});

r.post('/pagamentos', exigir(...editar), async (req, res) => {
  const b = z.object({ cobranca_id: id, valor: z.coerce.number().positive(), metodo: z.enum(['numerario', 'transferencia', 'tpa', 'deposito']), referencia_externa: textoOpc(80) }).parse(req.body);
  const p = await tx(req.u.id, (c) => um(
    `INSERT INTO pagamentos (cobranca_id,valor,metodo,referencia_externa,registado_por) VALUES ($1,$2,$3,$4,$5) RETURNING id, recibo_numero`,
    [b.cobranca_id, b.valor, b.metodo, b.referencia_externa ?? null, req.u.id], c));
  res.status(201).json(p);
});

r.post('/pagamentos/:id/anular', exigir(...editar), async (req, res) => {
  const motivo = texto(500).parse(req.body.motivo);
  const x = await tx(req.u.id, (c) => c.query('UPDATE pagamentos SET anulado=true, motivo_anulacao=$2, anulado_por=$3 WHERE id=$1 AND NOT anulado', [id.parse(req.params.id), motivo, req.u.id]));
  if (!x.rowCount) throw new Erro(409, 'O recibo já está anulado.');
  res.json({ ok: true });
});

r.get('/pagamentos/:id/recibo.pdf', exigir(...ver), async (req, res) => {
  const p = await um(
    `SELECT p.*, e.nome, e.numero_processo, t.nome AS tipo, c.referencia, es.moeda FROM pagamentos p JOIN cobrancas c ON c.id=p.cobranca_id
       JOIN estudantes e ON e.id=c.estudante_id JOIN tipos_cobranca t ON t.id=c.tipo_cobranca_id CROSS JOIN escola es WHERE p.id=$1`, [id.parse(req.params.id)]);
  if (!p) throw naoEncontrado();
  const pdf = await gerarPdf({
    titulo: 'Recibo', numero: p.recibo_numero, marca: p.anulado ? 'ANULADO' : undefined,
    blocos: [{ colunas: [{ t: 'Campo' }, { t: 'Dados', w: 3 }], linhas: [
      ['Aluno', p.nome], ['Processo', p.numero_processo], ['Descrição', `${p.tipo} · ${p.referencia}`], ['Valor pago', kz(p.valor, p.moeda)],
      ['Forma de pagamento', p.metodo], ['Referência', p.referencia_externa ?? '—'], ['Data', p.data.split('-').reverse().join('/')],
    ] }, { assinaturas: ['O(A) Tesoureiro(a)'] }],
  });
  enviar(res, pdf, 'application/pdf', `${p.recibo_numero}.pdf`);
});
export default r;
