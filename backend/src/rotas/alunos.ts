import { Router, type Request } from 'express';
import { z } from 'zod';
import { exigir, pode, soProfessor, turmasDoProfessor } from '../auth.js';
import { actualizar, crud, data, id, inserir, limpar, texto, textoOpc } from '../crud.js';
import { q, tx, um } from '../db.js';
import { Erro, naoEncontrado, proibido } from '../erros.js';
import { enviar, lerFicheiro } from '../servicos/ficheiros.js';

const r = Router();
const aluno = z.object({
  nome: texto(), sexo: z.enum(['M', 'F']), data_nascimento: data, naturalidade: textoOpc(),
  nacionalidade: z.string().trim().max(60).optional().transform((v) => v || undefined),
  bi: textoOpc(30), nome_pai: textoOpc(), nome_mae: textoOpc(), endereco: textoOpc(), telefone: textoOpc(40), email: textoOpc(),
  estado: z.enum(['activo', 'transferido', 'desistente', 'concluido', 'inactivo']).optional(),
});
const CAMPOS = `e.id, e.numero_processo, e.nome, e.sexo, e.data_nascimento, e.naturalidade, e.nacionalidade, e.bi, e.nome_pai,
  e.nome_mae, e.endereco, e.telefone, e.email, e.estado, e.usuario_id, e.foto IS NOT NULL AS tem_foto`;
const DOS_MEUS = (n: number) => `EXISTS (SELECT 1 FROM matriculas m WHERE m.estudante_id=e.id AND m.turma_id IN ${turmasDoProfessor(n)})`;

async function verificarAcesso(req: Request, estudanteId: number) {
  if (soProfessor(req.u) && !(await um(`SELECT 1 FROM estudantes e WHERE e.id=$2 AND ${DOS_MEUS(1)}`, [req.u.professorId, estudanteId]))) {
    throw proibido('O aluno não pertence às suas turmas.');
  }
}

r.get('/alunos', exigir('alunos:ver'), async (req, res) => {
  const p: unknown[] = [];
  const cond: string[] = [];
  const termo = String(req.query.q ?? '').trim();
  if (termo) { p.push(`%${termo}%`); cond.push(`(e.nome ILIKE $1 OR e.numero_processo ILIKE $1 OR e.bi ILIKE $1)`); }
  if (req.query.estado) { p.push(req.query.estado); cond.push(`e.estado = $${p.length}`); }
  if (soProfessor(req.u)) { p.push(req.u.professorId); cond.push(DOS_MEUS(p.length)); }
  const pagina = Math.max(Number(req.query.pagina) || 1, 1);
  const limite = Math.min(Number(req.query.limite) || 20, 1000);
  const linhas = await q(
    `SELECT e.id, e.numero_processo, e.nome, e.sexo, e.data_nascimento, e.bi, e.estado, count(*) OVER() AS _total,
            (SELECT t.codigo FROM matriculas m JOIN turmas t ON t.id=m.turma_id JOIN anos_lectivos a ON a.id=m.ano_lectivo_id AND a.estado='actual'
              WHERE m.estudante_id=e.id AND m.estado IN ('pendente','confirmada','condicional') LIMIT 1) AS turma
       FROM estudantes e ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY e.nome LIMIT ${limite} OFFSET ${(pagina - 1) * limite}`, p);
  res.json({ total: linhas[0]?._total ?? 0, itens: linhas.map(({ _total, ...l }) => l) });
});

r.post('/alunos', exigir('alunos:editar'), async (req, res) => {
  const d = limpar(aluno.parse(req.body), req.body);
  // Detecção de duplicados (RF-11).
  if (!req.body.forcar) {
    const iguais = await q('SELECT numero_processo, nome FROM estudantes WHERE lower(nome)=lower($1) AND data_nascimento=$2', [d.nome, d.data_nascimento]);
    if (iguais.length) throw new Erro(409, `Possível duplicado: ${iguais.map((x) => `${x.nome} (${x.numero_processo})`).join(', ')}.`, 'DUPLICADO', iguais);
  }
  const novo = await tx(req.u.id, (c) => inserir(c, 'estudantes', d));
  res.status(201).json({ id: novo.id, numero_processo: novo.numero_processo });
});

