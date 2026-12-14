import { Router, type Request } from 'express';
import { z } from 'zod';
import { exigir, pode, soProfessor, turmasDoProfessor } from '../auth.js';
import { data, id, textoOpc, texto } from '../crud.js';
import { pool, q, tx, um, type Db } from '../db.js';
import { Erro, naoEncontrado, proibido } from '../erros.js';
import { notificarAluno, obterRegras } from '../servicos/avaliacao.js';
import { limiteDeFaltas } from '../servicos/motor.js';
import { responderTabela } from '../servicos/tabela.js';

const r = Router();
const tempo = z.coerce.number().int().min(1).max(6);

async function atribuicao(req: Request, atrId: number, db: Db = pool) {
  const a = await um(
    `SELECT a.*, t.ano_lectivo_id, t.classe_id, t.codigo AS turma, t.director_id, d.nome AS disciplina,
            coalesce((SELECT tempos_semanais FROM classe_disciplinas cd WHERE cd.classe_id=t.classe_id AND cd.disciplina_id=a.disciplina_id), 2) AS tempos
       FROM atribuicoes a JOIN turmas t ON t.id=a.turma_id JOIN disciplinas d ON d.id=a.disciplina_id WHERE a.id=$1`, [atrId], db);
  if (!a) throw naoEncontrado();
  if (soProfessor(req.u) && a.professor_id !== req.u.professorId) throw proibido('Esta turma/disciplina não lhe está atribuída.');
  return a;
}

r.get('/aula', exigir('presencas:ver'), async (req, res) => {
  const a = await atribuicao(req, id.parse(req.query.atribuicao));
  const d = data.parse(req.query.data), t = tempo.parse(req.query.tempo);
  const aula = await um('SELECT * FROM aulas WHERE atribuicao_id=$1 AND data=$2 AND tempo=$3', [a.id, d, t]);
  const alunos = await q(
    `SELECT m.id AS matricula_id, e.numero_processo, e.nome, p.estado, p.justificacao
       FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id LEFT JOIN presencas p ON p.matricula_id=m.id AND p.aula_id=$2
      WHERE m.turma_id=$1 AND m.estado IN ('pendente','confirmada','condicional') ORDER BY e.nome`, [a.turma_id, aula?.id ?? 0]);
  res.json({ aula: aula ?? null, alunos });
});

r.put('/aula', exigir('presencas:editar'), async (req, res) => {
  const b = z.object({
    atribuicao_id: id, data, tempo, sumario: textoOpc(1000),
    presencas: z.array(z.object({ matricula_id: id, estado: z.enum(['presente', 'atraso', 'falta']) })).min(1).max(300),
  }).parse(req.body);
  await tx(req.u.id, async (c) => {
    const a = await atribuicao(req, b.atribuicao_id, c);
    const hoje = (await um<{ d: string }>(`SELECT (now() AT TIME ZONE 'Africa/Luanda')::date AS d`, [], c))!.d;
    if (b.data > hoje) throw new Erro(400, 'Não é possível registar presenças em datas futuras.');
    const periodo = await um('SELECT * FROM periodos_academicos WHERE ano_lectivo_id=$1 AND $2::date BETWEEN data_inicio AND data_fim', [a.ano_lectivo_id, b.data], c);
    if (!periodo) throw new Erro(409, 'A data não pertence a nenhum trimestre do ano lectivo.');
    const aula = (await um(
      `INSERT INTO aulas (atribuicao_id,data,tempo,sumario,registada_por) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (atribuicao_id,data,tempo) DO UPDATE SET sumario=$4, registada_por=$5 RETURNING id`,
      [a.id, b.data, b.tempo, b.sumario ?? null, req.u.id], c))!;
    const daTurma = new Set((await q('SELECT id FROM matriculas WHERE turma_id=$1', [a.turma_id], c)).map((x) => x.id));
    const { config } = await obterRegras(c, a.ano_lectivo_id, a.classe_id);
    const limite = limiteDeFaltas(a.tempos, config);
    for (const p of b.presencas) {
      if (!daTurma.has(p.matricula_id)) throw new Erro(400, 'Há um aluno que não pertence a esta turma.');
      // Uma falta já justificada mantém-se justificada.
      await c.query(
        `INSERT INTO presencas (aula_id,matricula_id,estado) VALUES ($1,$2,$3) ON CONFLICT (aula_id,matricula_id)
         DO UPDATE SET estado = CASE WHEN presencas.estado='justificada' AND excluded.estado='falta' THEN 'justificada' ELSE excluded.estado END`,
        [aula.id, p.matricula_id, p.estado]);
      if (p.estado !== 'falta') continue;
      const m = (await um('SELECT m.estudante_id, e.nome FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id WHERE m.id=$1', [p.matricula_id], c))!;
      const dataPt = b.data.split('-').reverse().join('/');
      await notificarAluno(c, m.estudante_id, 'Registo de falta', `${m.nome}: falta a ${a.disciplina} em ${dataPt} (${b.tempo}.º tempo).`);
      if (limite === null) continue;
      const n = (await um(
        `SELECT count(*) AS n FROM presencas p JOIN aulas au ON au.id=p.aula_id
          WHERE p.matricula_id=$1 AND au.atribuicao_id=$2 AND p.estado='falta' AND au.data BETWEEN $3 AND $4`,
        [p.matricula_id, a.id, periodo.data_inicio, periodo.data_fim], c))!.n;
      // RF-25: avisar o director de turma quando o aluno se aproxima do limite.
      if (n >= limite - 1 && a.director_id) {
        await c.query(
          `INSERT INTO notificacoes (usuario_id,titulo,mensagem)
           SELECT f.usuario_id, 'Alerta de faltas', $2 FROM professores pr JOIN funcionarios f ON f.id=pr.funcionario_id
            WHERE pr.id=$1 AND f.usuario_id IS NOT NULL`,
          [a.director_id, `${m.nome} (${a.turma}) tem ${n} de ${limite} faltas a ${a.disciplina} neste trimestre.`]);
      }
    }
  });
  res.json({ ok: true });
});

