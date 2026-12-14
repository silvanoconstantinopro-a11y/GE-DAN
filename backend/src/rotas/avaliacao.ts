import { Router, type Request } from 'express';
import { z } from 'zod';
import { exigir, pode, soProfessor, turmasDoProfessor } from '../auth.js';
import { id, textoOpc, texto } from '../crud.js';
import { pool, q, tx, um, type Db } from '../db.js';
import { Erro, naoEncontrado, proibido } from '../erros.js';
import { calcularTurma, gravarResultado, notificarAluno, obterRegras, type ResultadoAluno } from '../servicos/avaliacao.js';
import { enviar, lerFicheiro } from '../servicos/ficheiros.js';
import { mediaTrimestral, ROTULOS, type Regras } from '../servicos/motor.js';
import { gerarExcel, lerExcel, MIME_XLSX, responderTabela } from '../servicos/tabela.js';

const r = Router();
const tri = z.coerce.number().int().min(1).max(3);
const nota = z.object({
  matricula_id: id, componente: z.string().max(10),
  valor: z.number().min(0).max(20).nullable().optional(),
  mencao: z.enum(['Excelente', 'Bom', 'Suficiente', 'Insuficiente']).nullable().optional(),
  observacao: textoOpc(1000),
});

async function atribuicao(req: Request, atrId: number, db: Db = pool) {
  const a = await um(
    `SELECT a.*, t.codigo AS turma, t.ano_lectivo_id, t.classe_id, c.nome AS classe, d.nome AS disciplina, d.codigo AS sigla,
            an.designacao AS ano, f.nome AS professor
       FROM atribuicoes a JOIN turmas t ON t.id=a.turma_id JOIN classes c ON c.id=t.classe_id JOIN disciplinas d ON d.id=a.disciplina_id
       JOIN anos_lectivos an ON an.id=t.ano_lectivo_id JOIN professores p ON p.id=a.professor_id JOIN funcionarios f ON f.id=p.funcionario_id
      WHERE a.id=$1`, [atrId], db);
  if (!a) throw naoEncontrado();
  if (soProfessor(req.u) && a.professor_id !== req.u.professorId) throw proibido('Esta turma/disciplina não lhe está atribuída.');
  return a;
}

