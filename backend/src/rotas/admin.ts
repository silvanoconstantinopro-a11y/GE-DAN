import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { exigir, pode, senhaTemporaria } from '../auth.js';
import { actualizar, id, limpar, texto, textoOpc } from '../crud.js';
import { q, tx, um } from '../db.js';
import { Erro, naoEncontrado, proibido } from '../erros.js';
import { enviar, lerFicheiro } from '../servicos/ficheiros.js';

const r = Router();
const ver = exigir('usuarios:ver');
const editar = exigir('usuarios:editar');
const perfisSchema = z.array(z.string()).min(1, 'escolha pelo menos um perfil');

async function definirPerfis(c: any, usuarioId: number, perfis: string[]) {
  await c.query('DELETE FROM usuario_perfis WHERE usuario_id=$1', [usuarioId]);
  const x = await c.query('INSERT INTO usuario_perfis SELECT $1, id FROM perfis WHERE codigo = ANY($2)', [usuarioId, perfis]);
  if (x.rowCount !== new Set(perfis).size) throw new Erro(400, 'Perfil desconhecido.');
}

r.get('/utilizadores', ver, async (req, res) => {
  const termo = `%${String(req.query.q ?? '')}%`;
  const itens = await q(
    `SELECT u.id, u.nome, u.login, u.email, u.activo, u.totp_activo, u.ultimo_acesso,
            coalesce(u.bloqueado_ate > now(), false) AS bloqueado,
            coalesce(array_agg(p.codigo) FILTER (WHERE p.codigo IS NOT NULL), '{}') AS perfis
       FROM usuarios u LEFT JOIN usuario_perfis up ON up.usuario_id=u.id LEFT JOIN perfis p ON p.id=up.perfil_id
      WHERE u.nome ILIKE $1 OR u.login ILIKE $1 GROUP BY u.id ORDER BY u.nome LIMIT 500`, [termo]);
  res.json({ itens, total: itens.length });
});

r.post('/utilizadores', editar, async (req, res) => {
  const b = z.object({ nome: texto(), login: texto(60).toLowerCase(), email: textoOpc(), perfis: perfisSchema }).parse(req.body);
  const senha = senhaTemporaria();
  const hash = await bcrypt.hash(senha, 12);
  const u = await tx(req.u.id, async (c) => {
    const x = await um('INSERT INTO usuarios (nome,login,email,senha_hash) VALUES ($1,$2,$3,$4) RETURNING id, login', [b.nome, b.login, b.email, hash], c);
    await definirPerfis(c, x!.id, b.perfis);
    return x!;
  });
  res.status(201).json({ ...u, senhaTemporaria: senha });
});

r.put('/utilizadores/:id', editar, async (req, res) => {
  const n = id.parse(req.params.id);
  const b = z.object({ nome: texto(), email: textoOpc(), activo: z.boolean(), perfis: perfisSchema }).partial().parse(req.body);
  if (n === req.u.id && (b.activo === false || (b.perfis && !b.perfis.includes('superadmin') && req.u.perfis.includes('superadmin')))) {
    throw new Erro(409, 'Não pode desactivar a própria conta nem retirar o seu perfil de administrador.');
  }
  const { perfis, ...dados } = limpar(b, req.body) as any;
  await tx(req.u.id, async (c) => {
    await actualizar(c, 'usuarios', n, dados);
    if (perfis) await definirPerfis(c, n, perfis);
    if (dados.activo === false) await c.query('DELETE FROM sessoes WHERE usuario_id=$1', [n]);
  });
  res.json({ ok: true });
});

r.post('/utilizadores/:id/:accao', editar, async (req, res) => {
  const n = id.parse(req.params.id);
  const accao = z.enum(['redefinir-senha', 'desbloquear', 'repor-2fa']).parse(req.params.accao);
  const senha = senhaTemporaria();
  const sql = {
    'redefinir-senha': `UPDATE usuarios SET senha_hash=$2, deve_mudar_senha=true, falhas_login=0, bloqueado_ate=NULL WHERE id=$1`,
    desbloquear: `UPDATE usuarios SET falhas_login=0, bloqueado_ate=NULL WHERE id=$1`,
    'repor-2fa': `UPDATE usuarios SET totp_activo=false, totp_segredo=NULL WHERE id=$1`,
  }[accao];
  const p = accao === 'redefinir-senha' ? [n, await bcrypt.hash(senha, 12)] : [n];
  await tx(req.u.id, async (c) => {
    if (!(await c.query(sql, p)).rowCount) throw naoEncontrado();
    if (accao !== 'desbloquear') await c.query('DELETE FROM sessoes WHERE usuario_id=$1', [n]);
  });
  res.json(accao === 'redefinir-senha' ? { senhaTemporaria: senha } : { ok: true });
});