r.post('/justificar', exigir('presencas:validar', 'presencas:editar'), async (req, res) => {
  const b = z.object({ aula_id: id, matricula_id: id, justificacao: texto(1000) }).parse(req.body);
  await tx(req.u.id, async (c) => {
    if (!pode(req.u, 'presencas:validar')) {
      const director = await um('SELECT 1 FROM matriculas m JOIN turmas t ON t.id=m.turma_id WHERE m.id=$1 AND t.director_id=$2', [b.matricula_id, req.u.professorId], c);
      if (!director) throw proibido('Só o director de turma ou a área pedagógica justificam faltas.');
    }
    const x = await c.query(`UPDATE presencas SET estado='justificada', justificacao=$3 WHERE aula_id=$1 AND matricula_id=$2 AND estado='falta'`, [b.aula_id, b.matricula_id, b.justificacao]);
    if (!x.rowCount) throw new Erro(409, 'Não há falta por justificar.');
  });
  res.json({ ok: true });
});

r.get('/faltas', exigir('presencas:ver'), async (req, res) => {
  const turma = id.parse(req.query.turma);
  const p: unknown[] = [turma];
  let extra = '';
  if (soProfessor(req.u)) { p.push(req.u.professorId); extra = ' AND (at.professor_id=$2 OR t.director_id=$2)'; }
  res.json(await q(
    `SELECT p.aula_id, p.matricula_id, p.estado, p.justificacao, au.data, au.tempo, e.nome AS aluno, d.nome AS disciplina
       FROM presencas p JOIN aulas au ON au.id=p.aula_id JOIN atribuicoes at ON at.id=au.atribuicao_id JOIN turmas t ON t.id=at.turma_id
       JOIN disciplinas d ON d.id=at.disciplina_id JOIN matriculas m ON m.id=p.matricula_id JOIN estudantes e ON e.id=m.estudante_id
      WHERE at.turma_id=$1 AND p.estado IN ('falta','justificada')${extra} ORDER BY au.data DESC, au.tempo, e.nome LIMIT 500`, p));
});

r.get('/resumo', exigir('presencas:ver'), async (req, res) => {
  const turma = id.parse(req.query.turma);
  if (soProfessor(req.u) && !(await um(`SELECT 1 WHERE $2 IN ${turmasDoProfessor(1)}`, [req.u.professorId, turma]))) throw proibido('Não lecciona nesta turma.');
  const linhas = await q(
    `SELECT e.nome, count(p.*) AS aulas, count(p.*) FILTER (WHERE p.estado='falta') AS faltas,
            count(p.*) FILTER (WHERE p.estado='justificada') AS justificadas, count(p.*) FILTER (WHERE p.estado='atraso') AS atrasos
       FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id LEFT JOIN presencas p ON p.matricula_id=m.id
      WHERE m.turma_id=$1 AND m.estado IN ('pendente','confirmada','condicional') GROUP BY e.id ORDER BY e.nome`, [turma]);
  await responderTabela(res, req.query.formato, 'Resumo de assiduidade',
    [{ t: 'Aluno', w: 4 }, { t: 'Aulas', a: 'c' }, { t: 'Faltas', a: 'c' }, { t: 'Justificadas', a: 'c' }, { t: 'Atrasos', a: 'c' }],
    linhas.map((l) => [l.nome, l.aulas, l.faltas, l.justificadas, l.atrasos]));
});
export default r;
