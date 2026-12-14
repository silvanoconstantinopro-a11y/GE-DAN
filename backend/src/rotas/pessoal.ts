import { Router } from 'express';
import { z } from 'zod';
import { crud, dataOpc, id, idOpc, texto, textoOpc } from '../crud.js';

const r = Router();
const ver = ['pessoal:ver'];
const editar = ['pessoal:editar'];

r.use('/departamentos', crud({ tabela: 'departamentos', ver, editar, eliminar: true, ordem: 'nome', esquema: z.object({ nome: texto(60) }) }));
r.use('/cargos', crud({ tabela: 'cargos', ver, editar, eliminar: true, ordem: 'nome', esquema: z.object({ nome: texto(60) }) }));
r.use('/funcionarios', crud({
  tabela: 'funcionarios', ver, editar, ordem: 'nome', pesquisa: ['x.nome', 'x.numero', 'x.bi'], filtros: { estado: 'x.estado' },
  select: `SELECT x.*, c.nome AS cargo, d.nome AS departamento FROM funcionarios x
             LEFT JOIN cargos c ON c.id=x.cargo_id LEFT JOIN departamentos d ON d.id=x.departamento_id`,
  esquema: z.object({
    numero: texto(20), nome: texto(), bi: textoOpc(30), telefone: textoOpc(40), email: textoOpc(), endereco: textoOpc(),
    cargo_id: idOpc, departamento_id: idOpc, data_admissao: dataOpc,
    estado: z.enum(['activo', 'licenca', 'suspenso', 'desligado']).optional(),
  }),
}));
r.use('/professores', crud({
  tabela: 'professores', ver: [...ver, 'estrutura:ver'], editar: [...editar, 'estrutura:editar'], eliminar: true, ordem: 'nome', pesquisa: ['f.nome', 'f.numero'],
  select: `SELECT x.*, f.nome, f.numero AS codigo, f.telefone, f.estado,
             (SELECT string_agg(d.codigo || ' · ' || t.codigo, ', ' ORDER BY t.codigo) FROM atribuicoes a
                JOIN turmas t ON t.id=a.turma_id JOIN anos_lectivos an ON an.id=t.ano_lectivo_id AND an.estado='actual'
                JOIN disciplinas d ON d.id=a.disciplina_id WHERE a.professor_id=x.id) AS atribuicoes
           FROM professores x JOIN funcionarios f ON f.id=x.funcionario_id`,
  esquema: z.object({ funcionario_id: id, formacao: textoOpc(), especialidade: textoOpc() }),
}));
export default r;
