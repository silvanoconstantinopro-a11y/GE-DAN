import { q, um, type Db } from '../db.js';
import { naoEncontrado } from '../erros.js';
import { limiteDeFaltas, mediaFinal, mediaTrimestral, regrasPadrao, situacaoFinal, type Especiais, type Regras, type Situacao } from './motor.js';

/** Regras do ano e classe; cria as predefinidas na primeira utilização. */
export async function obterRegras(db: Db, anoId: number, classeId: number): Promise<{ config: Regras; validada: boolean }> {
  const ler = () => um<{ config: Regras; validada: boolean }>('SELECT config, validada FROM regras_avaliacao WHERE ano_lectivo_id=$1 AND classe_id=$2', [anoId, classeId], db);
  const r = await ler();
  if (r) return r;
  const c = await um('SELECT nivel FROM classes WHERE id=$1', [classeId], db);
  if (!c) throw naoEncontrado();
  const padrao = regrasPadrao(c.nivel);
  const ano = await um('SELECT estado FROM anos_lectivos WHERE id=$1', [anoId], db);
  if (ano?.estado === 'encerrado') return { config: padrao, validada: false };
  await db.query('INSERT INTO regras_avaliacao (ano_lectivo_id, classe_id, config) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [anoId, classeId, JSON.stringify(padrao)]);
  return (await ler())!;
}

export interface ResultadoDisciplina { trimestres: (number | null)[]; mencoes: (string | null)[]; mfd: number | null; mf: number | null; mencao: string | null; exames: Especiais; faltas: number[] }
export interface ResultadoAluno {
  matricula_id: number; estudante_id: number; numero_processo: string; nome: string; sexo: string;
  disciplinas: Record<number, ResultadoDisciplina>;
  frequencia: number | null; situacao: Situacao; negativas: string[]; media: number | null;
}

export async function calcularTurma(db: Db, turmaId: number, indisciplina: number[] = []) {
  const turma = await um(
    `SELECT t.*, c.nome AS classe, a.designacao AS ano FROM turmas t JOIN classes c ON c.id=t.classe_id
       JOIN anos_lectivos a ON a.id=t.ano_lectivo_id WHERE t.id=$1`, [turmaId], db);
  if (!turma) throw naoEncontrado();
  const { config: regras, validada } = await obterRegras(db, turma.ano_lectivo_id, turma.classe_id);
  const disciplinas = await q(
    `SELECT d.id, d.codigo, d.nome, cd.especifica, cd.tempos_semanais FROM classe_disciplinas cd
       JOIN disciplinas d ON d.id=cd.disciplina_id WHERE cd.classe_id=$1 ORDER BY cd.id`, [turma.classe_id], db);
  const alunos = await q(
    `SELECT m.id AS matricula_id, e.id AS estudante_id, e.numero_processo, e.nome, e.sexo FROM matriculas m
       JOIN estudantes e ON e.id=m.estudante_id
      WHERE m.turma_id=$1 AND m.estado IN ('pendente','confirmada','condicional') ORDER BY e.nome`, [turmaId], db);
  const ids = alunos.map((a) => a.matricula_id);
  const notas = await q('SELECT * FROM notas WHERE matricula_id = ANY($1)', [ids], db);
  const exames = await q('SELECT * FROM exames_especiais WHERE matricula_id = ANY($1)', [ids], db);
  const faltas = await q(
    `SELECT p.matricula_id, at.disciplina_id, pa.numero AS trimestre, count(*) AS total,
            count(*) FILTER (WHERE p.estado='falta') AS faltas
       FROM presencas p JOIN aulas au ON au.id=p.aula_id JOIN atribuicoes at ON at.id=au.atribuicao_id
       JOIN turmas t ON t.id=at.turma_id
       LEFT JOIN periodos_academicos pa ON pa.ano_lectivo_id=t.ano_lectivo_id AND au.data BETWEEN pa.data_inicio AND pa.data_fim
      WHERE p.matricula_id = ANY($1) GROUP BY 1,2,3`, [ids], db);

  const resultados: ResultadoAluno[] = alunos.map((a: any) => {
    const porDisc: Record<number, ResultadoDisciplina> = {};
    let aulas = 0, injustificadas = 0, excedeu = false;
    for (const d of disciplinas) {
      const minhas = notas.filter((n) => n.matricula_id === a.matricula_id && n.disciplina_id === d.id);
      const doTri = (t: number) => minhas.filter((n) => n.trimestre === t);
      const trimestres = [1, 2, 3].map((t) => mediaTrimestral(Object.fromEntries(doTri(t).map((n) => [n.componente, n.valor])), regras));
      const mencoes = [1, 2, 3].map((t) => doTri(t).find((n) => n.mencao)?.mencao ?? null);
      const esp: Especiais = Object.fromEntries(exames.filter((x) => x.matricula_id === a.matricula_id && x.disciplina_id === d.id).map((x) => [x.tipo, x.valor]));
      const f = faltas.filter((x) => x.matricula_id === a.matricula_id && x.disciplina_id === d.id);
      aulas += f.reduce((s, x) => s + x.total, 0);
      injustificadas += f.reduce((s, x) => s + x.faltas, 0);
      const limite = limiteDeFaltas(d.tempos_semanais, regras);
      if (limite !== null && f.some((x) => x.trimestre && x.faltas >= limite)) excedeu = true;
      porDisc[d.id] = {
        trimestres, mencoes, ...mediaFinal(trimestres, esp, regras), mencao: mencoes[2], exames: esp,
        faltas: [1, 2, 3].map((t) => f.find((x) => x.trimestre === t)?.faltas ?? 0),
      };
    }
    const frequencia = aulas ? (aulas - injustificadas) / aulas : null;
    const s = situacaoFinal(
      disciplinas.map((d) => ({ codigo: d.codigo, especifica: d.especifica, mf: porDisc[d.id].mf, mencao: porDisc[d.id].mencao, fezRecurso: porDisc[d.id].exames.recurso !== undefined })),
      { frequencia, excedeuFaltas: excedeu, indisciplina: indisciplina.includes(a.matricula_id) }, regras);
    const finais = disciplinas.map((d) => porDisc[d.id].mf).filter((v): v is number => v !== null);
    const media = finais.length && finais.length === disciplinas.length ? Math.round((finais.reduce((x, y) => x + y, 0) / finais.length) * 10) / 10 : null;
    return { ...a, disciplinas: porDisc, frequencia, ...s, media };
  });
  return { turma, regras, regrasValidadas: validada, disciplinas, alunos: resultados };
}

export async function gravarResultado(db: Db, a: ResultadoAluno, disciplinas: any[]) {
  const detalhe = {
    negativas: a.negativas, frequencia: a.frequencia,
    disciplinas: disciplinas.map((d) => ({ id: d.id, codigo: d.codigo, nome: d.nome, mf: a.disciplinas[d.id].mf, mencao: a.disciplinas[d.id].mencao, trimestres: a.disciplinas[d.id].trimestres })),
  };
  await db.query(
    `INSERT INTO resultados_finais (matricula_id, situacao, media, detalhe) VALUES ($1,$2,$3,$4)
     ON CONFLICT (matricula_id) DO UPDATE SET situacao=$2, media=$3, detalhe=$4, calculado_em=now()`,
    [a.matricula_id, a.situacao, a.media, JSON.stringify(detalhe)]);
}

export async function notificarAluno(db: Db, estudanteId: number, titulo: string, mensagem: string) {
  await db.query(
    `INSERT INTO notificacoes (usuario_id, titulo, mensagem)
     SELECT u.id, $2, $3 FROM (
       SELECT usuario_id AS id FROM estudantes WHERE id=$1 AND usuario_id IS NOT NULL
       UNION SELECT en.usuario_id FROM estudante_encarregados ee JOIN encarregados en ON en.id=ee.encarregado_id
              WHERE ee.estudante_id=$1 AND en.usuario_id IS NOT NULL) u
     WHERE NOT EXISTS (SELECT 1 FROM notificacoes n WHERE n.usuario_id=u.id AND n.titulo=$2 AND n.mensagem=$3)`,
    [estudanteId, titulo, mensagem]);
}
