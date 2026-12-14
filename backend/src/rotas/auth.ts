import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { autenticar, COOKIE, lerCookie, novoSegredo, novoToken, sha256, totpValido } from '../auth.js';
import { pool, q, tx, um } from '../db.js';
import { Erro } from '../erros.js';
import { enviarEmail } from '../servicos/email.js';

const r = Router();
const falso = bcrypt.hashSync('utilizador-inexistente', 12);
export const novaSenha = z.string().min(10, 'mínimo 10 caracteres').max(72)
  .regex(/[A-Za-z]/, 'precisa de letras').regex(/\d/, 'precisa de números');
const credenciais = () => new Erro(401, 'Utilizador ou palavra-passe incorrectos.');

function cookie(req: Request, res: Response, valor: string, maxAge: number) {
  res.cookie(COOKIE, valor, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge, path: '/' });
}

r.post('/entrar', async (req, res) => {
  const b = z.object({ login: z.string().trim().toLowerCase().max(120), senha: z.string().max(200), codigo: z.string().optional() }).parse(req.body);
  const doIp = await um(`SELECT count(*) AS n FROM tentativas_login WHERE ip=$1 AND NOT sucesso AND criada_em > now() - interval '15 minutes'`, [req.ip]);
  if (doIp!.n >= 30) throw new Erro(429, 'Demasiadas tentativas. Aguarde 15 minutos.');

  const u = await um('SELECT * FROM usuarios WHERE lower(login)=$1', [b.login]);
  const senhaCerta = await bcrypt.compare(b.senha, u?.senha_hash ?? falso);
  const registar = (ok: boolean) => q('INSERT INTO tentativas_login (login, ip, sucesso) VALUES ($1,$2,$3)', [b.login, req.ip, ok]);
  const falhar = async () => {
    await registar(false);
    if (u) {
      await q(`UPDATE usuarios SET falhas_login = CASE WHEN falhas_login >= 4 THEN 0 ELSE falhas_login + 1 END,
                 bloqueado_ate = CASE WHEN falhas_login >= 4 THEN now() + interval '15 minutes' ELSE bloqueado_ate END
               WHERE id=$1`, [u.id]);
    }
  };
  if (u?.bloqueado_ate && new Date(u.bloqueado_ate) > new Date()) {
    throw new Erro(423, 'Conta bloqueada temporariamente por tentativas falhadas. Tente mais tarde.');
  }
  if (!u || !u.activo || !senhaCerta) { await falhar(); throw credenciais(); }
  if (u.totp_activo) {
    if (!b.codigo) throw new Erro(401, 'Introduza o código da aplicação de autenticação.', '2FA');
    if (!totpValido(u.totp_segredo, b.codigo)) { await falhar(); throw new Erro(401, 'Código de verificação inválido.', '2FA'); }
  }
  const token = novoToken();
  await tx(u.id, async (c) => {
    await c.query('UPDATE usuarios SET falhas_login=0, bloqueado_ate=NULL, ultimo_acesso=now() WHERE id=$1', [u.id]);
    await c.query('DELETE FROM sessoes WHERE expira_em < now()');
    await c.query(`INSERT INTO sessoes (token_hash, usuario_id, expira_em, ip, agente) VALUES ($1,$2, now() + interval '12 hours', $3, $4)`,
      [sha256(token), u.id, req.ip, String(req.headers['user-agent'] ?? '').slice(0, 200)]);
  });
  await registar(true);
  cookie(req, res, token, 12 * 3600_000);
  res.json({ ok: true });
});

r.post('/sair', async (req, res) => {
  const t = lerCookie(req, COOKIE);
  if (t) await q('DELETE FROM sessoes WHERE token_hash=$1', [sha256(t)]);
  cookie(req, res, '', 0);
  res.json({ ok: true });
});

// Recuperação: código de uso único enviado por e-mail (ou palavra-passe temporária dada pelo administrador).
r.post('/recuperar/pedir', async (req, res) => {
  const { login } = z.object({ login: z.string().trim().toLowerCase().max(120) }).parse(req.body);
  const u = await um('SELECT id, email FROM usuarios WHERE lower(login)=$1 AND activo', [login]);
  const recente = u && (await um(`SELECT 1 FROM tokens_recuperacao WHERE usuario_id=$1 AND expira_em > now() + interval '28 minutes'`, [u.id]));
  if (u?.email && !recente) {
    const codigo = novoToken().slice(0, 10);
    await q(`INSERT INTO tokens_recuperacao (token_hash, usuario_id, expira_em) VALUES ($1,$2, now() + interval '30 minutes')`, [sha256(codigo), u.id]);
    await enviarEmail(u.email, 'SIGE-DAN: recuperação de acesso', `Código de recuperação (válido 30 minutos): ${codigo}`);
  }
  res.json({ ok: true, porEmail: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM) });
});