r.get('/alunos/:id', exigir('alunos:ver'), async (req, res) => {
  const n = id.parse(req.params.id);
  await verificarAcesso(req, n);
  const e = await um(`SELECT ${CAMPOS} FROM estudantes e WHERE e.id=$1`, [n]);
  if (!e) throw naoEncontrado();
  const encarregados = await q(
    `SELECT en.*, ee.parentesco, ee.principal FROM estudante_encarregados ee JOIN encarregados en ON en.id=ee.encarregado_id
      WHERE ee.estudante_id=$1 ORDER BY ee.principal DESC`, [n]);
  const historico = await q('SELECT * FROM historico_academico WHERE estudante_id=$1 ORDER BY ano_lectivo DESC, matricula_id DESC', [n]);
  const extra: Record<string, unknown> = {};
  if (pode(req.u, 'financeiro:ver')) {
    extra.financeiro = await q(
      `SELECT c.id, t.nome AS tipo, c.referencia, c.valor - c.desconto AS total, c.vencimento, c.estado
         FROM cobrancas c JOIN tipos_cobranca t ON t.id=c.tipo_cobranca_id WHERE c.estudante_id=$1 ORDER BY c.vencimento DESC`, [n]);
  }
  if (pode(req.u, 'documentos:ver')) {
    extra.documentos = await q('SELECT id, numero, tipo, estado, criado_em FROM documentos_emitidos WHERE estudante_id=$1 ORDER BY id DESC', [n]);
  }
  res.json({ ...e, encarregados, historico, ...extra });
});

r.put('/alunos/:id', exigir('alunos:editar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const d = limpar(aluno.partial().parse(req.body), req.body);
  await tx(req.u.id, (c) => actualizar(c, 'estudantes', n, d));
  res.json({ ok: true });
});

r.put('/alunos/:id/foto', exigir('alunos:editar'), async (req, res) => {
  const b = z.object({ nome: z.string(), conteudo: z.string() }).parse(req.body);
  const { buf, mime } = lerFicheiro(b.conteudo, b.nome, 500 * 1024, ['image/png', 'image/jpeg']);
  const x = await tx(req.u.id, (c) => c.query('UPDATE estudantes SET foto=$2, foto_mime=$3 WHERE id=$1', [id.parse(req.params.id), buf, mime]));
  if (!x.rowCount) throw naoEncontrado();
  res.json({ ok: true });
});
r.get('/alunos/:id/foto', exigir('alunos:ver'), async (req, res) => {
  const n = id.parse(req.params.id);
  await verificarAcesso(req, n);
  const e = await um('SELECT foto, foto_mime FROM estudantes WHERE id=$1', [n]);
  if (!e?.foto) throw naoEncontrado();
  enviar(res, e.foto, e.foto_mime, 'foto');
});

// ---------- encarregados ----------
const encarregado = z.object({ nome: texto(), bi: textoOpc(30), telefone: texto(40), email: textoOpc(), profissao: textoOpc(), endereco: textoOpc() });
r.post('/alunos/:id/encarregados', exigir('alunos:editar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const b = z.object({ encarregado_id: id.optional(), novo: encarregado.optional(), parentesco: texto(40), principal: z.boolean().default(false) }).parse(req.body);
  if (!b.encarregado_id && !b.novo) throw new Erro(400, 'Indique o encarregado.');
  await tx(req.u.id, async (c) => {
    const enc = b.encarregado_id ?? (await inserir(c, 'encarregados', limpar(b.novo!, req.body.novo))).id;
    if (b.principal) await c.query('UPDATE estudante_encarregados SET principal=false WHERE estudante_id=$1', [n]);
    await c.query('INSERT INTO estudante_encarregados VALUES ($1,$2,$3,$4)', [n, enc, b.parentesco, b.principal]);
  });
  res.status(201).json({ ok: true });
});
r.delete('/alunos/:id/encarregados/:enc', exigir('alunos:editar'), async (req, res) => {
  await tx(req.u.id, (c) => c.query('DELETE FROM estudante_encarregados WHERE estudante_id=$1 AND encarregado_id=$2', [id.parse(req.params.id), id.parse(req.params.enc)]));
  res.json({ ok: true });
});
r.use('/encarregados', crud({
  tabela: 'encarregados', ver: ['alunos:editar'], editar: ['alunos:editar'], ordem: 'nome', pesquisa: ['x.nome', 'x.telefone', 'x.bi'],
  select: `SELECT x.*, (SELECT string_agg(e.nome, ', ') FROM estudante_encarregados ee JOIN estudantes e ON e.id=ee.estudante_id WHERE ee.encarregado_id=x.id) AS educandos FROM encarregados x`,
  esquema: encarregado,
}));
export default r;
