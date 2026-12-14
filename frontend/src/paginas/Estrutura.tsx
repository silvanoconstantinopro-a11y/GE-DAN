import { dataPt, post } from '../api';
import { useState } from 'react';
import { useSessao } from '../App';
import { Crud } from '../crud';
import { Abas, Etiqueta, Modal, Pagina, Tabela, useAccao, useDados, type Campo } from '../ui';
import { F_ANO, F_CLASSE, F_TURMA } from './comum';

const NOME: Campo = { n: 'nome', r: 'Nome', req: true };
const F_DISC = { url: '/disciplinas', rotulo: 'nome' };
const F_PROF = { url: '/professores', rotulo: 'nome' };
const CICLOS: [string, string][] = [['pre', 'Iniciação'], ['primario1', 'Primário · I ciclo'], ['primario2', 'Primário · II ciclo'], ['primario3', 'Primário · III ciclo'], ['secundario1', 'Secundário · I ciclo'], ['secundario2', 'Secundário · II ciclo']];

export function Estrutura() {
  const { pode } = useSessao();
  const accao = useAccao();
  const editar = pode('estrutura:editar');
  const [turma, setTurma] = useState<any>(null);
  return (
    <Pagina titulo="Estrutura académica">
      <Abas abas={[
        ['Anos lectivos', () => <Crud titulo="Anos lectivos" url="/anos" editar={editar}
          colunas={[{ k: 'designacao', t: 'Ano' }, { k: 'data_inicio', t: 'Início', r: (l) => dataPt(l.data_inicio) }, { k: 'data_fim', t: 'Fim', r: (l) => dataPt(l.data_fim) }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }]}
          campos={[{ n: 'designacao', r: 'Designação (ex.: 2026/2027)', req: true }, { n: 'data_inicio', r: 'Início', t: 'date', req: true }, { n: 'data_fim', r: 'Fim', t: 'date', req: true }]}
          accoes={(l, recarregar) => <>
            {editar && l.estado === 'planeado' && <button onClick={async () => { if (await accao(() => post(`/anos/${l.id}/actual`), 'Ano actual definido.')) recarregar(); }}>Tornar actual</button>}
            {(editar || pode('pautas:validar')) && l.estado !== 'encerrado' && <button className="perigo" onClick={async () => { if (confirm(`Encerrar ${l.designacao}? Os dados passam a ser só de consulta e não se pode reabrir.`) && (await accao(() => post(`/anos/${l.id}/encerrar`), 'Ano encerrado.'))) recarregar(); }}>Encerrar</button>}
          </>} />],
        ['Trimestres', () => <Crud titulo="Trimestres" url="/periodos" editar={editar} eliminar filtros={[{ n: 'ano', r: 'Ano lectivo', opcoes: F_ANO }]}
          colunas={[{ k: 'ano', t: 'Ano' }, { k: 'numero', t: 'Trimestre', c: true }, { k: 'data_inicio', t: 'Início', r: (l) => dataPt(l.data_inicio) }, { k: 'data_fim', t: 'Fim', r: (l) => dataPt(l.data_fim) }]}
          campos={[{ n: 'ano_lectivo_id', r: 'Ano lectivo', opcoes: F_ANO, req: true }, { n: 'numero', r: 'Trimestre', opcoes: [[1, 'I'], [2, 'II'], [3, 'III']], req: true }, { n: 'data_inicio', r: 'Início', t: 'date', req: true }, { n: 'data_fim', r: 'Fim', t: 'date', req: true }]} />],
        ['Turmas', () => <>
          <Crud titulo="Turmas" url="/turmas" editar={editar} eliminar pesquisa filtros={[{ n: 'ano', r: 'Ano lectivo', opcoes: F_ANO }, { n: 'classe', r: 'Classe', opcoes: F_CLASSE }]}
            colunas={[{ k: 'codigo', t: 'Código' }, { k: 'ano', t: 'Ano' }, { k: 'classe', t: 'Classe' }, { k: 'turno', t: 'Turno' }, { k: 'sala', t: 'Sala' }, { k: 'director', t: 'Director de turma' }, { k: 'ocupadas', t: 'Alunos', c: true, r: (l) => `${l.ocupadas}/${l.capacidade}` }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }]}
            campos={[{ n: 'codigo', r: 'Código da turma', req: true }, { n: 'ano_lectivo_id', r: 'Ano lectivo', opcoes: F_ANO, req: true }, { n: 'classe_id', r: 'Classe (e curso)', opcoes: F_CLASSE, req: true }, { n: 'turno_id', r: 'Turno', opcoes: { url: '/turnos', rotulo: 'nome' }, req: true },
              { n: 'sala_id', r: 'Sala', opcoes: { url: '/salas', rotulo: (s) => `${s.nome} (${s.capacidade})` } }, { n: 'director_id', r: 'Director de turma', opcoes: F_PROF }, { n: 'capacidade', r: 'Capacidade', t: 'number', req: true }, { n: 'estado', r: 'Estado', opcoes: [['activa', 'Activa'], ['inactiva', 'Inactiva']] }]}
            accoes={(l) => <button onClick={() => setTurma(l)}>Alunos</button>} />
          {turma && <ListaTurma turma={turma} fechar={() => setTurma(null)} />}
        </>],
        ['Professores por turma', () => <Crud titulo="Atribuição de disciplinas" url="/atribuicoes" editar={editar} eliminar filtros={[{ n: 'turma', r: 'Turma', opcoes: F_TURMA }]}
          colunas={[{ k: 'turma', t: 'Turma' }, { k: 'disciplina', t: 'Disciplina' }, { k: 'professor', t: 'Professor' }]}
          campos={[{ n: 'turma_id', r: 'Turma', opcoes: F_TURMA, req: true }, { n: 'disciplina_id', r: 'Disciplina', opcoes: F_DISC, req: true }, { n: 'professor_id', r: 'Professor', opcoes: F_PROF, req: true }]} />],
        ['Classes', () => <Crud titulo="Classes" url="/classes" editar={editar} eliminar pesquisa
          colunas={[{ k: 'nome', t: 'Classe' }, { k: 'nivel', t: 'Nível', c: true }, { k: 'ciclo', t: 'Ciclo', r: (l) => CICLOS.find((c) => c[0] === l.ciclo)?.[1] }, { k: 'curso', t: 'Curso' }]}
          campos={[NOME, { n: 'nivel', r: 'Nível (0 = Iniciação)', t: 'number', req: true }, { n: 'ciclo', r: 'Ciclo', opcoes: CICLOS, req: true }, { n: 'curso_id', r: 'Curso (II ciclo)', opcoes: { url: '/cursos', rotulo: 'nome' } }]} />],
        ['Cursos', () => <Crud titulo="Cursos" url="/cursos" editar={editar} eliminar colunas={[{ k: 'codigo', t: 'Código' }, { k: 'nome', t: 'Nome' }]} campos={[{ n: 'codigo', r: 'Código', req: true }, NOME]} />],
        ['Disciplinas', () => <Crud titulo="Disciplinas" url="/disciplinas" editar={editar} eliminar pesquisa colunas={[{ k: 'codigo', t: 'Sigla' }, { k: 'nome', t: 'Disciplina' }]} campos={[{ n: 'codigo', r: 'Sigla', req: true }, NOME]} />],
        ['Plano curricular', () => <>
          <p className="nota-info">O plano inicial é um ponto de partida. Confirme disciplinas, tempos semanais e disciplinas específicas com a Área Pedagógica.</p>
          <Crud titulo="Disciplinas por classe" url="/plano" editar={editar} eliminar filtros={[{ n: 'classe', r: 'Classe', opcoes: F_CLASSE }]}
            colunas={[{ k: 'classe', t: 'Classe' }, { k: 'disciplina', t: 'Disciplina' }, { k: 'tempos_semanais', t: 'Tempos/semana', c: true }, { k: 'especifica', t: 'Específica', c: true, r: (l) => (l.especifica ? 'Sim' : '') }]}
            campos={[{ n: 'classe_id', r: 'Classe', opcoes: F_CLASSE, req: true }, { n: 'disciplina_id', r: 'Disciplina', opcoes: F_DISC, req: true }, { n: 'tempos_semanais', r: 'Tempos semanais', t: 'number', req: true }, { n: 'especifica', r: 'Disciplina específica do curso', t: 'checkbox' }]} />
        </>],
        ['Salas', () => <Crud titulo="Salas" url="/salas" editar={editar} eliminar colunas={[{ k: 'nome', t: 'Sala' }, { k: 'capacidade', t: 'Capacidade', c: true }, { k: 'ocupacao', t: 'Ocupação no ano actual' }]} campos={[NOME, { n: 'capacidade', r: 'Capacidade', t: 'number', req: true }]} />],
        ['Turnos', () => <Crud titulo="Turnos" url="/turnos" editar={editar} eliminar colunas={[{ k: 'nome', t: 'Turno' }, { k: 'hora_inicio', t: 'Início', r: (l) => l.hora_inicio.slice(0, 5) }, { k: 'duracao_tempo', t: 'Minutos por tempo', c: true }, { k: 'intervalo_minutos', t: 'Intervalo', c: true }]}
          campos={[NOME, { n: 'hora_inicio', r: 'Hora de início', t: 'time', req: true }, { n: 'duracao_tempo', r: 'Duração do tempo (min)', t: 'number' }, { n: 'intervalo_minutos', r: 'Intervalo (min)', t: 'number' }]} />],
      ]} />
    </Pagina>
  );
}