r.post('/recuperar/confirmar', async (req, res) => {
  const b = z.object({ login: z.string().trim().toLowerCase(), codigo: z.string().trim(), senha: novaSenha }).parse(req.body);
  const t = await um(
    `SELECT t.* FROM tokens_recuperacao t JOIN usuarios u ON u.id=t.usuario_id
      WHERE lower(u.login)=$1 AND t.usado_em IS NULL AND t.expira_em > now() AND t.tentativas < 5 ORDER BY t.id DESC LIMIT 1`, [b.login]);
  const invalido = new Erro(400, 'Código inválido ou expirado.');
  if (!t) throw invalido;
  if (t.token_hash !== sha256(b.codigo)) {
    await q('UPDATE tokens_recuperacao SET tentativas = tentativas + 1 WHERE id=$1', [t.id]);
    throw invalido;
  }
  await tx(t.usuario_id, async (c) => {
    await c.query('UPDATE usuarios SET senha_hash=$2, deve_mudar_senha=false, falhas_login=0, bloqueado_ate=NULL WHERE id=$1', [t.usuario_id, await bcrypt.hash(b.senha, 12)]);
    await c.query('UPDATE tokens_recuperacao SET usado_em=now() WHERE id=$1', [t.id]);
    await c.query('DELETE FROM sessoes WHERE usuario_id=$1', [t.usuario_id]);
  });
  res.json({ ok: true });
});

// ---------- a partir daqui exige sessão ----------
r.get('/eu', autenticar, async (req, res) => {
  const escola = await um('SELECT nome, moeda, logotipo IS NOT NULL AS tem_logotipo FROM escola WHERE id=1');
  const n = await um('SELECT count(*) AS n FROM notificacoes WHERE usuario_id=$1 AND NOT lida', [req.u.id]);
  res.json({ ...req.u, escola, notificacoesPorLer: n!.n });
});

r.post('/mudar-senha', autenticar, async (req, res) => {
  const b = z.object({ actual: z.string(), nova: novaSenha }).parse(req.body);
  const u = await um('SELECT senha_hash FROM usuarios WHERE id=$1', [req.u.id]);
  if (!(await bcrypt.compare(b.actual, u!.senha_hash))) throw new Erro(400, 'A palavra-passe actual está errada.');
  if (b.actual === b.nova) throw new Erro(400, 'A nova palavra-passe tem de ser diferente.');
  const hash = await bcrypt.hash(b.nova, 12);
  await tx(req.u.id, async (c) => {
    await c.query('UPDATE usuarios SET senha_hash=$2, deve_mudar_senha=false WHERE id=$1', [req.u.id, hash]);
    await c.query('DELETE FROM sessoes WHERE usuario_id=$1 AND token_hash<>$2', [req.u.id, sha256(lerCookie(req, COOKIE)!)]);
  });
  res.json({ ok: true });
});

r.post('/2fa/iniciar', autenticar, async (req, res) => {
  if (req.u.totpActivo) throw new Erro(409, 'A verificação em dois passos já está activa.');
  const segredo = novoSegredo();
  await pool.query('UPDATE usuarios SET totp_segredo=$2 WHERE id=$1', [req.u.id, segredo]);
  res.json({ segredo, url: `otpauth://totp/SIGE-DAN:${encodeURIComponent(req.u.login)}?secret=${segredo}&issuer=SIGE-DAN` });
});

r.post('/2fa/confirmar', autenticar, async (req, res) => {
  const { codigo } = z.object({ codigo: z.string().trim() }).parse(req.body);
  const u = await um('SELECT totp_segredo FROM usuarios WHERE id=$1', [req.u.id]);
  if (!u?.totp_segredo || !totpValido(u.totp_segredo, codigo)) throw new Erro(400, 'Código inválido.');
  await tx(req.u.id, (c) => c.query('UPDATE usuarios SET totp_activo=true WHERE id=$1', [req.u.id]));
  res.json({ ok: true });
});

export default r;
