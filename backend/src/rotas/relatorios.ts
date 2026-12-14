import { Router } from 'express';
import { z } from 'zod';
import { exigir, pode } from '../auth.js';
import { id } from '../crud.js';
import { pool, q } from '../db.js';
import { naoEncontrado, proibido } from '../erros.js';
import { calcularTurma } from '../servicos/avaliacao.js';
import { responderTabela } from '../servicos/tabela.js';

interface Relatorio { titulo: string; perm: string; colunas: string[]; sql: string }
const ACT = `('pendente','confirmada','condicional')`;
// Parâmetros: $1 = ano lectivo, $2 = data inicial, $3 = data final (todos opcionais).
const ANO = `($1::int IS NULL OR a.id=$1)`;
const DATAS = (c: string) => `($2::date IS NULL OR ${c} >= $2) AND ($3::date IS NULL OR ${c} <= $3)`;

const RELATORIOS: Record<string, Relatorio> = {
  alunos_por_turma: { titulo: 'Alunos por classe e turma', perm: 'relatorios:ver', colunas: ['Ano', 'Classe', 'Turma', 'Masculino', 'Feminino', 'Total', 'Capacidade'],
    sql: `SELECT a.designacao, c.nome, t.codigo, count(e.id) FILTER (WHERE e.sexo='M'), count(e.id) FILTER (WHERE e.sexo='F'), count(e.id), t.capacidade
            FROM turmas t JOIN anos_lectivos a ON a.id=t.ano_lectivo_id JOIN classes c ON c.id=t.classe_id
            LEFT JOIN matriculas m ON m.turma_id=t.id AND m.estado IN ${ACT} LEFT JOIN estudantes e ON e.id=m.estudante_id
           WHERE ${ANO} GROUP BY a.id, c.id, t.id ORDER BY a.designacao, c.nivel, t.codigo` },
  matriculas: { titulo: 'Matrículas e confirmações', perm: 'relatorios:ver', colunas: ['Data', 'Processo', 'Aluno', 'Ano', 'Classe', 'Tipo', 'Estado'],
    sql: `SELECT m.data, e.numero_processo, e.nome, a.designacao, c.nome, m.tipo, m.estado FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id
            JOIN anos_lectivos a ON a.id=m.ano_lectivo_id JOIN classes c ON c.id=m.classe_id WHERE ${ANO} AND ${DATAS('m.data')} ORDER BY m.data, e.nome` },
  transferencias: { titulo: 'Transferências, mudanças de turma e desistências', perm: 'relatorios:ver', colunas: ['Data', 'Aluno', 'Tipo', 'Escola', 'Motivo'],
    sql: `SELECT x.data, e.nome, x.tipo, x.escola_externa, x.motivo FROM transferencias x JOIN estudantes e ON e.id=x.estudante_id
            LEFT JOIN matriculas m ON m.id=x.matricula_id LEFT JOIN anos_lectivos a ON a.id=m.ano_lectivo_id WHERE ${ANO} AND ${DATAS('x.data')} ORDER BY x.data` },
  funcionarios: { titulo: 'Funcionários', perm: 'relatorios:ver', colunas: ['Número', 'Nome', 'Cargo', 'Departamento', 'Estado'],
    sql: `SELECT f.numero, f.nome, c.nome, d.nome, f.estado FROM funcionarios f LEFT JOIN cargos c ON c.id=f.cargo_id LEFT JOIN departamentos d ON d.id=f.departamento_id
           WHERE $1::int IS NOT DISTINCT FROM $1 AND ${DATAS('coalesce(f.data_admissao, current_date)')} ORDER BY f.nome` },
  assiduidade: { titulo: 'Assiduidade por turma e disciplina', perm: 'relatorios:ver', colunas: ['Turma', 'Disciplina', 'Registos', 'Faltas', 'Justificadas', 'Presença %'],
    sql: `SELECT t.codigo, d.nome, count(*), count(*) FILTER (WHERE p.estado='falta'), count(*) FILTER (WHERE p.estado='justificada'),
                 round(100.0 * count(*) FILTER (WHERE p.estado IN ('presente','atraso')) / count(*), 1)
            FROM presencas p JOIN aulas au ON au.id=p.aula_id JOIN atribuicoes x ON x.id=au.atribuicao_id JOIN turmas t ON t.id=x.turma_id
            JOIN anos_lectivos a ON a.id=t.ano_lectivo_id JOIN disciplinas d ON d.id=x.disciplina_id
           WHERE ${ANO} AND ${DATAS('au.data')} GROUP BY t.codigo, d.nome ORDER BY 1,2` },
  receitas: { titulo: 'Receitas', perm: 'financeiro:ver', colunas: ['Data', 'Tipo', 'Forma', 'Recibos', 'Valor'],
    sql: `SELECT data, tipo, metodo, count(*), sum(valor) FROM movimentos_financeiros WHERE NOT anulado AND $1::int IS NOT DISTINCT FROM $1 AND ${DATAS('data')}
           GROUP BY 1,2,3 ORDER BY 1,2,3` },
  movimentos: { titulo: 'Movimentos financeiros', perm: 'financeiro:ver', colunas: ['Data', 'Recibo', 'Aluno', 'Tipo', 'Referência', 'Forma', 'Valor', 'Anulado'],
    sql: `SELECT data, recibo_numero, aluno, tipo, referencia, metodo, valor, CASE WHEN anulado THEN 'Sim' ELSE '' END FROM movimentos_financeiros
           WHERE $1::int IS NOT DISTINCT FROM $1 AND ${DATAS('data')} ORDER BY id` },
  dividas: { titulo: 'Valores pendentes', perm: 'financeiro:ver', colunas: ['Processo', 'Aluno', 'Tipo', 'Referência', 'Vencimento', 'Em dívida'],
    sql: `SELECT e.numero_processo, e.nome, t.nome, c.referencia, c.vencimento,
                 c.valor - c.desconto - coalesce((SELECT sum(valor) FROM pagamentos p WHERE p.cobranca_id=c.id AND NOT anulado), 0)
            FROM cobrancas c JOIN estudantes e ON e.id=c.estudante_id JOIN tipos_cobranca t ON t.id=c.tipo_cobranca_id JOIN anos_lectivos a ON a.id=c.ano_lectivo_id
           WHERE c.estado IN ('pendente','parcial') AND ${ANO} AND ${DATAS('c.vencimento')} ORDER BY e.nome, c.vencimento` },
};

