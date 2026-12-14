import { Router } from 'express';
import { z } from 'zod';
import { exigir, pode } from '../auth.js';
import { crud, data, id, idOpc, inserir, texto, textoOpc } from '../crud.js';
import { pool, q, tx, um, type Db } from '../db.js';
import { Erro, naoEncontrado, proibido } from '../erros.js';
import { enviar } from '../servicos/ficheiros.js';
import { gerarPdf } from '../servicos/pdf.js';

const r = Router();
const ACTIVAS = `('pendente','confirmada','condicional')`;
export const DOCUMENTOS_MATRICULA = ['BI ou cédula', 'Certificado ou declaração', 'Fotografias', 'Documento do encarregado'];
const motivoCorpo = z.object({ motivo: texto(500) });

const SELECT = `SELECT x.*, e.nome AS aluno, e.numero_processo, a.designacao AS ano, c.nome AS classe, t.codigo AS turma
  FROM matriculas x JOIN estudantes e ON e.id=x.estudante_id JOIN anos_lectivos a ON a.id=x.ano_lectivo_id
  JOIN classes c ON c.id=x.classe_id LEFT JOIN turmas t ON t.id=x.turma_id`;

async function periodoAberto(db: Db, anoId: number, tipo: 'matricula' | 'confirmacao') {
  const ok = await um(`SELECT 1 FROM periodos_matricula WHERE ano_lectivo_id=$1 AND tipo=$2 AND activo AND current_date BETWEEN data_inicio AND data_fim`, [anoId, tipo], db);
  if (!ok) throw new Erro(409, `O período de ${tipo === 'matricula' ? 'matrículas' : 'confirmações'} não está aberto para este ano lectivo.`, 'FORA_DO_PERIODO');
}

/** Disciplinas em atraso ainda sem exame extraordinário aprovado. */
async function emAtraso(db: Db, estudanteId: number) {
  const ant = await um(
    `SELECT m.id, c.nivel, rf.situacao, rf.detalhe FROM matriculas m JOIN classes c ON c.id=m.classe_id
       JOIN resultados_finais rf ON rf.matricula_id=m.id JOIN anos_lectivos a ON a.id=m.ano_lectivo_id
      WHERE m.estudante_id=$1 ORDER BY a.data_inicio DESC, m.id DESC LIMIT 1`, [estudanteId], db);
  if (!ant) return { anterior: undefined, pendentes: [] as string[] };
  let pendentes: string[] = [];
  if (ant.situacao === 'transita_com_atraso') {
    const feitas = (await q(
      `SELECT d.codigo FROM exames_especiais x JOIN disciplinas d ON d.id=x.disciplina_id
        WHERE x.matricula_id=$1 AND x.tipo='extraordinario' AND x.valor >= 10`, [ant.id], db)).map((x) => x.codigo);
    pendentes = (ant.detalhe.negativas as string[]).filter((c) => !feitas.includes(c));
  }
  return { anterior: ant, pendentes };
}

async function criarMatricula(c: Db, d: { estudante_id: number; ano_lectivo_id: number; classe_id: number; turma_id?: number | null; tipo: string; excepcao?: boolean; motivo?: string | null }, usuarioId: number) {
  const { anterior, pendentes } = await emAtraso(c, d.estudante_id);
  const nova = await um('SELECT nivel FROM classes WHERE id=$1', [d.classe_id], c);
  if (!nova) throw new Erro(400, 'Classe inexistente.');
  if (anterior && nova.nivel > anterior.nivel && !['transita', 'transita_com_atraso'].includes(anterior.situacao) && !d.excepcao) {
    throw new Erro(409, 'O aluno não transitou no último ano: só pode matricular-se na mesma classe.');
  }
  const m = await inserir(c, 'matriculas', { ...d, estado: pendentes.length ? 'condicional' : 'pendente', criado_por: usuarioId });
  for (const tipo of DOCUMENTOS_MATRICULA) await c.query('INSERT INTO matricula_documentos (matricula_id,tipo) VALUES ($1,$2)', [m.id, tipo]);
  await c.query(`UPDATE estudantes SET estado='activo' WHERE id=$1 AND estado<>'activo'`, [d.estudante_id]);
  return m;
}

