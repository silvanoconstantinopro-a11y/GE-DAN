import type { Campo } from '../ui';

export const F_ANO = { url: '/anos', rotulo: 'designacao' };
export const F_CLASSE = { url: '/classes', rotulo: 'nome' };
export const F_TURMA = { url: '/turmas', rotulo: (t) => `${t.codigo} · ${t.classe} (${t.ano})` };
export const SEXO: Campo = { n: 'sexo', r: 'Sexo', opcoes: [['M', 'Masculino'], ['F', 'Feminino']], req: true };
