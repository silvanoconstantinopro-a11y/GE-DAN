import { Router } from 'express';
import { z } from 'zod';
import { exigir, pode, type Utilizador } from '../auth.js';
import { id, idOpc, texto } from '../crud.js';
import { q, tx, um } from '../db.js';
import { Erro } from '../erros.js';

const r = Router();

/** Comunicados visíveis para o utilizador, conforme o público. */
export function comunicadosPara(u: Utilizador) {
  const publicos = ['todos'];
  if (u.perfis.includes('professor')) publicos.push('professores', 'funcionarios');
  if (u.perfis.includes('aluno')) publicos.push('alunos');
  if (u.perfis.includes('encarregado')) publicos.push('encarregados');
  if (u.perfis.some((p) => !['aluno', 'encarregado'].includes(p))) publicos.push('funcionarios');
  return q(
    `SELECT c.id, c.titulo, c.conteudo, c.publico, c.criado_em, t.codigo AS turma, c.activo FROM comunicados c LEFT JOIN turmas t ON t.id=c.turma_id
      WHERE ($3 OR (c.activo AND (c.publico = ANY($1) OR (c.publico='turma' AND c.turma_id IN (
         SELECT m.turma_id FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id LEFT JOIN estudante_encarregados ee ON ee.estudante_id=e.id
           LEFT JOIN encarregados en ON en.id=ee.encarregado_id WHERE e.usuario_id=$2 OR en.usuario_id=$2
         UNION SELECT a.turma_id FROM atribuicoes a JOIN professores p ON p.id=a.professor_id JOIN funcionarios f ON f.id=p.funcionario_id WHERE f.usuario_id=$2)))))
      ORDER BY c.id DESC LIMIT 100`, [publicos, u.id, pode(u, 'comunicados:editar')]);
}

r.get('/comunicados', async (req, res) => { res.json(await comunicadosPara(req.u)); });
r.post('/comunicados', exigir('comunicados:editar'), async (req, res) => {
  const b = z.object({ titulo: texto(150), conteudo: texto(5000), publico: z.enum(['todos', 'professores', 'alunos', 'encarregados', 'funcionarios', 'turma']), turma_id: idOpc }).parse(req.body);
  if (b.publico === 'turma' && !b.turma_id) throw new Erro(400, 'Escolha a turma.');
  const novo = await tx(req.u.id, (c) => um('INSERT INTO comunicados (titulo,conteudo,publico,turma_id,publicado_por) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [b.titulo, b.conteudo, b.publico, b.publico === 'turma' ? b.turma_id : null, req.u.id], c));
  res.status(201).json(novo);
});
r.post('/comunicados/:id/arquivar', exigir('comunicados:editar'), async (req, res) => {
  await tx(req.u.id, (c) => c.query('UPDATE comunicados SET activo=false WHERE id=$1', [id.parse(req.params.id)]));
  res.json({ ok: true });
});

r.get('/notificacoes', async (req, res) => {
  res.json(await q('SELECT id, titulo, mensagem, lida, criada_em FROM notificacoes WHERE usuario_id=$1 ORDER BY id DESC LIMIT 100', [req.u.id]));
});
r.post('/notificacoes/lidas', async (req, res) => {
  await q('UPDATE notificacoes SET lida=true WHERE usuario_id=$1 AND NOT lida', [req.u.id]);
  res.json({ ok: true });
});
export default r;