r.get('/matriculas', exigir('matriculas:ver'), async (req, res) => {
  const p: unknown[] = [];
  const cond: string[] = [];
  const f = (v: unknown, sql: (n: number) => string) => { if (v) { p.push(v); cond.push(sql(p.length)); } };
  f(req.query.q && `%${req.query.q}%`, (n) => `(e.nome ILIKE $${n} OR e.numero_processo ILIKE $${n})`);
  f(req.query.ano, (n) => `x.ano_lectivo_id=$${n}`);
  f(req.query.classe, (n) => `x.classe_id=$${n}`);
  f(req.query.turma, (n) => `x.turma_id=$${n}`);
  f(req.query.estado, (n) => `x.estado=$${n}`);
  const pagina = Math.max(Number(req.query.pagina) || 1, 1);
  const linhas = await q(`SELECT *, count(*) OVER() AS _total FROM (${SELECT}${cond.length ? ' WHERE ' + cond.join(' AND ') : ''}) y ORDER BY id DESC LIMIT 20 OFFSET ${(pagina - 1) * 20}`, p);
  res.json({ total: linhas[0]?._total ?? 0, itens: linhas.map(({ _total, ...l }) => l) });
});

r.post('/matriculas', exigir('matriculas:editar', 'matriculas:validar'), async (req, res) => {
  const d = z.object({
    estudante_id: id, ano_lectivo_id: id, classe_id: id, turma_id: idOpc,
    tipo: z.enum(['nova', 'confirmacao', 'transferencia']).default('nova'), excepcao: z.boolean().default(false), motivo: textoOpc(500),
  }).parse(req.body);
  if (d.excepcao && (!pode(req.u, 'matriculas:validar') || !d.motivo)) throw proibido('A excepção exige autorização da Direcção e justificação.');
  const m = await tx(req.u.id, async (c) => {
    if (!d.excepcao) await periodoAberto(c, d.ano_lectivo_id, d.tipo === 'confirmacao' ? 'confirmacao' : 'matricula');
    const nova = await criarMatricula(c, d, req.u.id);
    if (d.tipo === 'transferencia') {
      await c.query(`INSERT INTO transferencias (estudante_id,matricula_id,tipo,motivo,autorizado_por) VALUES ($1,$2,'entrada',$3,$4)`, [d.estudante_id, nova.id, d.motivo || 'Transferência de entrada', req.u.id]);
    }
    return nova;
  });
  res.status(201).json(m);
});

r.get('/matriculas/:id', exigir('matriculas:ver'), async (req, res) => {
  const n = id.parse(req.params.id);
  const m = await um(`${SELECT} WHERE x.id=$1`, [n]);
  if (!m) throw naoEncontrado();
  const documentos = await q('SELECT tipo, entregue FROM matricula_documentos WHERE matricula_id=$1 ORDER BY tipo', [n]);
  const { pendentes } = await emAtraso(pool, m.estudante_id);
  res.json({ ...m, documentos, disciplinasEmAtraso: pendentes });
});

r.put('/matriculas/:id/documentos', exigir('matriculas:editar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const b = z.object({ documentos: z.array(z.object({ tipo: z.string(), entregue: z.boolean() })) }).parse(req.body);
  await tx(req.u.id, async (c) => {
    for (const x of b.documentos) await c.query('UPDATE matricula_documentos SET entregue=$3 WHERE matricula_id=$1 AND tipo=$2', [n, x.tipo, x.entregue]);
  });
  res.json({ ok: true });
});