function ListaTurma({ turma, fechar }) {
  const { dados } = useDados<any[]>(`/turmas/${turma.id}/alunos`);
  return (
    <Modal titulo={`Alunos da turma ${turma.codigo}`} fechar={fechar}>
      <Tabela linhas={dados} colunas={[{ k: 'numero_processo', t: 'Processo' }, { k: 'nome', t: 'Nome' }, { k: 'sexo', t: 'Sexo', c: true }, { k: 'estado', t: 'Matrícula', r: (l) => <Etiqueta v={l.estado} /> }]} />
    </Modal>
  );
}

export function Pessoal() {
  const { pode } = useSessao();
  const accao = useAccao();
  const editar = pode('pessoal:editar');
  return (
    <Pagina titulo="Professores e funcionários">
      <Abas abas={[
        ['Funcionários', () => <Crud titulo="Funcionários" url="/funcionarios" editar={editar} pesquisa
          colunas={[{ k: 'numero', t: 'Número' }, { k: 'nome', t: 'Nome' }, { k: 'cargo', t: 'Cargo' }, { k: 'departamento', t: 'Departamento' }, { k: 'telefone', t: 'Telefone' }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }]}
          campos={[{ n: 'numero', r: 'Número de funcionário', req: true }, { n: 'nome', r: 'Nome', req: true }, { n: 'bi', r: 'BI' }, { n: 'telefone', r: 'Telefone' }, { n: 'email', r: 'E-mail', t: 'email' }, { n: 'endereco', r: 'Morada' },
            { n: 'cargo_id', r: 'Cargo', opcoes: { url: '/cargos', rotulo: 'nome' } }, { n: 'departamento_id', r: 'Departamento', opcoes: { url: '/departamentos', rotulo: 'nome' } }, { n: 'data_admissao', r: 'Admissão', t: 'date' }, { n: 'estado', r: 'Estado', opcoes: [['activo', 'Activo'], ['licenca', 'Licença'], ['suspenso', 'Suspenso'], ['desligado', 'Desligado']] }]}
          accoes={(l, recarregar) => !l.usuario_id && pode('usuarios:editar') && <button onClick={async () => {
            const perfil = prompt('Perfil da conta: professor, secretaria, pedagogica, tesouraria ou direccao', 'professor');
            if (perfil && (await accao(async () => { const r = await post('/contas', { tipo: 'funcionario', id: l.id, perfis: [perfil.trim()] }); alert(`Utilizador: ${r.login}\nPalavra-passe temporária: ${r.senhaTemporaria}\n\nAnote agora: não volta a ser mostrada.`); }))) recarregar();
          }}>Criar acesso</button>} />],
        ['Professores', () => <Crud titulo="Professores" url="/professores" editar={editar || pode('estrutura:editar')} eliminar pesquisa
          colunas={[{ k: 'codigo', t: 'Código' }, { k: 'nome', t: 'Nome' }, { k: 'especialidade', t: 'Especialidade' }, { k: 'formacao', t: 'Formação' }, { k: 'atribuicoes', t: 'Disciplinas e turmas' }]}
          campos={[{ n: 'funcionario_id', r: 'Funcionário', opcoes: { url: '/funcionarios', rotulo: (f) => `${f.nome} (${f.numero})` }, req: true, largo: true }, { n: 'formacao', r: 'Formação' }, { n: 'especialidade', r: 'Especialidade' }]} />],
        ['Departamentos', () => <Crud titulo="Departamentos" url="/departamentos" editar={editar} eliminar colunas={[{ k: 'nome', t: 'Nome' }]} campos={[NOME]} />],
        ['Cargos', () => <Crud titulo="Cargos" url="/cargos" editar={editar} eliminar colunas={[{ k: 'nome', t: 'Nome' }]} campos={[NOME]} />],
      ]} />
    </Pagina>
  );
}
