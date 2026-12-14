import { useState } from 'react';
import { dataPt, post, put } from '../api';
import { useSessao } from '../App';
import { Crud } from '../crud';
import { Abas, Baixar, Cartao, EscolherAluno, Escolha, Etiqueta, Formulario, Modal, Pagina, Paginacao, Tabela, useAccao, useAviso, useDados } from '../ui';
import { F_ANO, F_CLASSE, F_TURMA, SEXO } from './comum';

function Detalhe({ id, fechar }: { id: number; fechar: () => void }) {
  const { pode } = useSessao();
  const accao = useAccao();
  const avisar = useAviso();
  const { dados: m, recarregar } = useDados<any>(`/matriculas/${id}`);
  const [op, setOp] = useState('');
  if (!m) return null;
  const activa = ['pendente', 'confirmada', 'condicional'].includes(m.estado);
  const editar = pode('matriculas:editar');
  const feito = () => { setOp(''); recarregar(); };
  return (
    <Modal titulo={`${m.aluno} · ${m.numero_processo}`} fechar={fechar} largo>
      <p>{m.ano} · {m.classe} · {m.turma ?? 'sem turma'} · <Etiqueta v={m.estado} /> {m.motivo && <span className="suave">({m.motivo})</span>}</p>
      {m.disciplinasEmAtraso.length > 0 && <p className="nota-info">Disciplinas em atraso (exame extraordinário): {m.disciplinasEmAtraso.join(', ')}</p>}
      <h3>Documentos entregues</h3>
      {m.documentos.map((d) => (
        <label key={d.tipo} className="caixa"><input type="checkbox" checked={d.entregue} disabled={!editar || !activa}
          onChange={async (e) => { await accao(() => put(`/matriculas/${id}/documentos`, { documentos: [{ tipo: d.tipo, entregue: e.target.checked }] })); recarregar(); }} /> {d.tipo}</label>
      ))}
      <div className="linha" style={{ marginTop: 16 }}>
        <Baixar url={`/matriculas/${id}/comprovativo.pdf`}>Ficha e comprovativo (PDF)</Baixar>
        {activa && m.estado !== 'confirmada' && <button className="primario" onClick={() => accao(async () => {
          const r = await post(`/matriculas/${id}/confirmar`);
          avisar(r.estado === 'confirmada' ? 'Matrícula confirmada.' : `Ficou condicional: ${r.motivos.join('; ')}`, r.estado === 'confirmada' ? 'ok' : 'erro');
          recarregar();
        })}>Confirmar</button>}
        {activa && <><button onClick={() => setOp('turma')}>{m.turma ? 'Mudar de turma' : 'Atribuir turma'}</button><button onClick={() => setOp('saida')}>Transferência / desistência</button><button className="perigo" onClick={() => setOp('anular')}>Anular</button></>}
      </div>
      {op === 'turma' && <Formulario botao="Guardar turma" limparVazios campos={[{ n: 'turma_id', r: 'Turma', req: true, opcoes: { url: `/turmas?ano=${m.ano_lectivo_id}&classe=${m.classe_id}`, rotulo: (t) => `${t.codigo} (${t.ocupadas}/${t.capacidade})` } }, { n: 'motivo', r: 'Motivo (obrigatório na mudança)' }]}
        enviar={async (v) => { if (await accao(() => post(`/matriculas/${id}/turma`, v), 'Turma atribuída.')) feito(); }} />}
      {op === 'saida' && <Formulario botao="Registar saída" campos={[{ n: 'tipo', r: 'Tipo', req: true, opcoes: [['saida', 'Transferência para outra escola'], ['desistencia', 'Desistência']] }, { n: 'escola_externa', r: 'Escola de destino' }, { n: 'motivo', r: 'Motivo', t: 'textarea', req: true }]}
        enviar={async (v) => { if (await accao(() => post(`/matriculas/${id}/saida`, v), 'Registado.')) feito(); }} />}
      {op === 'anular' && <Formulario botao="Anular matrícula" campos={[{ n: 'motivo', r: 'Motivo da anulação', t: 'textarea', req: true }]}
        enviar={async (v) => { if (await accao(() => post(`/matriculas/${id}/anular`, v), 'Matrícula anulada.')) feito(); }} />}
    </Modal>
  );
}

