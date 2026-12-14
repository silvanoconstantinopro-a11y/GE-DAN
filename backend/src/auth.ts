import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { q, um } from './db.js';
import { Erro, proibido } from './erros.js';

export interface Utilizador {
  id: number; nome: string; login: string; email: string | null;
  perfis: string[]; permissoes: string[];
  professorId: number | null;
  deveMudarSenha: boolean; totpActivo: boolean; exige2fa: boolean;
}
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { u: Utilizador } }
}

export const COOKIE = 'sige_sessao';
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const novoToken = () => randomBytes(32).toString('base64url');
export const inactividadeMin = () => Number(process.env.SESSAO_INACTIVIDADE_MIN || 30);

export function senhaTemporaria() {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 10 }, () => a[randomInt(a.length)]).join('') + randomInt(10, 99);
}

// ---------- TOTP (RFC 6238) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function novoSegredo() {
  return Array.from({ length: 32 }, () => B32[randomInt(32)]).join('');
}
export function totp(segredo: string, instante = Date.now()) {
  let bits = '';
  for (const ch of segredo) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const chave = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.floor(instante / 30000)));
  const h = createHmac('sha1', chave).update(contador).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export function totpValido(segredo: string, codigo: string) {
  return [-30000, 0, 30000].some((d) => {
    const esperado = Buffer.from(totp(segredo, Date.now() + d));
    const dado = Buffer.from(String(codigo));
    return dado.length === esperado.length && timingSafeEqual(dado, esperado);
  });
}

// ---------- Sessões e permissões ----------
export function lerCookie(req: Request, nome: string) {
  for (const parte of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) return v.join('=');
  }
}

export async function carregarUtilizador(token: string): Promise<Utilizador | undefined> {
  const s = await um(
    `UPDATE sessoes SET ultimo_uso = now()
      WHERE token_hash = $1 AND expira_em > now() AND ultimo_uso > now() - make_interval(mins => $2)
      RETURNING usuario_id`, [sha256(token), inactividadeMin()]);
  if (!s) return;
  const u = await um(
    `SELECT u.id, u.nome, u.login, u.email, u.deve_mudar_senha, u.totp_activo,
            (SELECT pr.id FROM professores pr JOIN funcionarios f ON f.id = pr.funcionario_id WHERE f.usuario_id = u.id) AS professor_id
       FROM usuarios u WHERE u.id = $1 AND u.activo`, [s.usuario_id]);
  if (!u) return;
  const perfis = await q(
    `SELECT p.codigo, p.exige_2fa, array_remove(array_agg(pm.codigo), NULL) AS permissoes
       FROM usuario_perfis up JOIN perfis p ON p.id = up.perfil_id
       LEFT JOIN perfil_permissoes pp ON pp.perfil_id = p.id
       LEFT JOIN permissoes pm ON pm.id = pp.permissao_id
      WHERE up.usuario_id = $1 GROUP BY p.id`, [u.id]);
  return {
    id: u.id, nome: u.nome, login: u.login, email: u.email, professorId: u.professor_id,
    deveMudarSenha: u.deve_mudar_senha, totpActivo: u.totp_activo,
    perfis: perfis.map((p) => p.codigo),
    permissoes: [...new Set(perfis.flatMap((p) => p.permissoes as string[]))],
    exige2fa: process.env.EXIGIR_2FA !== '0' && perfis.some((p) => p.exige_2fa),
  };
}

export async function autenticar(req: Request, _res: Response, next: NextFunction) {
  const token = lerCookie(req, COOKIE);
  const u = token ? await carregarUtilizador(token) : undefined;
  if (!u) throw new Erro(401, 'Sessão inexistente ou expirada. Entre novamente.');
  req.u = u;
  next();
}

/** Obriga a mudar a palavra-passe inicial e a activar o 2FA nos perfis de gestão. */
export function contaPronta(req: Request, _res: Response, next: NextFunction) {
  if (req.u.deveMudarSenha) throw new Erro(403, 'Mude a palavra-passe para continuar.', 'MUDAR_SENHA');
  if (req.u.exige2fa && !req.u.totpActivo) throw new Erro(403, 'Active a verificação em dois passos.', 'CONFIGURAR_2FA');
  next();
}

export const pode = (u: Utilizador, ...perms: string[]) => perms.some((p) => u.permissoes.includes(p));
export const exigir = (...perms: string[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!pode(req.u, ...perms)) throw proibido();
  next();
};

const GESTAO = ['superadmin', 'direccao', 'secretaria', 'pedagogica', 'tesouraria'];
/** Um professor sem outro perfil de gestão só vê as suas turmas (RN-09). */
export const soProfessor = (u: Utilizador) => u.perfis.includes('professor') && !u.perfis.some((p) => GESTAO.includes(p));
/** Turmas em que o professor lecciona ou é director. $n = id do professor. */
export const turmasDoProfessor = (n: number) =>
  `(SELECT turma_id FROM atribuicoes WHERE professor_id = $${n} UNION SELECT id FROM turmas WHERE director_id = $${n})`;
