import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { exigir, pode, type Utilizador } from '../auth.js';
import { id, idOpc, texto, textoOpc } from '../crud.js';
import { pool, q, tx, um, type Db } from '../db.js';
import { Erro, naoEncontrado, proibido } from '../erros.js';
import { enviar, lerFicheiro } from '../servicos/ficheiros.js';
import { ROTULOS } from '../servicos/motor.js';
import { gerarPdf, type Bloco } from '../servicos/pdf.js';

const r = Router();
export const TIPOS_DOC = {
  declaracao_frequencia: ['DF', 'Declaração de frequência'], declaracao_notas: ['DN', 'Declaração com notas'], boletim: ['BL', 'Boletim de notas'],
  certificado: ['CT', 'Certificado'], diploma: ['DP', 'Diploma'], historico: ['HE', 'Histórico escolar'],
} as const;
type Tipo = keyof typeof TIPOS_DOC;

/** Só entram notas de pautas publicadas. */
async function notasPublicadas(db: Db, matriculaId: number) {
  return q(
    `SELECT d.nome AS disciplina, n.trimestre, n.componente, n.valor, n.mencao FROM notas n
       JOIN matriculas m ON m.id=n.matricula_id JOIN disciplinas d ON d.id=n.disciplina_id
       JOIN pautas p ON p.turma_id=m.turma_id AND p.disciplina_id=n.disciplina_id AND p.trimestre=n.trimestre AND p.estado='publicada'
      WHERE n.matricula_id=$1 ORDER BY d.nome`, [matriculaId], db);
}

export async function quadroNotas(db: Db, matriculaId: number) {
  const notas = await notasPublicadas(db, matriculaId);
  return [...new Set(notas.map((n) => n.disciplina))].map((disciplina) => ({
    disciplina,
    trimestres: [1, 2, 3].map((t) => {
      const x = notas.filter((n) => n.disciplina === disciplina && n.trimestre === t);
      if (!x.length) return null;
      return x[0].mencao ?? Math.floor(x.reduce((s, n) => s + n.valor, 0) / x.length + 0.5);
    }),
  }));
}

async function compor(db: Db, estudanteId: number, tipo: Tipo, anoId?: number | null) {
  const e = await um('SELECT nome, numero_processo, bi, data_nascimento, naturalidade, nome_pai, nome_mae FROM estudantes WHERE id=$1', [estudanteId], db);
  if (!e) throw naoEncontrado();
  const m = await um(
    `SELECT m.id, m.estado, a.designacao AS ano, c.nome AS classe, c.nivel, t.codigo AS turma, rf.situacao, rf.media, rf.detalhe
       FROM matriculas m JOIN anos_lectivos a ON a.id=m.ano_lectivo_id JOIN classes c ON c.id=m.classe_id
       LEFT JOIN turmas t ON t.id=m.turma_id LEFT JOIN resultados_finais rf ON rf.matricula_id=m.id
      WHERE m.estudante_id=$1 AND m.estado<>'anulada' AND ($2::int IS NULL OR m.ano_lectivo_id=$2) ORDER BY a.data_inicio DESC, m.id DESC LIMIT 1`,
    [estudanteId, anoId ?? null], db);
  if (!m) throw new Erro(409, 'O aluno não tem matrícula que permita emitir este documento.');
  const dados: any = { aluno: e, matricula: m };
  if (tipo === 'declaracao_frequencia' && !['confirmada', 'condicional'].includes(m.estado)) throw new Erro(409, 'A matrícula ainda não está confirmada.');
  if (tipo === 'boletim' || tipo === 'declaracao_notas') {
    dados.quadro = await quadroNotas(db, m.id);
    if (!dados.quadro.length) throw new Erro(409, 'Ainda não há notas publicadas.');
  }
  if (tipo === 'certificado' || tipo === 'diploma') {
    if (!m.detalhe || !['transita', 'transita_com_atraso'].includes(m.situacao)) throw new Erro(409, 'Só há certificado quando existe resultado final positivo.');
    if (![6, 9, 12].includes(m.nivel) || m.situacao !== 'transita') throw new Erro(409, 'O certificado emite-se na conclusão da 6.ª, 9.ª ou 12.ª Classe.');
    if (tipo === 'diploma' && m.nivel !== 12) throw new Erro(409, 'O diploma emite-se apenas na conclusão do II Ciclo.');
  }
  if (tipo === 'historico') {
    dados.historico = await q('SELECT ano_lectivo, classe, turma, situacao, media, detalhe FROM historico_academico WHERE estudante_id=$1 ORDER BY ano_lectivo, matricula_id', [estudanteId], db);
  }
  return dados;
}

const dataPt = (d?: string) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');