r.post('/matriculas/:id/confirmar', exigir('matriculas:editar', 'matriculas:validar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const resultado = await tx(req.u.id, async (c) => {
    const m = await um(`SELECT * FROM matriculas WHERE id=$1 AND estado IN ('pendente','condicional')`, [n], c);
    if (!m) throw new Erro(409, 'Só se confirmam matrículas pendentes ou condicionais.');
    const falta = await q('SELECT tipo FROM matricula_documentos WHERE matricula_id=$1 AND NOT entregue', [n], c);
    const { pendentes } = await emAtraso(c, m.estudante_id);
    const estado = falta.length || pendentes.length ? 'condicional' : 'confirmada';
    await c.query('UPDATE matriculas SET estado=$2 WHERE id=$1', [n, estado]);
    const motivos = [...falta.map((x) => `falta: ${x.tipo}`), ...pendentes.map((p) => `disciplina em atraso: ${p}`)];
    return { estado, motivos };
  });
  res.json(resultado);
});

r.post('/matriculas/:id/turma', exigir('matriculas:editar', 'matriculas:validar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const b = z.object({ turma_id: id, motivo: textoOpc(500) }).parse(req.body);
  await tx(req.u.id, async (c) => {
    const m = await um(`SELECT * FROM matriculas WHERE id=$1 AND estado IN ${ACTIVAS}`, [n], c);
    if (!m) throw new Erro(409, 'A matrícula não está activa.');
    if (m.turma_id && m.turma_id !== b.turma_id) {
      if (!pode(req.u, 'matriculas:validar')) throw proibido('A mudança de turma exige autorização da Direcção.');
      if (!b.motivo) throw new Erro(400, 'Indique o motivo da mudança de turma.');
      await c.query(`INSERT INTO transferencias (estudante_id,matricula_id,tipo,turma_origem_id,turma_destino_id,motivo,autorizado_por)
                     VALUES ($1,$2,'mudanca_turma',$3,$4,$5,$6)`, [m.estudante_id, n, m.turma_id, b.turma_id, b.motivo, req.u.id]);
    }
    await c.query('UPDATE matriculas SET turma_id=$2 WHERE id=$1', [n, b.turma_id]);
  });
  res.json({ ok: true });
});

r.post('/matriculas/:id/anular', exigir('matriculas:editar', 'matriculas:validar'), async (req, res) => {
  const { motivo } = motivoCorpo.parse(req.body);
  const x = await tx(req.u.id, (c) => c.query(`UPDATE matriculas SET estado='anulada', motivo=$2 WHERE id=$1 AND estado IN ${ACTIVAS}`, [id.parse(req.params.id), motivo]));
  if (!x.rowCount) throw new Erro(409, 'A matrícula não está activa.');
  res.json({ ok: true });
});

r.post('/matriculas/:id/saida', exigir('matriculas:editar', 'matriculas:validar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const b = z.object({ tipo: z.enum(['saida', 'desistencia']), motivo: texto(500), escola_externa: textoOpc() }).parse(req.body);
  const estado = b.tipo === 'saida' ? 'transferida' : 'desistente';
  await tx(req.u.id, async (c) => {
    const m = await um(`UPDATE matriculas SET estado=$2, motivo=$3 WHERE id=$1 AND estado IN ${ACTIVAS} RETURNING *`, [n, estado, b.motivo], c);
    if (!m) throw new Erro(409, 'A matrícula não está activa.');
    await c.query(`UPDATE estudantes SET estado=$2 WHERE id=$1`, [m.estudante_id, b.tipo === 'saida' ? 'transferido' : 'desistente']);
    await c.query(`INSERT INTO transferencias (estudante_id,matricula_id,tipo,escola_externa,motivo,autorizado_por) VALUES ($1,$2,$3,$4,$5,$6)`,
      [m.estudante_id, n, b.tipo, b.escola_externa ?? null, b.motivo, req.u.id]);
  });
  res.json({ ok: true });
});

