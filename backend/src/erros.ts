import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

export class Erro extends Error {
  constructor(public estado: number, mensagem: string, public codigo?: string, public dados?: unknown) {
    super(mensagem);
  }
}
export const naoEncontrado = () => new Erro(404, 'Registo não encontrado.');
export const proibido = (m = 'Não tem permissão para esta operação.') => new Erro(403, m);

const UNICOS: Record<string, string> = {
  uma_matricula_activa: 'O aluno já tem uma matrícula activa neste ano lectivo.',
  estudantes_bi_unico: 'Já existe um aluno com este número de BI.',
  conflito_turma: 'Conflito de horário: a turma já tem aula nesse dia e tempo.',
  conflito_professor: 'Conflito de horário: o professor já tem aula nesse dia e tempo.',
  conflito_sala: 'Conflito de horário: a sala já está ocupada nesse dia e tempo.',
  usuarios_login_unico: 'Já existe um utilizador com este nome de acesso.',
  um_so_ano_actual: 'Só pode existir um ano lectivo actual.',
};

export function tratarErros(err: any, _req: Request, res: Response, _next: NextFunction) {
  const responder = (estado: number, erro: string, extra: object = {}) => res.status(estado).json({ erro, ...extra });
  if (err instanceof ZodError) {
    return responder(400, 'Dados inválidos: ' + err.issues.map((i) => `${i.path.join('.') || 'pedido'} (${i.message})`).join('; '));
  }
  if (err instanceof Erro) return responder(err.estado, err.message, { codigo: err.codigo, dados: err.dados });
  if (err?.type === 'entity.too.large') return responder(413, 'O ficheiro ou pedido é demasiado grande.');
  if (err?.type === 'entity.parse.failed') return responder(400, 'Pedido mal formado.');
  switch (err?.code) {
    case '23505': return responder(409, UNICOS[err.constraint] ?? 'Já existe um registo com estes dados.');
    case '23503': return responder(409, 'O registo está ligado a outros dados (ou refere um registo inexistente).');
    case '23502': return responder(400, `Falta um campo obrigatório: ${err.column}.`);
    case '23514': return responder(400, 'Valor fora do permitido.');
    case 'P0001': return responder(409, err.message); // regras de negócio da base de dados
    case '22P02': case '22007': case '22008': case '22003': return responder(400, 'Formato de dados inválido.');
  }
  console.error(err);
  return responder(500, 'Erro interno. Tente novamente.');
}