export async function pdfDocumento(doc: any) {
  const d = doc.dados, a = d.aluno, m = d.matricula, tipo = doc.tipo as Tipo;
  const escola = (await um('SELECT nome, director FROM escola WHERE id=1'))!;
  const identificacao = `${a.nome}, portador(a) do BI n.º ${a.bi ?? '(por apresentar)'}, nascido(a) a ${dataPt(a.data_nascimento)}` +
    `${a.naturalidade ? `, natural de ${a.naturalidade}` : ''}${a.nome_pai || a.nome_mae ? `, filho(a) de ${[a.nome_pai, a.nome_mae].filter(Boolean).join(' e de ')}` : ''}, com o processo n.º ${a.numero_processo}`;
  const blocos: Bloco[] = [];
  const disciplinas = () => blocos.push({
    colunas: [{ t: 'Disciplina', w: 4 }, { t: 'Classificação', a: 'c' }],
    linhas: m.detalhe.disciplinas.map((x: any) => [x.nome, x.mf ?? x.mencao]),
  });
  if (tipo === 'declaracao_frequencia') {
    blocos.push({ p: `Para os devidos efeitos, declara-se que ${identificacao}, está matriculado(a) nesta instituição na ${m.classe}, turma ${m.turma ?? '—'}, no ano lectivo ${m.ano}.` });
  } else if (tipo === 'boletim' || tipo === 'declaracao_notas') {
    blocos.push({ p: tipo === 'boletim' ? `Aluno(a): ${a.nome} · Processo ${a.numero_processo} · ${m.classe} ${m.turma ?? ''} · ${m.ano}` : `Declara-se que ${identificacao}, obteve na ${m.classe}, no ano lectivo ${m.ano}, as seguintes classificações:` });
    blocos.push({ colunas: [{ t: 'Disciplina', w: 4 }, { t: 'I Trim.', a: 'c' }, { t: 'II Trim.', a: 'c' }, { t: 'III Trim.', a: 'c' }], linhas: d.quadro.map((x: any) => [x.disciplina, ...x.trimestres]),
      destaque: (v) => v === 'Insuficiente' || (typeof v === 'number' && v < (m.nivel <= 6 ? 5 : 10)) });
    if (m.situacao) blocos.push({ p: `Situação final: ${ROTULOS[m.situacao as keyof typeof ROTULOS]}${m.media ? ` · Média: ${m.media}` : ''}`, negrito: true });
  } else if (tipo === 'certificado' || tipo === 'diploma') {
    blocos.push({ p: `Certifica-se que ${identificacao}, concluiu com aproveitamento a ${m.classe} no ano lectivo ${m.ano}${m.media ? `, com a média final de ${m.media} valores` : ''}.` });
    if (tipo === 'certificado') disciplinas();
  } else {
    blocos.push({ p: `Aluno(a): ${identificacao}.` });
    for (const h of d.historico) {
      blocos.push({ p: `${h.ano_lectivo} · ${h.classe}${h.turma ? ` (${h.turma})` : ''} · ${h.situacao ? ROTULOS[h.situacao as keyof typeof ROTULOS] : 'em curso'}`, negrito: true });
      if (h.detalhe) blocos.push({ colunas: [{ t: 'Disciplina', w: 4 }, { t: 'Classificação', a: 'c' }], linhas: h.detalhe.disciplinas.map((x: any) => [x.nome, x.mf ?? x.mencao]) });
    }
  }
  blocos.push({ espaco: 14 }, { p: `${escola.nome}, aos ${new Date(doc.validado_em ?? doc.criado_em).toLocaleDateString('pt-PT', { timeZone: 'Africa/Luanda' })}.`, centro: true },
    { assinaturas: tipo === 'boletim' ? ['O Director de Turma', 'O(A) Encarregado(a)'] : ['A Secretaria', `O Director${escola.director ? `\n${escola.director}` : ''}`] });
  return gerarPdf({ titulo: TIPOS_DOC[tipo][1], numero: doc.numero, codigo: doc.codigo_verificacao, blocos,
    marca: doc.estado === 'anulado' ? 'ANULADO' : doc.estado === 'pendente' ? 'AGUARDA VALIDAÇÃO' : undefined });
}

r.get('/documentos', exigir('documentos:ver'), async (req, res) => {
  const p: unknown[] = [];
  const cond: string[] = [];
  if (req.query.q) { p.push(`%${req.query.q}%`); cond.push(`(e.nome ILIKE $1 OR x.numero ILIKE $1)`); }
  if (req.query.estado) { p.push(req.query.estado); cond.push(`x.estado=$${p.length}`); }
  res.json(await q(
    `SELECT x.id, x.numero, x.tipo, x.estado, x.criado_em, x.codigo_verificacao, e.nome AS aluno, e.numero_processo FROM documentos_emitidos x
       JOIN estudantes e ON e.id=x.estudante_id ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY x.id DESC LIMIT 200`, p));
});

