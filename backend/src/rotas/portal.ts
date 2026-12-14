import { Router, type Request } from 'express';
import { z } from 'zod';
import { exigir } from '../auth.js';
import { id, texto } from '../crud.js';
import { pool, q, tx, um } from '../db.js';
import { Erro, naoEncontrado, proibido } from '../erros.js';
import { enviar } from '../servicos/ficheiros.js';
import { pdfDocumento, quadroNotas } from './documentos.js';
import { lerHorario } from './horarios.js';

const r = Router();
r.use(exigir('portal:ver'));

/** O próprio aluno ou os educandos do encarregado. */
const MEUS = `(SELECT id FROM estudantes WHERE usuario_id=$1 UNION
  SELECT ee.estudante_id FROM estudante_encarregados ee JOIN encarregados en ON en.id=ee.encarregado_id WHERE en.usuario_id=$1)`;

async function meuAluno(req: Request) {
  const n = id.parse(req.params.id);
  if (!(await um(`SELECT 1 WHERE $2 IN ${MEUS}`, [req.u.id, n]))) throw proibido('Só pode consultar os seus próprios dados.');
  return n;
}

r.get('/alunos', async (req, res) => {
  res.json(await q(`SELECT id, nome, numero_processo FROM estudantes WHERE id IN ${MEUS} ORDER BY nome`, [req.u.id]));
});

r.get('/alunos/:id', async (req, res) => {
  const n = await meuAluno(req);
  const aluno = await um('SELECT id, nome, numero_processo, data_nascimento, estado FROM estudantes WHERE id=$1', [n]);
  const actual = await um(
    `SELECT m.id, m.turma_id, m.estado, a.designacao AS ano, c.nome AS classe, t.codigo AS turma FROM matriculas m
       JOIN anos_lectivos a ON a.id=m.ano_lectivo_id JOIN classes c ON c.id=m.classe_id LEFT JOIN turmas t ON t.id=m.turma_id
      WHERE m.estudante_id=$1 AND m.estado<>'anulada' ORDER BY (a.estado='actual') DESC, a.data_inicio DESC LIMIT 1`, [n]);
  const faltas = actual ? await q(
    `SELECT au.data, au.tempo, d.nome AS disciplina, p.estado FROM presencas p JOIN aulas au ON au.id=p.aula_id
       JOIN atribuicoes at ON at.id=au.atribuicao_id JOIN disciplinas d ON d.id=at.disciplina_id
      WHERE p.matricula_id=$1 AND p.estado<>'presente' ORDER BY au.data DESC`, [actual.id]) : [];
  const publicadas = actual ? await q(
    `SELECT p.disciplina_id, d.nome AS disciplina, p.trimestre, p.publicada_em > now() - interval '48 hours' AS aberta
       FROM pautas p JOIN disciplinas d ON d.id=p.disciplina_id WHERE p.turma_id=$1 AND p.estado='publicada'`, [actual.turma_id]) : [];
  res.json({
    aluno, matricula: actual ?? null, faltas,
    notas: actual ? await quadroNotas(pool, actual.id) : [],
    revisaoAberta: publicadas.filter((x) => x.aberta),
    horario: actual?.turma_id ? await lerHorario('turma', actual.turma_id) : [],
    historico: await q('SELECT ano_lectivo, classe, turma, estado_matricula, situacao, media FROM historico_academico WHERE estudante_id=$1 ORDER BY ano_lectivo DESC', [n]),
    financeiro: await q(
      `SELECT t.nome AS tipo, c.referencia, c.vencimento, c.estado,
              c.valor - c.desconto - coalesce((SELECT sum(valor) FROM pagamentos p WHERE p.cobranca_id=c.id AND NOT anulado),0) AS divida
         FROM cobrancas c JOIN tipos_cobranca t ON t.id=c.tipo_cobranca_id WHERE c.estudante_id=$1 AND c.estado<>'anulada' ORDER BY c.vencimento DESC`, [n]),
    documentos: await q(`SELECT id, numero, tipo, criado_em FROM documentos_emitidos WHERE estudante_id=$1 AND estado='validado' ORDER BY id DESC`, [n]),
    pedidos: actual ? await q('SELECT x.*, d.nome AS disciplina FROM pedidos_revisao x JOIN disciplinas d ON d.id=x.disciplina_id WHERE x.matricula_id=$1 ORDER BY x.id DESC', [actual.id]) : [],
  });
});

r.get('/alunos/:id/documentos/:doc/pdf', async (req, res) => {
  const n = await meuAluno(req);
  const doc = await um(`SELECT * FROM documentos_emitidos WHERE id=$1 AND estudante_id=$2 AND estado='validado'`, [id.parse(req.params.doc), n]);
  if (!doc) throw naoEncontrado();
  enviar(res, await pdfDocumento(doc), 'application/pdf', `${doc.numero}.pdf`);
});

r.post('/alunos/:id/pedidos', async (req, res) => {
  const n = await meuAluno(req);
  const b = z.object({ disciplina_id: id, trimestre: z.coerce.number().int().min(1).max(3), tipo: z.enum(['reapreciacao', 'melhoria']), motivo: texto(1000) }).parse(req.body);
  await tx(req.u.id, async (c) => {
    const m = await um(
      `SELECT m.id FROM matriculas m JOIN pautas p ON p.turma_id=m.turma_id AND p.disciplina_id=$2 AND p.trimestre=$3
        WHERE m.estudante_id=$1 AND p.estado='publicada' AND p.publicada_em > now() - interval '48 hours'`, [n, b.disciplina_id, b.trimestre], c);
    if (!m) throw new Erro(409, 'O prazo de 48 horas após a publicação terminou.');
    const ja = await um('SELECT 1 FROM pedidos_revisao WHERE matricula_id=$1 AND disciplina_id=$2 AND trimestre=$3 AND tipo=$4', [m.id, b.disciplina_id, b.trimestre, b.tipo], c);
    if (ja) throw new Erro(409, 'Já existe um pedido igual.');
    await c.query('INSERT INTO pedidos_revisao (matricula_id,disciplina_id,trimestre,tipo,motivo,criado_por) VALUES ($1,$2,$3,$4,$5,$6)', [m.id, b.disciplina_id, b.trimestre, b.tipo, b.motivo, req.u.id]);
  });
  res.status(201).json({ ok: true });
});
export default r;