const r = Router();
r.get('/', exigir('relatorios:ver', 'financeiro:ver'), (req, res) => {
  const lista = Object.entries(RELATORIOS).filter(([, x]) => pode(req.u, x.perm)).map(([codigo, x]) => ({ codigo, titulo: x.titulo }));
  if (pode(req.u, 'relatorios:ver')) lista.push({ codigo: 'aproveitamento', titulo: 'Aproveitamento por turma, disciplina e trimestre' });
  res.json(lista);
});

r.get('/aproveitamento', exigir('relatorios:ver'), async (req, res) => {
  const ano = req.query.ano ? id.parse(req.query.ano) : null;
  const turmas = await q(`SELECT t.id FROM turmas t JOIN anos_lectivos a ON a.id=t.ano_lectivo_id WHERE ($1::int IS NULL AND a.estado='actual') OR a.id=$1 ORDER BY t.codigo`, [ano]);
  const linhas: unknown[][] = [];
  for (const { id: turmaId } of turmas) {
    const calc = await calcularTurma(pool, turmaId);
    if (calc.regras.qualitativa) continue;
    for (const d of calc.disciplinas) {
      for (let t = 0; t < 3; t++) {
        const notas = calc.alunos.map((a) => a.disciplinas[d.id].trimestres[t]).filter((v): v is number => v !== null);
        if (!notas.length) continue;
        const aprovados = notas.filter((v) => v >= calc.regras.aprovacao).length;
        linhas.push([calc.turma.codigo, d.nome, t + 1, notas.length, Math.round((notas.reduce((x, y) => x + y, 0) / notas.length) * 10) / 10,
          aprovados, notas.length - aprovados, Math.round((100 * aprovados) / notas.length)]);
      }
    }
  }
  await responderTabela(res, req.query.formato, 'Aproveitamento escolar',
    ['Turma', 'Disciplina', 'Trimestre', 'Avaliados', 'Média', 'Positivas', 'Negativas', 'Positivas %'].map((t, i) => ({ t, w: i === 1 ? 3 : 1, a: i > 1 ? 'c' as const : undefined })), linhas);
});

r.get('/:codigo', async (req, res) => {
  const x = RELATORIOS[req.params.codigo as string];
  if (!x) throw naoEncontrado();
  if (!pode(req.u, x.perm)) throw proibido();
  const opc = z.union([z.literal(''), z.iso.date()]).optional();
  const p = [req.query.ano ? id.parse(req.query.ano) : null, opc.parse(req.query.de) || null, opc.parse(req.query.ate) || null];
  const linhas = (await pool.query({ text: x.sql, values: p.slice(0, Math.max(...[...x.sql.matchAll(/\$(\d)/g)].map((m) => Number(m[1])))), rowMode: 'array' })).rows;
  await responderTabela(res, req.query.formato, x.titulo, x.colunas.map((t) => ({ t, w: ['Nome', 'Aluno', 'Motivo'].includes(t) ? 3 : 1.2 })), linhas);
});
export default r;
