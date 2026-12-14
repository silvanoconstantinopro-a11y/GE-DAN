import { Router } from 'express';
import { z } from 'zod';
import { exigir, soProfessor, turmasDoProfessor } from '../auth.js';
import { activo, crud, data, id, idOpc, inteiro, texto, textoOpc } from '../crud.js';
import { q, tx, um } from '../db.js';
import { Erro, naoEncontrado } from '../erros.js';

const r = Router();
const ver = ['estrutura:ver'];
const editar = ['estrutura:editar'];

async function anoAberto(anoId: number, c: any) {
  const a = await um('SELECT estado FROM anos_lectivos WHERE id=$1', [anoId], c);
  if (a?.estado === 'encerrado') throw new Erro(409, 'O ano lectivo está encerrado: os dados são apenas de consulta.');
}

r.post('/anos/:id/actual', exigir('estrutura:editar'), async (req, res) => {
  const n = id.parse(req.params.id);
  await tx(req.u.id, async (c) => {
    await anoAberto(n, c);
    await c.query(`UPDATE anos_lectivos SET estado='planeado' WHERE estado='actual' AND id<>$1`, [n]);
    if (!(await c.query(`UPDATE anos_lectivos SET estado='actual' WHERE id=$1`, [n])).rowCount) throw naoEncontrado();
  });
  res.json({ ok: true });
});
r.post('/anos/:id/encerrar', exigir('estrutura:editar', 'pautas:validar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const x = await tx(req.u.id, (c) => c.query(`UPDATE anos_lectivos SET estado='encerrado' WHERE id=$1 AND estado<>'encerrado'`, [n]));
  if (!x.rowCount) throw new Erro(409, 'O ano não existe ou já está encerrado.');
  res.json({ ok: true });
});
r.use('/anos', crud({
  tabela: 'anos_lectivos', ver: [...ver, 'matriculas:ver', 'financeiro:ver', 'portal:ver'], editar, ordem: 'data_inicio DESC',
  esquema: z.object({ designacao: texto(20), data_inicio: data, data_fim: data }),
  antes: async (_d, _req, c, n) => { if (n) await anoAberto(n, c); },
}));
r.use('/periodos', crud({
  tabela: 'periodos_academicos', ver, editar, eliminar: true, filtros: { ano: 'x.ano_lectivo_id' }, ordem: 'ano_lectivo_id DESC, numero',
  select: 'SELECT x.*, a.designacao AS ano FROM periodos_academicos x JOIN anos_lectivos a ON a.id=x.ano_lectivo_id',
  esquema: z.object({ ano_lectivo_id: id, numero: inteiro(1, 3), data_inicio: data, data_fim: data }),
}));
r.use('/cursos', crud({
  tabela: 'cursos', ver, editar, eliminar: true, ordem: 'nome', pesquisa: ['nome', 'codigo'],
  esquema: z.object({ codigo: texto(10), nome: texto(), activo }),
}));
r.use('/classes', crud({
  tabela: 'classes', ver: [...ver, 'matriculas:ver', 'financeiro:ver'], editar, eliminar: true, ordem: 'nivel, nome', pesquisa: ['x.nome'],
  select: 'SELECT x.*, c.nome AS curso FROM classes x LEFT JOIN cursos c ON c.id=x.curso_id',
  esquema: z.object({
    nome: texto(60), nivel: inteiro(0, 13), curso_id: idOpc, activo,
    ciclo: z.enum(['pre', 'primario1', 'primario2', 'primario3', 'secundario1', 'secundario2']),
  }),
}));
r.use('/turnos', crud({
  tabela: 'turnos', ver, editar, eliminar: true, ordem: 'hora_inicio',
  esquema: z.object({ nome: texto(30), hora_inicio: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'use HH:MM'), duracao_tempo: inteiro(20, 120).optional(), intervalo_minutos: inteiro(0, 60).optional() }),
}));
r.use('/salas', crud({
  tabela: 'salas', ver, editar, eliminar: true, ordem: 'nome', pesquisa: ['x.nome'],
  select: `SELECT x.*, (SELECT string_agg(t.codigo || ' (' || tu.nome || ')', ', ') FROM turmas t JOIN turnos tu ON tu.id=t.turno_id
             JOIN anos_lectivos a ON a.id=t.ano_lectivo_id AND a.estado='actual' WHERE t.sala_id=x.id) AS ocupacao FROM salas x`,
  esquema: z.object({ nome: texto(40), capacidade: inteiro(1, 500), activo }),
}));
r.use('/disciplinas', crud({
  tabela: 'disciplinas', ver, editar, eliminar: true, ordem: 'nome', pesquisa: ['nome', 'codigo'],
  esquema: z.object({ codigo: texto(10).toUpperCase(), nome: texto(80), activo }),
}));
r.use('/plano', crud({
  tabela: 'classe_disciplinas', ver, editar, eliminar: true, filtros: { classe: 'x.classe_id' }, ordem: 'classe, disciplina',
  select: `SELECT x.*, c.nome AS classe, d.nome AS disciplina FROM classe_disciplinas x
             JOIN classes c ON c.id=x.classe_id JOIN disciplinas d ON d.id=x.disciplina_id`,
  esquema: z.object({ classe_id: id, disciplina_id: id, tempos_semanais: inteiro(1, 12), especifica: z.boolean().optional() }),
}));
r.use('/turmas', crud({
  tabela: 'turmas', ver: [...ver, 'matriculas:ver', 'financeiro:ver'], editar, eliminar: true, ordem: 'ano DESC, codigo',
  pesquisa: ['x.codigo'], filtros: { ano: 'x.ano_lectivo_id', classe: 'x.classe_id' },
  select: `SELECT x.*, a.designacao AS ano, c.nome AS classe, tu.nome AS turno, s.nome AS sala, f.nome AS director,
             (SELECT count(*) FROM matriculas m WHERE m.turma_id=x.id AND m.estado IN ('pendente','confirmada','condicional')) AS ocupadas
           FROM turmas x JOIN anos_lectivos a ON a.id=x.ano_lectivo_id JOIN classes c ON c.id=x.classe_id
             JOIN turnos tu ON tu.id=x.turno_id LEFT JOIN salas s ON s.id=x.sala_id
             LEFT JOIN professores p ON p.id=x.director_id LEFT JOIN funcionarios f ON f.id=p.funcionario_id`,
  escopo: (req, n) => (soProfessor(req.u) ? { sql: `x.id IN ${turmasDoProfessor(n)}`, valor: req.u.professorId } : null),
  esquema: z.object({
    codigo: texto(20), ano_lectivo_id: id, classe_id: id, turno_id: id, sala_id: idOpc, director_id: idOpc,
    capacidade: inteiro(1, 200), estado: z.enum(['activa', 'inactiva']).optional(),
  }),
}));
r.get('/turmas/:id/alunos', exigir('alunos:ver'), async (req, res) => {
  const n = id.parse(req.params.id);
  if (soProfessor(req.u)) {
    const ok = await um(`SELECT 1 WHERE $2 IN ${turmasDoProfessor(1)}`, [req.u.professorId, n]);
    if (!ok) throw new Erro(403, 'Não lecciona nesta turma.');
  }
  res.json(await q(
    `SELECT m.id AS matricula_id, e.id AS estudante_id, e.numero_processo, e.nome, e.sexo, m.estado
       FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id
      WHERE m.turma_id=$1 AND m.estado IN ('pendente','confirmada','condicional') ORDER BY e.nome`, [n]));
});
r.use('/atribuicoes', crud({
  tabela: 'atribuicoes', ver, editar, eliminar: true, ordem: 'turma, disciplina',
  filtros: { turma: 'x.turma_id', professor: 'x.professor_id', ano: 't.ano_lectivo_id' },
  select: `SELECT x.*, t.codigo AS turma, t.ano_lectivo_id, d.nome AS disciplina, f.nome AS professor
             FROM atribuicoes x JOIN turmas t ON t.id=x.turma_id JOIN disciplinas d ON d.id=x.disciplina_id
             JOIN professores p ON p.id=x.professor_id JOIN funcionarios f ON f.id=p.funcionario_id`,
  escopo: (req, n) => (soProfessor(req.u) ? { sql: `x.professor_id = $${n}`, valor: req.u.professorId } : null),
  esquema: z.object({ turma_id: id, disciplina_id: id, professor_id: id }),
  antes: async (d, _req, c, n) => {
    if (n && d.turma_id === undefined && d.disciplina_id === undefined) return;
    const atual = n ? await um('SELECT * FROM atribuicoes WHERE id=$1', [n], c) : {};
    const v: any = { ...atual, ...d };
    const ok = await um('SELECT 1 FROM classe_disciplinas cd JOIN turmas t ON t.classe_id=cd.classe_id WHERE t.id=$1 AND cd.disciplina_id=$2', [v.turma_id, v.disciplina_id], c);
    if (!ok) throw new Erro(409, 'A disciplina não faz parte do plano curricular da classe desta turma.');
  },
}));
export default r;