/** Cria a conta de um funcionário, aluno ou encarregado já registado. */
r.post('/contas', async (req, res) => {
  const b = z.object({ tipo: z.enum(['funcionario', 'estudante', 'encarregado']), id, perfis: z.array(z.string()).optional() }).parse(req.body);
  if (!pode(req.u, b.tipo === 'funcionario' ? 'usuarios:editar' : 'alunos:editar')) throw proibido();
  const tabela = { funcionario: 'funcionarios', estudante: 'estudantes', encarregado: 'encarregados' }[b.tipo];
  const p = await um(`SELECT * FROM ${tabela} WHERE id=$1`, [b.id]);
  if (!p) throw naoEncontrado();
  if (p.usuario_id) throw new Erro(409, 'Já tem uma conta de acesso.');
  const perfis = b.tipo === 'funcionario' ? perfisSchema.parse(b.perfis) : [b.tipo === 'estudante' ? 'aluno' : 'encarregado'];
  const login = String(b.tipo === 'estudante' ? p.numero_processo : b.tipo === 'funcionario' ? p.numero : p.email || p.telefone).toLowerCase().replace(/\s+/g, '');
  const senha = senhaTemporaria();
  const hash = await bcrypt.hash(senha, 12);
  await tx(req.u.id, async (c) => {
    const u = await um('INSERT INTO usuarios (nome,login,email,senha_hash) VALUES ($1,$2,$3,$4) RETURNING id', [p.nome, login, p.email, hash], c);
    await definirPerfis(c, u!.id, perfis);
    await c.query(`UPDATE ${tabela} SET usuario_id=$2 WHERE id=$1`, [b.id, u!.id]);
  });
  res.status(201).json({ login, senhaTemporaria: senha });
});

r.get('/perfis', ver, async (_req, res) => {
  const perfis = await q(
    `SELECT p.id, p.codigo, p.nome, p.exige_2fa, coalesce(array_agg(m.codigo) FILTER (WHERE m.codigo IS NOT NULL), '{}') AS permissoes
       FROM perfis p LEFT JOIN perfil_permissoes pp ON pp.perfil_id=p.id LEFT JOIN permissoes m ON m.id=pp.permissao_id
      GROUP BY p.id ORDER BY p.id`);
  const permissoes = (await q('SELECT codigo FROM permissoes ORDER BY codigo')).map((x) => x.codigo);
  res.json({ perfis, permissoes });
});

r.put('/perfis/:id/permissoes', editar, async (req, res) => {
  const n = id.parse(req.params.id);
  const { permissoes } = z.object({ permissoes: z.array(z.string()) }).parse(req.body);
  const perfil = await um('SELECT codigo FROM perfis WHERE id=$1', [n]);
  if (!perfil) throw naoEncontrado();
  if (perfil.codigo === 'superadmin' && !permissoes.includes('usuarios:editar')) throw new Erro(409, 'O administrador não pode perder a gestão de utilizadores.');
  await tx(req.u.id, async (c) => {
    await c.query('DELETE FROM perfil_permissoes WHERE perfil_id=$1', [n]);
    await c.query('INSERT INTO perfil_permissoes SELECT $1, id FROM permissoes WHERE codigo = ANY($2)', [n, permissoes]);
  });
  res.json({ ok: true });
});

r.get('/auditoria', exigir('auditoria:ver'), async (req, res) => {
  const cond: string[] = [];
  const p: unknown[] = [];
  const filtro = (v: unknown, sql: (n: number) => string) => { if (v) { p.push(v); cond.push(sql(p.length)); } };
  filtro(req.query.entidade, (n) => `l.entidade = $${n}`);
  filtro(req.query.q, (n) => `u.nome ILIKE '%' || $${n} || '%'`);
  filtro(req.query.de, (n) => `l.criado_em >= $${n}::date`);
  filtro(req.query.ate, (n) => `l.criado_em < $${n}::date + 1`);
  const pagina = Math.max(Number(req.query.pagina) || 1, 1);
  const linhas = await q(
    `SELECT l.*, u.nome AS utilizador, count(*) OVER() AS _total FROM logs_actividades l LEFT JOIN usuarios u ON u.id=l.usuario_id
      ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY l.id DESC LIMIT 30 OFFSET ${(pagina - 1) * 30}`, p);
  res.json({ total: linhas[0]?._total ?? 0, itens: linhas.map(({ _total, ...l }) => l) });
});

// ---------- dados da escola ----------
const escola = z.object({
  nome: texto(), nif: textoOpc(30), endereco: textoOpc(), municipio: textoOpc(), provincia: textoOpc(),
  telefone: textoOpc(40), email: textoOpc(), director: textoOpc(), subdirector_pedagogico: textoOpc(), moeda: texto(5),
}).partial();

r.get('/escola', async (_req, res) => {
  res.json(await um(`SELECT nome,nif,endereco,municipio,provincia,telefone,email,director,subdirector_pedagogico,moeda FROM escola WHERE id=1`));
});
r.put('/escola', exigir('configuracoes:editar'), async (req, res) => {
  const d = limpar(escola.parse(req.body), req.body);
  await tx(req.u.id, (c) => actualizar(c, 'escola', 1, d));
  res.json({ ok: true });
});
r.put('/escola/logotipo', exigir('configuracoes:editar'), async (req, res) => {
  const b = z.object({ nome: z.string(), conteudo: z.string() }).parse(req.body);
  const { buf, mime } = lerFicheiro(b.conteudo, b.nome, 300 * 1024, ['image/png', 'image/jpeg']);
  await tx(req.u.id, (c) => c.query('UPDATE escola SET logotipo=$1, logotipo_mime=$2 WHERE id=1', [buf, mime]));
  res.json({ ok: true });
});
r.get('/escola/logotipo', async (_req, res) => {
  const e = await um('SELECT logotipo, logotipo_mime FROM escola WHERE id=1');
  if (!e?.logotipo) throw naoEncontrado();
  enviar(res, e.logotipo, e.logotipo_mime, 'logotipo');
});

export default r;
