import { Router, type Request } from 'express';
import { z } from 'zod';
import { exigir } from './auth.js';
import { q, tx, um, type Db, type Linha } from './db.js';
import { naoEncontrado } from './erros.js';

// ---------- campos ----------
const vazio = z.literal('').transform(() => null);
export const texto = (max = 200) => z.string().trim().min(1, 'obrigatório').max(max);
export const textoOpc = (max = 200) => z.string().trim().max(max).nullable().optional().transform((v) => (v === '' ? null : v));
export const id = z.coerce.number().int().positive();
export const idOpc = z.union([z.null(), vazio, id]).optional();
export const inteiro = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
export const dinheiro = z.coerce.number().min(0).max(1_000_000_000);
export const data = z.iso.date('data inválida');
export const dataOpc = z.union([z.null(), vazio, data]).optional();
export const activo = z.boolean().optional();

interface Opcoes {
  tabela: string;
  esquema: z.ZodObject<any>;
  ver: string[];
  editar: string[];
  /** SELECT completo; a tabela principal tem o alias x. */
  select?: string;
  pesquisa?: string[];
  filtros?: Record<string, string>;
  ordem?: string;
  eliminar?: boolean;
  /** Restrição adicional por utilizador; $n é o próximo parâmetro. */
  escopo?: (req: Request, n: number) => { sql: string; valor: unknown } | null;
  antes?: (dados: Linha, req: Request, c: Db, idRegisto?: number) => Promise<void> | void;
}

export function limpar(dados: Linha, corpo: unknown) {
  // Só grava o que veio no pedido (os valores por omissão ficam a cargo da base de dados).
  return Object.fromEntries(Object.entries(dados).filter(([k, v]) => v !== undefined && k in (corpo as object)));
}

export async function inserir(c: Db, tabela: string, dados: Linha) {
  const k = Object.keys(dados);
  return (await um(`INSERT INTO ${tabela} (${k.join(',')}) VALUES (${k.map((_, i) => '$' + (i + 1))}) RETURNING *`, Object.values(dados), c))!;
}
export async function actualizar(c: Db, tabela: string, idRegisto: number, dados: Linha) {
  const k = Object.keys(dados);
  const r = k.length
    ? await um(`UPDATE ${tabela} SET ${k.map((n, i) => `${n}=$${i + 2}`)} WHERE id=$1 RETURNING *`, [idRegisto, ...Object.values(dados)], c)
    : await um(`SELECT * FROM ${tabela} WHERE id=$1`, [idRegisto], c);
  if (!r) throw naoEncontrado();
  return r;
}

export function crud(o: Opcoes) {
  const r = Router();
  const base = o.select ?? `SELECT x.* FROM ${o.tabela} x`;
  const ver = exigir(...o.ver, ...o.editar);
  const editar = exigir(...o.editar);

  r.get('/', ver, async (req, res) => {
    const cond: string[] = [];
    const p: unknown[] = [];
    const termo = String(req.query.q ?? '').trim();
    if (termo && o.pesquisa) {
      p.push(`%${termo}%`);
      cond.push('(' + o.pesquisa.map((col) => `${col} ILIKE $${p.length}`).join(' OR ') + ')');
    }
    for (const [param, col] of Object.entries(o.filtros ?? {})) {
      const v = req.query[param];
      if (typeof v === 'string' && v !== '') { p.push(v); cond.push(`${col} = $${p.length}`); }
    }
    const e = o.escopo?.(req, p.length + 1);
    if (e) { p.push(e.valor); cond.push(e.sql); }
    const limite = Math.min(Math.max(Number(req.query.limite) || 20, 1), 1000);
    const pagina = Math.max(Number(req.query.pagina) || 1, 1);
    const onde = cond.length ? ' WHERE ' + cond.join(' AND ') : '';
    const linhas = await q(
      `SELECT *, count(*) OVER() AS _total FROM (${base}${onde}) y ORDER BY ${o.ordem ?? 'id'} LIMIT ${limite} OFFSET ${(pagina - 1) * limite}`, p);
    res.json({ total: linhas[0]?._total ?? 0, itens: linhas.map(({ _total, ...l }) => l) });
  });

  r.post('/', editar, async (req, res) => {
    const dados = limpar(o.esquema.parse(req.body), req.body);
    const novo = await tx(req.u.id, async (c) => {
      await o.antes?.(dados, req, c);
      return inserir(c, o.tabela, dados);
    });
    res.status(201).json(novo);
  });

  r.put('/:id', editar, async (req, res) => {
    const n = id.parse(req.params.id);
    const dados = limpar(o.esquema.partial().parse(req.body), req.body);
    res.json(await tx(req.u.id, async (c) => {
      await o.antes?.(dados, req, c, n);
      return actualizar(c, o.tabela, n, dados);
    }));
  });

  if (o.eliminar) {
    r.delete('/:id', editar, async (req, res) => {
      const n = id.parse(req.params.id);
      await tx(req.u.id, async (c) => {
        const x = await c.query(`DELETE FROM ${o.tabela} WHERE id=$1`, [n]);
        if (!x.rowCount) throw naoEncontrado();
      });
      res.json({ ok: true });
    });
  }
  return r;
}