r.post('/documentos', exigir('documentos:editar'), async (req, res) => {
  const b = z.object({ estudante_id: id, tipo: z.enum(Object.keys(TIPOS_DOC) as [Tipo, ...Tipo[]]), ano_lectivo_id: idOpc }).parse(req.body);
  const novo = await tx(req.u.id, async (c) => {
    const dados = await compor(c, b.estudante_id, b.tipo, b.ano_lectivo_id);
    const seq = (await um(`SELECT nextval('documento_seq') AS n`, [], c))!.n;
    const numero = `${TIPOS_DOC[b.tipo][0]}-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
    // O boletim só contém pautas já validadas e publicadas, por isso não precisa de nova validação.
    const estado = b.tipo === 'boletim' ? 'validado' : 'pendente';
    return (await um(
      `INSERT INTO documentos_emitidos (numero,tipo,estudante_id,codigo_verificacao,dados,estado,emitido_por) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, numero, estado`,
      [numero, b.tipo, b.estudante_id, randomBytes(8).toString('hex').toUpperCase(), JSON.stringify(dados), estado, req.u.id], c))!;
  });
  res.status(201).json(novo);
});

r.post('/documentos/:id/:accao', exigir('documentos:validar'), async (req, res) => {
  const n = id.parse(req.params.id);
  const accao = z.enum(['validar', 'anular']).parse(req.params.accao);
  const x = await tx(req.u.id, (c) => accao === 'validar'
    ? c.query(`UPDATE documentos_emitidos SET estado='validado', validado_por=$2, validado_em=now() WHERE id=$1 AND estado='pendente'`, [n, req.u.id])
    : c.query(`UPDATE documentos_emitidos SET estado='anulado', motivo_anulacao=$2 WHERE id=$1 AND estado<>'anulado'`, [n, texto(500).parse(req.body.motivo)]));
  if (!x.rowCount) throw new Erro(409, 'O estado do documento não permite esta operação.');
  res.json({ ok: true });
});

r.get('/documentos/:id/pdf', exigir('documentos:ver'), async (req, res) => {
  const doc = await um('SELECT * FROM documentos_emitidos WHERE id=$1', [id.parse(req.params.id)]);
  if (!doc) throw naoEncontrado();
  enviar(res, await pdfDocumento(doc), 'application/pdf', `${doc.numero}.pdf`);
});

// ---------- arquivo documental (RF-31) ----------
export const podeAbrirArquivo = (u: Utilizador, a: { perfis_acesso: string[] }) => pode(u, 'arquivo:ver', 'arquivo:editar') || a.perfis_acesso.some((p) => u.perfis.includes(p));

r.get('/arquivo', async (req, res) => {
  const todos = pode(req.u, 'arquivo:ver', 'arquivo:editar');
  const p: unknown[] = [todos, req.u.perfis];
  let extra = '';
  if (req.query.q) { p.push(`%${req.query.q}%`); extra += ` AND x.titulo ILIKE $${p.length}`; }
  if (req.query.categoria) { p.push(req.query.categoria); extra += ` AND x.categoria=$${p.length}`; }
  res.json(await q(
    `SELECT x.id, x.categoria, x.titulo, x.nome_ficheiro, x.tamanho, x.perfis_acesso, x.criado_em, e.nome AS aluno
       FROM arquivos x LEFT JOIN estudantes e ON e.id=x.estudante_id
      WHERE NOT x.anulado AND ($1 OR x.perfis_acesso && $2::text[])${extra} ORDER BY x.id DESC LIMIT 200`, p));
});
r.post('/arquivo', exigir('arquivo:editar'), async (req, res) => {
  const b = z.object({ categoria: texto(60), titulo: texto(), nome_ficheiro: texto(200), conteudo: z.string(), estudante_id: idOpc, perfis_acesso: z.array(z.string()).default([]) }).parse(req.body);
  const { buf, mime } = lerFicheiro(b.conteudo, b.nome_ficheiro, 3 * 1024 * 1024);
  const novo = await tx(req.u.id, (c) => um(
    `INSERT INTO arquivos (categoria,titulo,nome_ficheiro,mime,tamanho,conteudo,estudante_id,perfis_acesso,carregado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [b.categoria, b.titulo, b.nome_ficheiro, mime, buf.length, buf, b.estudante_id ?? null, b.perfis_acesso, req.u.id], c));
  res.status(201).json(novo);
});
r.get('/arquivo/:id/ficheiro', async (req, res) => {
  const a = await um('SELECT * FROM arquivos WHERE id=$1 AND NOT anulado', [id.parse(req.params.id)], pool);
  if (!a) throw naoEncontrado();
  if (!podeAbrirArquivo(req.u, a as any)) throw proibido();
  enviar(res, a.conteudo, a.mime, a.nome_ficheiro);
});
r.post('/arquivo/:id/anular', exigir('arquivo:editar'), async (req, res) => {
  textoOpc(500).parse(req.body?.motivo);
  await tx(req.u.id, (c) => c.query('UPDATE arquivos SET anulado=true WHERE id=$1', [id.parse(req.params.id)]));
  res.json({ ok: true });
});
export default r;