async function obterPauta(db: Db, turmaId: number, discId: number, t: number) {
  await db.query('INSERT INTO pautas (turma_id,disciplina_id,trimestre) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [turmaId, discId, t]);
  return (await um('SELECT * FROM pautas WHERE turma_id=$1 AND disciplina_id=$2 AND trimestre=$3 FOR UPDATE', [turmaId, discId, t], db))!;
}

async function grelha(db: Db, a: any, t: number) {
  const { config: regras, validada } = await obterRegras(db, a.ano_lectivo_id, a.classe_id);
  const linhas = await q(
    `SELECT m.id AS matricula_id, e.numero_processo, e.nome,
            coalesce(json_agg(n.*) FILTER (WHERE n.id IS NOT NULL), '[]') AS notas
       FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id
       LEFT JOIN notas n ON n.matricula_id=m.id AND n.disciplina_id=$2 AND n.trimestre=$3
      WHERE m.turma_id=$1 AND m.estado IN ('pendente','confirmada','condicional') GROUP BY m.id, e.id ORDER BY e.nome`,
    [a.turma_id, a.disciplina_id, t], db);
  const alunos = linhas.map((l) => {
    const notas = Object.fromEntries(l.notas.map((n: any) => [n.componente, n.valor === null ? null : Number(n.valor)])) as Record<string, number | null>;
    const q0 = l.notas.find((n: any) => n.mencao);
    return { matricula_id: l.matricula_id, numero_processo: l.numero_processo, nome: l.nome, notas, mencao: q0?.mencao ?? null, observacao: q0?.observacao ?? null, mt: mediaTrimestral(notas, regras) };
  });
  const pauta = (await um('SELECT * FROM pautas WHERE turma_id=$1 AND disciplina_id=$2 AND trimestre=$3', [a.turma_id, a.disciplina_id, t], db)) ?? { estado: 'rascunho', versao: 1 };
  return { atribuicao: a, trimestre: t, regras, regrasValidadas: validada, pauta, alunos };
}

r.get('/atribuicoes', exigir('notas:ver'), async (req, res) => {
  const p: unknown[] = [];
  let cond = `an.estado='actual'`;
  if (req.query.ano) { p.push(req.query.ano); cond = `an.id=$${p.length}`; }
  if (soProfessor(req.u)) { p.push(req.u.professorId); cond += ` AND a.professor_id=$${p.length}`; }
  res.json(await q(
    `SELECT a.id, a.turma_id, a.disciplina_id, t.codigo AS turma, c.nome AS classe, d.nome AS disciplina, f.nome AS professor,
            (SELECT coalesce(json_object_agg(trimestre, estado), '{}') FROM pautas pa WHERE pa.turma_id=a.turma_id AND pa.disciplina_id=a.disciplina_id) AS pautas
       FROM atribuicoes a JOIN turmas t ON t.id=a.turma_id JOIN classes c ON c.id=t.classe_id JOIN disciplinas d ON d.id=a.disciplina_id
       JOIN anos_lectivos an ON an.id=t.ano_lectivo_id JOIN professores p ON p.id=a.professor_id JOIN funcionarios f ON f.id=p.funcionario_id
      WHERE ${cond} ORDER BY t.codigo, d.nome`, p));
});

r.get('/grelha', exigir('notas:ver'), async (req, res) => {
  const a = await atribuicao(req, id.parse(req.query.atribuicao));
  res.json(await grelha(pool, a, tri.parse(req.query.trimestre)));
});

async function gravarNotas(req: Request, atrId: number, t: number, notas: z.infer<typeof nota>[]) {
  await tx(req.u.id, async (c) => {
    const a = await atribuicao(req, atrId, c);
    const { config: regras } = await obterRegras(c, a.ano_lectivo_id, a.classe_id);
    const pauta = await obterPauta(c, a.turma_id, a.disciplina_id, t);
    if (pauta.estado !== 'rascunho') throw new Erro(409, `A pauta está ${pauta.estado}; já não aceita lançamentos.`);
    const daTurma = new Set((await q(`SELECT id FROM matriculas WHERE turma_id=$1 AND estado IN ('pendente','confirmada','condicional')`, [a.turma_id], c)).map((x) => x.id));
    for (const n of notas) {
      if (!daTurma.has(n.matricula_id)) throw new Erro(400, 'Há um aluno que não pertence a esta turma.');
      if (!regras.componentes.some((x) => x.codigo === n.componente)) throw new Erro(400, `Componente desconhecida: ${n.componente}.`);
      const chave = [n.matricula_id, a.disciplina_id, t, n.componente];
      if ((n.valor === null || n.valor === undefined) && !n.mencao) {
        await c.query('DELETE FROM notas WHERE matricula_id=$1 AND disciplina_id=$2 AND trimestre=$3 AND componente=$4', chave);
      } else {
        await c.query(
          `INSERT INTO notas (matricula_id,disciplina_id,trimestre,componente,valor,mencao,observacao,lancada_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (matricula_id,disciplina_id,trimestre,componente) DO UPDATE SET valor=$5, mencao=$6, observacao=$7, lancada_por=$8`,
          [...chave, regras.qualitativa ? null : n.valor, regras.qualitativa ? n.mencao : null, n.observacao ?? null, req.u.id]);
      }
    }
  });
}

r.put('/grelha', exigir('notas:editar'), async (req, res) => {
  const b = z.object({ atribuicao_id: id, trimestre: tri, notas: z.array(nota).max(2000) }).parse(req.body);
  await gravarNotas(req, b.atribuicao_id, b.trimestre, b.notas);
  res.json({ ok: true });
});

// ---------- mini-pauta em Excel/PDF e importação (RF-18) ----------
r.get('/mini-pauta', exigir('notas:ver'), async (req, res) => {
  const a = await atribuicao(req, id.parse(req.query.atribuicao));
  const g = await grelha(pool, a, tri.parse(req.query.trimestre));
  const comps = g.regras.componentes.map((c) => c.codigo);
  const titulo = `Mini-pauta ${a.sigla} ${a.turma} T${g.trimestre}`;
  const colunas = ['N.º Processo', 'Nome', ...(g.regras.qualitativa ? ['Menção', 'Observação'] : [...comps, 'MT'])];
  const linhas = g.alunos.map((x) => [x.numero_processo, x.nome, ...(g.regras.qualitativa ? [x.mencao, x.observacao] : [...comps.map((c) => x.notas[c] ?? null), x.mt])]);
  if (req.query.formato === 'xlsx') return enviar(res, await gerarExcel(titulo, colunas, linhas), MIME_XLSX, `${titulo}.xlsx`);
  await responderTabela(res, req.query.formato, titulo, colunas.map((t, i) => ({ t, w: i === 1 ? 4 : i === 0 ? 1.5 : 1, a: i > 1 ? 'c' : undefined })), linhas, {
    subtitulo: `${a.classe} · ${a.disciplina} · Ano lectivo ${a.ano} · Professor(a): ${a.professor}`,
    destaque: (v, _l, c) => c > 1 && typeof v === 'number' && v < g.regras.aprovacao,
    assinaturas: ['O(A) Professor(a)', 'O Subdirector Pedagógico'],
  });
});

r.post('/grelha/importar', exigir('notas:editar'), async (req, res) => {
  const b = z.object({ atribuicao_id: id, trimestre: tri, nome: z.string(), conteudo: z.string() }).parse(req.body);
  const a = await atribuicao(req, b.atribuicao_id);
  const g = await grelha(pool, a, b.trimestre);
  const { buf } = lerFicheiro(b.conteudo, b.nome, 1024 * 1024, [MIME_XLSX]);
  const notas: z.infer<typeof nota>[] = [];
  const erros: string[] = [];
  for (const [i, l] of (await lerExcel(buf)).entries()) {
    const num = String(l['N.º Processo'] ?? '').trim().toUpperCase();
    if (!num) continue;
    const al = g.alunos.find((x) => x.numero_processo === num);
    if (!al) { erros.push(`Linha ${i + 2}: ${num} não pertence a esta turma.`); continue; }
    for (const c of g.regras.componentes) {
      const bruto = g.regras.qualitativa ? l['Menção'] : l[c.codigo];
      if (bruto === null || bruto === undefined || bruto === '') continue;
      const item = nota.safeParse(g.regras.qualitativa
        ? { matricula_id: al.matricula_id, componente: c.codigo, mencao: bruto, observacao: String(l['Observação'] ?? '') }
        : { matricula_id: al.matricula_id, componente: c.codigo, valor: Number(String(bruto).replace(',', '.')) });
      const v = item.success ? item.data.valor : undefined;
      if (!item.success || (typeof v === 'number' && (v < g.regras.escala.min || v > g.regras.escala.max))) erros.push(`Linha ${i + 2}: valor inválido em ${c.codigo}.`);
      else notas.push(item.data);
    }
  }
  // Com erros, nada é gravado: o professor corrige o ficheiro e volta a importar.
  if (erros.length) throw new Erro(400, erros.slice(0, 8).join(' '), 'IMPORTACAO', erros);
  await gravarNotas(req, b.atribuicao_id, b.trimestre, notas);
  res.json({ importadas: notas.length });
});

// ---------- fluxo de validação (RF-21) ----------
const FLUXO = {
  submeter: { de: ['rascunho'], para: 'submetida', perms: ['notas:editar', 'notas:validar'] },
  verificar: { de: ['submetida'], para: 'verificada', perms: ['notas:validar'] },
  devolver: { de: ['submetida', 'verificada', 'validada'], para: 'rascunho', perms: ['notas:validar', 'pautas:validar'] },
  validar: { de: ['verificada'], para: 'validada', perms: ['pautas:validar'] },
  publicar: { de: ['validada'], para: 'publicada', perms: ['pautas:validar'] },
} as const;

r.post('/pautas', exigir('notas:editar', 'notas:validar', 'pautas:validar'), async (req, res) => {
  const b = z.object({ atribuicao_id: id, trimestre: tri, accao: z.enum(['submeter', 'verificar', 'devolver', 'validar', 'publicar']), observacoes: textoOpc(1000) }).parse(req.body);
  const passo = FLUXO[b.accao];
  if (!pode(req.u, ...passo.perms)) throw proibido();
  if (b.accao === 'devolver' && !b.observacoes) throw new Erro(400, 'Indique as observações para o professor.');
  await tx(req.u.id, async (c) => {
    const a = await atribuicao(req, b.atribuicao_id, c);
    const pauta = await obterPauta(c, a.turma_id, a.disciplina_id, b.trimestre);
    if (!(passo.de as readonly string[]).includes(pauta.estado)) throw new Erro(409, `Não é possível ${b.accao} uma pauta no estado "${pauta.estado}".`);
    const g = await grelha(c, a, b.trimestre);
    if (b.accao === 'submeter') {
      const incompletos = g.alunos.filter((x) => (g.regras.qualitativa ? !x.mencao : x.mt === null));
      if (!g.alunos.length || incompletos.length) throw new Erro(409, `Faltam notas de ${incompletos.length} aluno(s).`);
    }
    await c.query(`UPDATE pautas SET estado=$2, observacoes=$3, publicada_em=CASE WHEN $2='publicada' THEN now() ELSE publicada_em END WHERE id=$1`,
      [pauta.id, passo.para, b.observacoes ?? null]);
    await c.query('INSERT INTO pauta_historico (pauta_id,accao,estado,observacoes,usuario_id,instantaneo) VALUES ($1,$2,$3,$4,$5,$6)',
      [pauta.id, b.accao, passo.para, b.observacoes ?? null, req.u.id, b.accao === 'publicar' ? JSON.stringify(g.alunos) : null]);
    if (b.accao === 'publicar') {
      const alunos = await q(`SELECT estudante_id FROM matriculas WHERE turma_id=$1 AND estado IN ('confirmada','condicional','pendente')`, [a.turma_id], c);
      for (const x of alunos) await notificarAluno(c, x.estudante_id, 'Notas publicadas', `${a.disciplina}: ${b.trimestre}.º trimestre. Pode pedir reapreciação no prazo de 48 horas.`);
    }
  });
  res.json({ ok: true });
});

r.get('/pautas/historico', exigir('pautas:ver'), async (req, res) => {
  const a = await atribuicao(req, id.parse(req.query.atribuicao));
  res.json(await q(
    `SELECT h.accao, h.estado, h.observacoes, h.criado_em, u.nome AS utilizador, p.versao FROM pauta_historico h
       JOIN pautas p ON p.id=h.pauta_id LEFT JOIN usuarios u ON u.id=h.usuario_id
      WHERE p.turma_id=$1 AND p.disciplina_id=$2 AND p.trimestre=$3 ORDER BY h.id DESC`,
    [a.turma_id, a.disciplina_id, tri.parse(req.query.trimestre)]));
});

/** Alteração autorizada de uma pauta bloqueada: cria nova versão e guarda o valor anterior (RN-06). */
r.post('/rectificar', exigir('pautas:validar'), async (req, res) => {
  const b = z.object({ atribuicao_id: id, trimestre: tri, matricula_id: id, componente: z.string(), valor: z.number().min(0).max(20), motivo: texto(1000) }).parse(req.body);
  await tx(req.u.id, async (c) => {
    const a = await atribuicao(req, b.atribuicao_id, c);
    const pauta = await obterPauta(c, a.turma_id, a.disciplina_id, b.trimestre);
    await c.query("SELECT set_config('sige.rectificacao','on',true)");
    const chave = [b.matricula_id, a.disciplina_id, b.trimestre, b.componente];
    const antes = await um('SELECT valor FROM notas WHERE matricula_id=$1 AND disciplina_id=$2 AND trimestre=$3 AND componente=$4', chave, c);
    if (!antes) throw naoEncontrado();
    await c.query('UPDATE notas SET valor=$5, lancada_por=$6 WHERE matricula_id=$1 AND disciplina_id=$2 AND trimestre=$3 AND componente=$4', [...chave, b.valor, req.u.id]);
    await c.query('UPDATE pautas SET versao=versao+1 WHERE id=$1', [pauta.id]);
    await c.query('INSERT INTO pauta_historico (pauta_id,accao,estado,observacoes,usuario_id,instantaneo) VALUES ($1,$2,$3,$4,$5,$6)',
      [pauta.id, 'rectificar', pauta.estado, b.motivo, req.u.id, JSON.stringify({ matricula_id: b.matricula_id, componente: b.componente, antes: antes.valor, depois: b.valor })]);
    if (await um('SELECT 1 FROM resultados_finais WHERE matricula_id=$1', [b.matricula_id], c)) await refazer(c, a.turma_id, b.matricula_id);
  });
  res.json({ ok: true });
});

async function refazer(c: Db, turmaId: number, matriculaId: number) {
  const calc = await calcularTurma(c, turmaId);
  const al = calc.alunos.find((x) => x.matricula_id === matriculaId);
  if (al) await gravarResultado(c, al, calc.disciplinas);
}

// ---------- pautas da turma (RF-20) ----------
async function turmaPermitida(req: Request, turmaId: number) {
  if (soProfessor(req.u) && !(await um(`SELECT 1 WHERE $2 IN ${turmasDoProfessor(1)}`, [req.u.professorId, turmaId]))) throw proibido('Não lecciona nesta turma.');
}

r.get('/pauta', exigir('pautas:ver'), async (req, res) => {
  const turmaId = id.parse(req.query.turma), t = tri.parse(req.query.trimestre);
  await turmaPermitida(req, turmaId);
  const calc = await calcularTurma(pool, turmaId);
  const v = (a: ResultadoAluno, d: number) => (calc.regras.qualitativa ? a.disciplinas[d].mencoes[t - 1] : a.disciplinas[d].trimestres[t - 1]);
  await responderTabela(res, req.query.formato, `Pauta ${calc.turma.codigo} T${t}`,
    [{ t: 'Nome', w: 4 }, ...calc.disciplinas.map((d) => ({ t: d.codigo, a: 'c' as const }))],
    calc.alunos.map((a) => [a.nome, ...calc.disciplinas.map((d) => v(a, d.id))]),
    { subtitulo: `${calc.turma.classe} · ${t}.º Trimestre · Ano lectivo ${calc.turma.ano}`,
      destaque: (x, _l, c) => c > 0 && (x === 'Insuficiente' || (typeof x === 'number' && x < calc.regras.aprovacao)),
      assinaturas: ['O Director de Turma', 'O Subdirector Pedagógico', 'O Director'] });
});

r.get('/pauta-final', exigir('pautas:ver'), async (req, res) => {
  const turmaId = id.parse(req.query.turma);
  await turmaPermitida(req, turmaId);
  const calc = await calcularTurma(pool, turmaId);
  const gravados = await q('SELECT rf.matricula_id, rf.situacao FROM resultados_finais rf JOIN matriculas m ON m.id=rf.matricula_id WHERE m.turma_id=$1', [turmaId]);
  const situacao = (a: ResultadoAluno) => ROTULOS[(gravados.find((g) => g.matricula_id === a.matricula_id)?.situacao ?? a.situacao) as keyof typeof ROTULOS];
  if (req.query.formato === 'pdf' || req.query.formato === 'xlsx') {
    const ruins = ['Não transita', 'Retido por faltas', 'Retido por indisciplina', 'Recurso'];
    return responderTabela(res, req.query.formato, `Pauta final ${calc.turma.codigo}`,
      [{ t: 'Nome', w: 4 }, ...calc.disciplinas.map((d) => ({ t: d.codigo, a: 'c' as const })), { t: 'Média', a: 'c' }, { t: 'Situação', w: 2.5 }],
      calc.alunos.map((a) => [a.nome, ...calc.disciplinas.map((d) => (calc.regras.qualitativa ? a.disciplinas[d.id].mencao : a.disciplinas[d.id].mf)), a.media, situacao(a)]),
      { subtitulo: `${calc.turma.classe} · Ano lectivo ${calc.turma.ano}`,
        destaque: (x) => x === 'Insuficiente' || ruins.includes(x as string) || (typeof x === 'number' && x < calc.regras.aprovacao),
        assinaturas: ['O Director de Turma', 'O Subdirector Pedagógico', 'O Director'] });
  }
  res.json({ ...calc, alunos: calc.alunos.map((a) => ({ ...a, rotulo: situacao(a), fechado: gravados.some((g) => g.matricula_id === a.matricula_id) })) });
});

r.post('/pauta-final', exigir('pautas:editar', 'pautas:validar'), async (req, res) => {
  const b = z.object({ turma_id: id, indisciplina: z.array(id).default([]) }).parse(req.body);
  const total = await tx(req.u.id, async (c) => {
    const porFechar = await q(
      `SELECT d.codigo, t.n AS trimestre FROM atribuicoes a JOIN disciplinas d ON d.id=a.disciplina_id CROSS JOIN generate_series(1,3) t(n)
        WHERE a.turma_id=$1 AND NOT EXISTS (SELECT 1 FROM pautas p WHERE p.turma_id=a.turma_id AND p.disciplina_id=a.disciplina_id AND p.trimestre=t.n AND p.estado='publicada')
        ORDER BY 1,2`, [b.turma_id], c);
    if (porFechar.length) throw new Erro(409, `Faltam publicar ${porFechar.length} pauta(s): ${porFechar.slice(0, 6).map((x) => `${x.codigo} T${x.trimestre}`).join(', ')}…`);
    const calc = await calcularTurma(c, b.turma_id, b.indisciplina);
    for (const a of calc.alunos) {
      await gravarResultado(c, a, calc.disciplinas);
      const nivel = await um('SELECT nivel FROM classes WHERE id=$1', [calc.turma.classe_id], c);
      if (nivel!.nivel >= 12 && a.situacao === 'transita') await c.query(`UPDATE estudantes SET estado='concluido' WHERE id=$1`, [a.estudante_id]);
    }
    return calc.alunos.length;
  });
  res.json({ gravados: total });
});

// ---------- exames especiais (RF-22) ----------
r.get('/exames', exigir('pautas:ver'), async (req, res) => {
  const turmaId = id.parse(req.query.turma);
  await turmaPermitida(req, turmaId);
  res.json(await q(
    `SELECT x.*, e.nome AS aluno, d.nome AS disciplina FROM exames_especiais x JOIN matriculas m ON m.id=x.matricula_id
       JOIN estudantes e ON e.id=m.estudante_id JOIN disciplinas d ON d.id=x.disciplina_id WHERE m.turma_id=$1 ORDER BY e.nome, d.nome`, [turmaId]));
});

r.post('/exames', exigir('pautas:editar'), async (req, res) => {
  const b = z.object({
    matricula_id: id, disciplina_id: id, valor: z.coerce.number().min(0).max(20), observacao: textoOpc(500),
    tipo: z.enum(['exame_nacional', 'recurso', 'extraordinario', 'equivalencia', 'melhoria', 'reapreciacao']),
  }).parse(req.body);
  await tx(req.u.id, async (c) => {
    const m = await um('SELECT * FROM matriculas WHERE id=$1', [b.matricula_id], c);
    if (!m?.turma_id) throw new Erro(409, 'A matrícula não tem turma.');
    const calc = await calcularTurma(c, m.turma_id);
    const regras: Regras = calc.regras;
    const atual = calc.alunos.find((a) => a.matricula_id === b.matricula_id)?.disciplinas[b.disciplina_id];
    if (!atual) throw new Erro(400, 'Aluno ou disciplina inválidos.');
    if (b.valor < regras.escala.min || b.valor > regras.escala.max) throw new Erro(400, `Nota fora da escala (${regras.escala.min} a ${regras.escala.max}).`);
    if (b.tipo === 'exame_nacional' && !regras.pesoExame) throw new Erro(409, 'Esta classe não tem exame nacional.');
    if (b.tipo === 'recurso' && !regras.recurso) throw new Erro(409, 'Esta classe não tem recurso.');
    if (b.tipo === 'melhoria') {
      if (!regras.melhoria || atual.mf === null || atual.mf < regras.melhoria.de || atual.mf > regras.melhoria.ate) throw new Erro(409, 'A nota actual não permite melhoria.');
      const n = await um(`SELECT count(*) AS n FROM exames_especiais WHERE matricula_id=$1 AND tipo='melhoria' AND disciplina_id<>$2`, [b.matricula_id, b.disciplina_id], c);
      if (n!.n >= regras.melhoria.max) throw new Erro(409, `Máximo de ${regras.melhoria.max} disciplinas em melhoria.`);
    }
    const conflito = b.tipo === 'extraordinario' ? 'DO NOTHING' : 'DO UPDATE SET valor=$4, observacao=$5, registado_por=$6, data=current_date';
    const x = await c.query(
      `INSERT INTO exames_especiais (matricula_id,disciplina_id,tipo,valor,observacao,registado_por) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (matricula_id,disciplina_id,tipo) ${conflito}`,
      [b.matricula_id, b.disciplina_id, b.tipo, b.valor, b.observacao ?? null, req.u.id]);
    if (!x.rowCount) throw new Erro(409, 'O exame extraordinário só se realiza uma vez por disciplina e ano.');
    if (b.tipo !== 'extraordinario' && (await um('SELECT 1 FROM resultados_finais WHERE matricula_id=$1', [b.matricula_id], c))) await refazer(c, m.turma_id, b.matricula_id);
  });
  res.status(201).json({ ok: true });
});

// ---------- regras de avaliação (RF-17) ----------
const inteiroOuNulo = z.object({ max: z.number().int(), desde: z.number() });
const regrasSchema = z.object({
  qualitativa: z.boolean(),
  escala: z.object({ min: z.number().min(0), max: z.number().max(20) }),
  aprovacao: z.number(),
  componentes: z.array(z.object({ codigo: z.string().regex(/^[A-Z0-9]{1,10}$/), nome: z.string(), peso: z.number().min(0) })).min(1),
  pesosTrimestres: z.array(z.number().min(0)).length(3),
  pesoExame: z.number().min(0).max(1),
  atraso: inteiroOuNulo.nullable(),
  recurso: inteiroOuNulo.extend({ ate: z.number() }).nullable(),
  incompativeis: z.array(z.object({ codigos: z.array(z.string()), especificas: z.number().int().min(0) })),
  frequenciaMinima: z.number().min(0).max(1).nullable(),
  limiteFaltas: z.object({ um: z.number().int(), dois: z.number().int(), mais: z.number().int() }).nullable(),
  melhoria: z.object({ de: z.number(), ate: z.number(), max: z.number().int() }).nullable(),
});

r.get('/regras', exigir('pautas:ver'), async (req, res) => {
  res.json(await obterRegras(pool, id.parse(req.query.ano), id.parse(req.query.classe)));
});
r.put('/regras', exigir('pautas:editar'), async (req, res) => {
  const b = z.object({ ano_lectivo_id: id, classe_id: id, config: regrasSchema, validada: z.boolean() }).parse(req.body);
  await tx(req.u.id, (c) => c.query(
    `INSERT INTO regras_avaliacao (ano_lectivo_id,classe_id,config,validada) VALUES ($1,$2,$3,$4)
     ON CONFLICT (ano_lectivo_id,classe_id) DO UPDATE SET config=$3, validada=$4`,
    [b.ano_lectivo_id, b.classe_id, JSON.stringify(b.config), b.validada]));
  res.json({ ok: true });
});

// ---------- pedidos de reapreciação / melhoria ----------
r.get('/pedidos', exigir('pautas:editar', 'pautas:validar', 'notas:validar'), async (_req, res) => {
  res.json(await q(
    `SELECT x.*, e.nome AS aluno, d.nome AS disciplina, t.codigo AS turma FROM pedidos_revisao x JOIN matriculas m ON m.id=x.matricula_id
       JOIN estudantes e ON e.id=m.estudante_id JOIN disciplinas d ON d.id=x.disciplina_id LEFT JOIN turmas t ON t.id=m.turma_id
      ORDER BY (x.estado='pendente') DESC, x.id DESC LIMIT 200`));
});
r.post('/pedidos/:id/responder', exigir('pautas:editar', 'pautas:validar'), async (req, res) => {
  const b = z.object({ estado: z.enum(['deferido', 'indeferido']), resposta: texto(1000) }).parse(req.body);
  await tx(req.u.id, async (c) => {
    const p = await um(`UPDATE pedidos_revisao SET estado=$2, resposta=$3 WHERE id=$1 AND estado='pendente' RETURNING *`, [id.parse(req.params.id), b.estado, b.resposta], c);
    if (!p) throw new Erro(409, 'O pedido já foi respondido.');
    const m = await um('SELECT estudante_id FROM matriculas WHERE id=$1', [p.matricula_id], c);
    await notificarAluno(c, m!.estudante_id, 'Resposta ao pedido de revisão', `${b.estado === 'deferido' ? 'Deferido' : 'Indeferido'}: ${b.resposta}`);
  });
  res.json({ ok: true });
});
export default r;