function Lista() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [f, setF] = useState({ q: '', ano: '', turma: '', estado: '' });
  const [pagina, setPagina] = useState(1);
  const [aberto, setAberto] = useState(0);
  const [nova, setNova] = useState(false);
  const [aluno, setAluno] = useState<any>(null);
  const { dados, recarregar } = useDados<any>(`/matriculas?pagina=${pagina}&${new URLSearchParams(f)}`);
  const mudar = (k: string) => (v: string) => { setF({ ...f, [k]: v }); setPagina(1); };
  return (
    <Cartao titulo="Matrículas" accoes={(pode('matriculas:editar') || pode('matriculas:validar')) && <button className="primario" onClick={() => { setAluno(null); setNova(true); }}>Nova matrícula</button>}>
      <div className="filtros">
        <label className="filtro"><span>Aluno</span><input type="search" value={f.q} onChange={(e) => mudar('q')(e.target.value)} /></label>
        <Escolha rotulo="Ano lectivo" opcoes={F_ANO} valor={f.ano} mudar={mudar('ano')} />
        <Escolha rotulo="Turma" opcoes={F_TURMA} valor={f.turma} mudar={mudar('turma')} />
        <Escolha rotulo="Estado" valor={f.estado} mudar={mudar('estado')} opcoes={['pendente', 'confirmada', 'condicional', 'anulada', 'transferida', 'desistente'].map((x) => [x, x])} />
      </div>
      <Tabela linhas={dados?.itens} aoClicar={(l) => setAberto(l.id)} colunas={[
        { k: 'numero_processo', t: 'Processo' }, { k: 'aluno', t: 'Aluno' }, { k: 'ano', t: 'Ano' }, { k: 'classe', t: 'Classe' }, { k: 'turma', t: 'Turma' },
        { k: 'data', t: 'Data', r: (l) => dataPt(l.data) }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }, { k: 'x', t: '', r: (l) => <button onClick={() => setAberto(l.id)}>Abrir</button> },
      ]} />
      {dados && <Paginacao total={dados.total} pagina={pagina} mudar={setPagina} />}
      {aberto > 0 && <Detalhe id={aberto} fechar={() => { setAberto(0); recarregar(); }} />}
      {nova && (
        <Modal titulo="Nova matrícula" fechar={() => setNova(false)}>
          <Formulario limparVazios campos={[
            { n: 'ano_lectivo_id', r: 'Ano lectivo', opcoes: F_ANO, req: true }, { n: 'tipo', r: 'Tipo', opcoes: [['nova', 'Nova'], ['confirmacao', 'Confirmação'], ['transferencia', 'Transferência de entrada']], req: true },
            { n: 'classe_id', r: 'Classe', opcoes: F_CLASSE, req: true }, { n: 'turma_id', r: 'Turma (opcional)', opcoes: F_TURMA },
            ...(pode('matriculas:validar') ? [{ n: 'excepcao', r: 'Excepção autorizada pela Direcção', t: 'checkbox' as const }] : []), { n: 'motivo', r: 'Motivo / observação', largo: true },
          ]} inicial={{ tipo: 'nova' }} enviar={async (v) => {
            if (!aluno) return void accao(async () => { throw new Error('Escolha o aluno.'); });
            if (await accao(() => post('/matriculas', { ...v, estudante_id: aluno.id }), 'Matrícula registada.')) { setNova(false); recarregar(); }
          }}><EscolherAluno escolher={setAluno} /></Formulario>
        </Modal>
      )}
    </Cartao>
  );
}