/** Re-confirmação automática dos alunos internos a partir dos resultados finais (RF-12). */
r.post('/matriculas/reconfirmar', exigir('matriculas:editar'), async (req, res) => {
  const b = z.object({ ano_origem_id: id, ano_destino_id: id }).parse(req.body);
  const saida = await tx(req.u.id, async (c) => {
    await periodoAberto(c, b.ano_destino_id, 'confirmacao');
    const lista = await q(
      `SELECT m.estudante_id, e.nome, cl.nivel, cl.curso_id, m.classe_id, rf.situacao
         FROM matriculas m JOIN estudantes e ON e.id=m.estudante_id AND e.estado='activo' JOIN classes cl ON cl.id=m.classe_id
         LEFT JOIN resultados_finais rf ON rf.matricula_id=m.id
        WHERE m.ano_lectivo_id=$1 AND m.estado IN ('confirmada','condicional')
          AND NOT EXISTS (SELECT 1 FROM matriculas n WHERE n.estudante_id=m.estudante_id AND n.ano_lectivo_id=$2 AND n.estado IN ${ACTIVAS})`,
      [b.ano_origem_id, b.ano_destino_id], c);
    let criadas = 0;
    const ignoradas: { aluno: string; motivo: string }[] = [];
    for (const x of lista) {
      const ignorar = (motivo: string) => ignoradas.push({ aluno: x.nome, motivo });
      if (!x.situacao || x.situacao === 'incompleto') { ignorar('sem resultado final'); continue; }
      if (x.situacao === 'recurso') { ignorar('aguarda recurso'); continue; }
      let classe = x.classe_id;
      if (x.situacao === 'transita' || x.situacao === 'transita_com_atraso') {
        if (x.nivel >= 12) { ignorar('concluiu o ensino secundário'); continue; }
        const prox = await q('SELECT id FROM classes WHERE nivel=$1 AND activo AND (curso_id IS NOT DISTINCT FROM $2)', [x.nivel + 1, x.curso_id], c);
        if (prox.length !== 1) { ignorar('escolher o curso e matricular manualmente'); continue; }
        classe = prox[0].id;
      }
      await criarMatricula(c, { estudante_id: x.estudante_id, ano_lectivo_id: b.ano_destino_id, classe_id: classe, tipo: 'confirmacao' }, req.u.id);
      criadas++;
    }
    return { criadas, ignoradas };
  });
  res.json(saida);
});

r.get('/matriculas/:id/comprovativo.pdf', exigir('matriculas:ver'), async (req, res) => {
  const n = id.parse(req.params.id);
  const m = await um(`SELECT y.*, e.bi, e.data_nascimento, e.sexo, e.endereco, e.telefone, e.nome_pai, e.nome_mae
                        FROM (${SELECT} WHERE x.id=$1) y JOIN estudantes e ON e.id=y.estudante_id`, [n]);
  if (!m) throw naoEncontrado();
  const docs = await q('SELECT tipo, entregue FROM matricula_documentos WHERE matricula_id=$1 ORDER BY tipo', [n]);
  const pdf = await gerarPdf({
    titulo: 'Ficha e comprovativo de matrícula', numero: `${m.numero_processo}/${m.ano}`,
    blocos: [
      { colunas: [{ t: 'Campo', w: 1 }, { t: 'Dados', w: 3 }], linhas: [
        ['Nome', m.aluno], ['N.º de processo', m.numero_processo], ['BI / cédula', m.bi ?? 'Pendente'], ['Nascimento', m.data_nascimento.split('-').reverse().join('/')],
        ['Sexo', m.sexo], ['Filiação', [m.nome_pai, m.nome_mae].filter(Boolean).join(' e ')], ['Morada', m.endereco], ['Telefone', m.telefone],
        ['Ano lectivo', m.ano], ['Classe / turma', `${m.classe} / ${m.turma ?? 'por atribuir'}`], ['Estado', m.estado],
      ] },
      { colunas: [{ t: 'Documento', w: 3 }, { t: 'Entregue', a: 'c' }], linhas: docs.map((d) => [d.tipo, d.entregue ? 'Sim' : 'Não']) },
      { assinaturas: ['O(A) encarregado(a)', 'A Secretaria'] },
    ],
  });
  enviar(res, pdf, 'application/pdf', `matricula-${m.numero_processo}.pdf`);
});

