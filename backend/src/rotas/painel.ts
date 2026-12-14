import { Router } from 'express';
import { pode, soProfessor } from '../auth.js';
import { q, um } from '../db.js';

const r = Router();
r.get('/', async (req, res) => {
  const cartoes: { titulo: string; valor: number | string; ligacao: string }[] = [];
  const contar = async (titulo: string, ligacao: string, sql: string, p: unknown[] = []) =>
    cartoes.push({ titulo, ligacao, valor: (await um(sql, p))!.n });
  const ano = await um(`SELECT id, designacao FROM anos_lectivos WHERE estado='actual'`);
  const blocos: { titulo: string; linhas: { rotulo: string; valor: number }[] }[] = [];

  let actividade: unknown[] = [];

  if (soProfessor(req.u)) {
    await contar('Turmas/disciplinas', '/avaliacao', `SELECT count(*) AS n FROM atribuicoes a JOIN turmas t ON t.id=a.turma_id WHERE a.professor_id=$1 AND t.ano_lectivo_id=$2`, [req.u.professorId, ano?.id ?? 0]);
    await contar('Pautas devolvidas', '/avaliacao', `SELECT count(*) AS n FROM pautas p JOIN atribuicoes a ON a.turma_id=p.turma_id AND a.disciplina_id=p.disciplina_id WHERE a.professor_id=$1 AND p.estado='rascunho' AND p.observacoes IS NOT NULL`, [req.u.professorId]);
  } else {
    if (pode(req.u, 'alunos:ver')) await contar('Alunos activos', '/alunos', `SELECT count(*) AS n FROM estudantes WHERE estado='activo'`);
    if (pode(req.u, 'matriculas:ver')) {
      await contar('Matrículas pendentes', '/matriculas', `SELECT count(*) AS n FROM matriculas WHERE ano_lectivo_id=$1 AND estado IN ('pendente','condicional')`, [ano?.id ?? 0]);
      blocos.push({ titulo: 'Alunos matriculados por classe', linhas: await q(
        `SELECT c.nome AS rotulo, count(*) AS valor FROM matriculas m JOIN classes c ON c.id=m.classe_id
          WHERE m.ano_lectivo_id=$1 AND m.estado IN ('pendente','confirmada','condicional') GROUP BY c.id ORDER BY c.nivel, c.nome`, [ano?.id ?? 0]) as any });
    }
    if (pode(req.u, 'estrutura:ver')) await contar('Turmas', '/turmas', `SELECT count(*) AS n FROM turmas WHERE ano_lectivo_id=$1`, [ano?.id ?? 0]);
    if (pode(req.u, 'pessoal:ver')) await contar('Professores', '/pessoal', `SELECT count(*) AS n FROM professores p JOIN funcionarios f ON f.id=p.funcionario_id WHERE f.estado='activo'`);
    if (pode(req.u, 'notas:validar')) await contar('Pautas por verificar', '/avaliacao', `SELECT count(*) AS n FROM pautas WHERE estado='submetida'`);
    if (pode(req.u, 'pautas:validar')) await contar('Pautas por validar', '/avaliacao', `SELECT count(*) AS n FROM pautas WHERE estado IN ('verificada','validada')`);
    if (pode(req.u, 'documentos:validar')) await contar('Documentos por validar', '/documentos', `SELECT count(*) AS n FROM documentos_emitidos WHERE estado='pendente'`);
    if (pode(req.u, 'financeiro:ver')) {
      await contar('Cobranças em dívida', '/financeiro', `SELECT count(*) AS n FROM cobrancas WHERE estado IN ('pendente','parcial')`);
      await contar('Recebido este mês (Kz)', '/financeiro', `SELECT coalesce(sum(valor),0) AS n FROM pagamentos WHERE NOT anulado AND data >= date_trunc('month', current_date)`);
    }
    if (pode(req.u, 'estrutura:ver')) {
      await contar('Classes', '/estrutura', `SELECT count(*) AS n FROM classes WHERE activo`);
      await contar('Disciplinas', '/estrutura', `SELECT count(*) AS n FROM disciplinas WHERE activo`);
    }
    if (pode(req.u, 'matriculas:ver')) await contar('Matrículas do ano', '/matriculas', `SELECT count(*) AS n FROM matriculas WHERE ano_lectivo_id=$1 AND estado<>'anulada'`, [ano?.id ?? 0]);
    if (pode(req.u, 'pessoal:ver')) await contar('Funcionários activos', '/pessoal', `SELECT count(*) AS n FROM funcionarios WHERE estado='activo'`);
    if (pode(req.u, 'pautas:ver')) blocos.push({ titulo: 'Resultados finais do ano', linhas: await q(
      `SELECT f.situacao AS rotulo, count(*) AS valor FROM resultados_finais f JOIN matriculas m ON m.id=f.matricula_id
        WHERE m.ano_lectivo_id=$1 GROUP BY f.situacao ORDER BY 2 DESC`, [ano?.id ?? 0]) as any });
    if (pode(req.u, 'presencas:ver')) blocos.push({ titulo: 'Assiduidade do ano', linhas: await q(
      `SELECT CASE p.estado WHEN 'presente' THEN 'Presenças' WHEN 'atraso' THEN 'Atrasos' WHEN 'falta' THEN 'Faltas' ELSE 'Faltas justificadas' END AS rotulo,
              count(*) AS valor FROM presencas p JOIN matriculas m ON m.id=p.matricula_id
        WHERE m.ano_lectivo_id=$1 GROUP BY p.estado ORDER BY 2 DESC`, [ano?.id ?? 0]) as any });
    if (pode(req.u, 'auditoria:ver')) actividade = await q(
      `SELECT a.id, a.criado_em, u.nome AS utilizador, a.acao, a.entidade FROM logs_actividades a LEFT JOIN usuarios u ON u.id=a.usuario_id
        ORDER BY a.id DESC LIMIT 8`);
    if (pode(req.u, 'usuarios:ver')) await contar('Utilizadores activos', '/utilizadores', `SELECT count(*) AS n FROM usuarios WHERE activo`);
  }
  res.json({ ano: ano?.designacao ?? null, cartoes, blocos, actividade });
});
export default r;