function Candidaturas() {
  const { pode } = useSessao();
  const accao = useAccao();
  return (
    <Crud titulo="Candidaturas" url="/inscricoes" editar={pode('matriculas:editar')} pesquisa
      filtros={[{ n: 'ano', r: 'Ano lectivo', opcoes: F_ANO }, { n: 'classe', r: 'Classe', opcoes: F_CLASSE }, { n: 'estado', r: 'Estado', opcoes: [['pendente', 'Pendente'], ['admitido', 'Admitido'], ['nao_admitido', 'Não admitido'], ['matriculado', 'Matriculado']] }]}
      colunas={[{ k: 'nome', t: 'Candidato' }, { k: 'classe', t: 'Classe' }, { k: 'ano', t: 'Ano' }, { k: 'nota_anterior', t: 'Nota anterior', c: true }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }]}
      campos={[{ n: 'ano_lectivo_id', r: 'Ano lectivo', opcoes: F_ANO, req: true }, { n: 'classe_id', r: 'Classe pretendida', opcoes: F_CLASSE, req: true }, { n: 'nome', r: 'Nome', req: true, largo: true }, SEXO,
        { n: 'data_nascimento', r: 'Data de nascimento', t: 'date', req: true }, { n: 'bi', r: 'BI ou cédula' }, { n: 'nota_anterior', r: 'Nota da classe anterior', t: 'number' },
        { n: 'encarregado_nome', r: 'Encarregado' }, { n: 'encarregado_telefone', r: 'Telefone do encarregado' }, { n: 'estado', r: 'Decisão', opcoes: [['pendente', 'Pendente'], ['admitido', 'Admitido'], ['nao_admitido', 'Não admitido']] }]}
      topo={(_r, f) => f.ano && f.classe ? <Baixar url={`/inscricoes/lista.pdf?ano=${f.ano}&classe=${f.classe}`}>Lista de admitidos (PDF)</Baixar> : <span className="suave">Filtre ano e classe para a lista</span>}
      accoes={(l, recarregar) => l.estado === 'admitido' && pode('matriculas:editar') && <button onClick={async () => { if (await accao(() => post(`/inscricoes/${l.id}/matricular`), 'Candidato matriculado.')) recarregar(); }}>Matricular</button>} />
  );
}

function Reconfirmacao() {
  const accao = useAccao();
  const [res, setRes] = useState<any>(null);
  return (
    <Cartao titulo="Re-confirmação automática dos alunos internos">
      <p className="suave">Cria as confirmações a partir dos resultados finais do ano anterior. O período de confirmações tem de estar aberto.</p>
      <Formulario botao="Gerar confirmações" campos={[{ n: 'ano_origem_id', r: 'Ano de origem', opcoes: F_ANO, req: true }, { n: 'ano_destino_id', r: 'Ano de destino', opcoes: F_ANO, req: true }]}
        enviar={async (v) => { await accao(async () => setRes(await post('/matriculas/reconfirmar', v))); }} />
      {res && <><p><strong>{res.criadas}</strong> confirmação(ões) criada(s).</p><Tabela linhas={res.ignoradas} vazio="Nenhum aluno ficou por tratar." colunas={[{ k: 'aluno', t: 'Aluno' }, { k: 'motivo', t: 'Por tratar manualmente' }]} /></>}
    </Cartao>
  );
}

export function Matriculas() {
  const { pode } = useSessao();
  return (
    <Pagina titulo="Matrículas e confirmações">
      <Abas abas={[
        ['Matrículas', () => <Lista />],
        ['Candidaturas', () => <Candidaturas />],
        pode('matriculas:editar') && ['Re-confirmação', () => <Reconfirmacao />],
        ['Períodos', () => <Crud titulo="Períodos de matrícula e confirmação" url="/periodos-matricula" editar={pode('matriculas:editar')} eliminar
          colunas={[{ k: 'ano', t: 'Ano' }, { k: 'tipo', t: 'Tipo' }, { k: 'data_inicio', t: 'Início', r: (l) => dataPt(l.data_inicio) }, { k: 'data_fim', t: 'Fim', r: (l) => dataPt(l.data_fim) }, { k: 'activo', t: 'Activo', r: (l) => (l.activo ? 'Sim' : 'Não') }]}
          campos={[{ n: 'ano_lectivo_id', r: 'Ano lectivo', opcoes: F_ANO, req: true }, { n: 'tipo', r: 'Tipo', opcoes: [['matricula', 'Matrículas'], ['confirmacao', 'Confirmações']], req: true }, { n: 'data_inicio', r: 'Início', t: 'date', req: true }, { n: 'data_fim', r: 'Fim', t: 'date', req: true }, { n: 'activo', r: 'Activo', t: 'checkbox' }]} />],
      ]} />
    </Pagina>
  );
}