// ---------- períodos e candidaturas ----------
r.use('/periodos-matricula', crud({
  tabela: 'periodos_matricula', ver: ['matriculas:ver'], editar: ['matriculas:editar'], eliminar: true, ordem: 'data_inicio DESC',
  select: 'SELECT x.*, a.designacao AS ano FROM periodos_matricula x JOIN anos_lectivos a ON a.id=x.ano_lectivo_id',
  esquema: z.object({ ano_lectivo_id: id, tipo: z.enum(['matricula', 'confirmacao']), data_inicio: data, data_fim: data, activo: z.boolean().optional() }),
}));

r.post('/inscricoes/:id/matricular', exigir('matriculas:editar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const b = z.object({ turma_id: idOpc }).parse(req.body ?? {});
  const saida = await tx(req.u.id, async (c) => {
    const i = await um(`SELECT * FROM inscricoes WHERE id=$1 AND estado='admitido' FOR UPDATE`, [n], c);
    if (!i) throw new Erro(409, 'Só se matriculam candidatos admitidos.');
    await periodoAberto(c, i.ano_lectivo_id, 'matricula');
    const e = await inserir(c, 'estudantes', { nome: i.nome, sexo: i.sexo, data_nascimento: i.data_nascimento, bi: i.bi });
    if (i.encarregado_nome && i.encarregado_telefone) {
      const enc = await inserir(c, 'encarregados', { nome: i.encarregado_nome, telefone: i.encarregado_telefone });
      await c.query(`INSERT INTO estudante_encarregados VALUES ($1,$2,'Encarregado',true)`, [e.id, enc.id]);
    }
    const m = await criarMatricula(c, { estudante_id: e.id, ano_lectivo_id: i.ano_lectivo_id, classe_id: i.classe_id, turma_id: b.turma_id, tipo: 'nova' }, req.u.id);
    await c.query(`UPDATE inscricoes SET estado='matriculado', estudante_id=$2 WHERE id=$1`, [n, e.id]);
    return { matricula_id: m.id, numero_processo: e.numero_processo };
  });
  res.status(201).json(saida);
});

r.get('/inscricoes/lista.pdf', exigir('matriculas:ver'), async (req, res) => {
  const ano = id.parse(req.query.ano), classe = id.parse(req.query.classe);
  const info = await um('SELECT (SELECT nome FROM classes WHERE id=$2) AS classe, (SELECT designacao FROM anos_lectivos WHERE id=$1) AS ano', [ano, classe]);
  const lista = await q(`SELECT nome, estado FROM inscricoes WHERE ano_lectivo_id=$1 AND classe_id=$2 AND estado IN ('admitido','matriculado') ORDER BY nome`, [ano, classe]);
  const pdf = await gerarPdf({
    titulo: 'Lista de candidatos admitidos',
    blocos: [{ p: `${info!.classe} · Ano lectivo ${info!.ano}`, centro: true },
      { colunas: [{ t: 'N.º', w: 0.5, a: 'c' }, { t: 'Nome', w: 5 }], linhas: lista.map((x, i) => [i + 1, x.nome]) },
      { assinaturas: ['A Direcção'] }],
  });
  enviar(res, pdf, 'application/pdf', 'admitidos.pdf');
});

r.use('/inscricoes', crud({
  tabela: 'inscricoes', ver: ['matriculas:ver'], editar: ['matriculas:editar'], ordem: 'nome', pesquisa: ['x.nome', 'x.bi'],
  filtros: { ano: 'x.ano_lectivo_id', classe: 'x.classe_id', estado: 'x.estado' },
  select: 'SELECT x.*, a.designacao AS ano, c.nome AS classe FROM inscricoes x JOIN anos_lectivos a ON a.id=x.ano_lectivo_id JOIN classes c ON c.id=x.classe_id',
  esquema: z.object({
    ano_lectivo_id: id, classe_id: id, nome: texto(), sexo: z.enum(['M', 'F']), data_nascimento: data, bi: textoOpc(30),
    encarregado_nome: textoOpc(), encarregado_telefone: textoOpc(40),
    nota_anterior: z.union([z.null(), z.literal('').transform(() => null), z.coerce.number().min(0).max(20)]).optional(),
    estado: z.enum(['pendente', 'admitido', 'nao_admitido']).optional(),
  }),
}));
export default r;
