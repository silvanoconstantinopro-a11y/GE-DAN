import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apagar, ErroApi, dataPt, emBase64, kz, post, put } from '../api';
import { useSessao } from '../App';
import { Crud } from '../crud';
import { Abas, Baixar, Cartao, Escolha, Etiqueta, Formulario, Modal, Pagina, Paginacao, Tabela, useAccao, useAviso, useDados, type Campo } from '../ui';
import { SEXO } from './comum';

const CAMPOS: Campo[] = [
  { n: 'nome', r: 'Nome completo', req: true, largo: true }, SEXO, { n: 'data_nascimento', r: 'Data de nascimento', t: 'date', req: true },
  { n: 'bi', r: 'BI ou cédula', ajuda: 'Se ainda não tiver, deixe vazio (fica pendente).' }, { n: 'naturalidade', r: 'Naturalidade' },
  { n: 'nacionalidade', r: 'Nacionalidade' }, { n: 'telefone', r: 'Telefone' }, { n: 'nome_pai', r: 'Nome do pai' }, { n: 'nome_mae', r: 'Nome da mãe' },
  { n: 'endereco', r: 'Morada', largo: true }, { n: 'email', r: 'E-mail', t: 'email' },
];

function AlunosLista() {
  const { pode } = useSessao();
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('');
  const [pagina, setPagina] = useState(1);
  const [novo, setNovo] = useState(false);
  const ir = useNavigate();
  const avisar = useAviso();
  const { dados, erro } = useDados<any>(`/alunos?pagina=${pagina}&q=${encodeURIComponent(q)}&estado=${estado}`);
  const criar = async (v) => {
    try {
      const r = await post('/alunos', v);
      ir(`/alunos/${r.id}`);
    } catch (e: any) {
      if ((e as ErroApi).codigo === 'DUPLICADO' && confirm(`${e.message}\n\nCriar mesmo assim?`)) await criar({ ...v, forcar: true });
      else avisar(e.message, 'erro');
    }
  };
  return (
    <Cartao titulo="Alunos" accoes={pode('alunos:editar') && <button className="primario" onClick={() => setNovo(true)}>Novo aluno</button>}>
      <div className="filtros">
        <label className="filtro"><span>Nome, n.º de processo ou BI</span><input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPagina(1); }} /></label>
        <Escolha rotulo="Estado" valor={estado} mudar={(v) => { setEstado(v); setPagina(1); }} opcoes={[['activo', 'Activo'], ['transferido', 'Transferido'], ['desistente', 'Desistente'], ['concluido', 'Concluído']]} />
      </div>
      {erro ? <p className="erro">{erro}</p> : (
        <Tabela linhas={dados?.itens} aoClicar={(l) => ir(`/alunos/${l.id}`)} colunas={[
          { k: 'numero_processo', t: 'Processo' }, { k: 'nome', t: 'Nome', r: (l) => <Link to={`/alunos/${l.id}`}>{l.nome}</Link> }, { k: 'sexo', t: 'Sexo', c: true },
          { k: 'turma', t: 'Turma' }, { k: 'bi', t: 'BI', r: (l) => l.bi ?? <span className="etiqueta ambar">pendente</span> }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> },
        ]} />
      )}
      {dados && <Paginacao total={dados.total} pagina={pagina} mudar={setPagina} />}
      {novo && <Modal titulo="Novo aluno" fechar={() => setNovo(false)}><Formulario campos={CAMPOS} enviar={criar} /></Modal>}
    </Cartao>
  );
}

export function Alunos() {
  const { pode } = useSessao();
  return (
    <Pagina titulo="Alunos e encarregados">
      <Abas abas={[
        ['Alunos', () => <AlunosLista />],
        pode('alunos:editar') && ['Encarregados', () => <Crud titulo="Encarregados de educação" url="/encarregados" editar pesquisa
          colunas={[{ k: 'nome', t: 'Nome' }, { k: 'telefone', t: 'Telefone' }, { k: 'educandos', t: 'Educandos' }]}
          campos={[{ n: 'nome', r: 'Nome', req: true, largo: true }, { n: 'telefone', r: 'Telefone', req: true }, { n: 'bi', r: 'BI' }, { n: 'email', r: 'E-mail', t: 'email' }, { n: 'profissao', r: 'Profissão' }, { n: 'endereco', r: 'Morada', largo: true }]}
          accoes={(l, recarregar) => !l.usuario_id && <CriarConta tipo="encarregado" id={l.id} feito={recarregar} />} />],
      ]} />
    </Pagina>
  );
}

export function CriarConta({ tipo, id, feito }: { tipo: string; id: number; feito: () => void }) {
  const accao = useAccao();
  return (
    <button onClick={() => accao(async () => {
      const r = await post('/contas', { tipo, id });
      alert(`Conta criada.\n\nUtilizador: ${r.login}\nPalavra-passe temporária: ${r.senhaTemporaria}\n\nAnote agora: não volta a ser mostrada.`);
      feito();
    })}>Criar acesso</button>
  );
}

export function FichaAluno() {
  const { id } = useParams();
  const { pode } = useSessao();
  const accao = useAccao();
  const { dados: a, erro, recarregar } = useDados<any>(`/alunos/${id}`);
  const [editar, setEditar] = useState(false);
  const [enc, setEnc] = useState(false);
  if (erro) return <p className="erro">{erro}</p>;
  if (!a) return <p className="suave">A carregar…</p>;
  const editavel = pode('alunos:editar');
  return (
    <Pagina titulo={a.nome} accoes={<Link to="/alunos">← Voltar</Link>}>
      <Cartao titulo="Dados pessoais" accoes={editavel && <><button onClick={() => setEditar(true)}>Editar</button>{!a.usuario_id && <CriarConta tipo="estudante" id={a.id} feito={recarregar} />}</>}>
        <div className="linha" style={{ alignItems: 'flex-start', gap: 24 }}>
          <div>
            {a.tem_foto ? <img className="foto" src={`/api/alunos/${a.id}/foto`} alt={`Fotografia de ${a.nome}`} /> : <div className="foto vazio">Sem foto</div>}
            {editavel && <label className="suave" style={{ display: 'block', width: 104 }}><small>Carregar foto (até 500 KB)</small>
              <input type="file" accept="image/png,image/jpeg" onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f && (await accao(async () => put(`/alunos/${a.id}/foto`, { nome: f.name, conteudo: await emBase64(f) }), 'Foto guardada.'))) location.reload();
              }} /></label>}
          </div>
          <dl>
            <dt>N.º de processo</dt><dd><strong>{a.numero_processo}</strong></dd><dt>Estado</dt><dd><Etiqueta v={a.estado} /></dd>
            <dt>Sexo</dt><dd>{a.sexo}</dd><dt>Nascimento</dt><dd>{dataPt(a.data_nascimento)}</dd><dt>BI / cédula</dt><dd>{a.bi ?? 'pendente'}</dd>
            <dt>Naturalidade</dt><dd>{a.naturalidade ?? '—'}</dd><dt>Filiação</dt><dd>{[a.nome_pai, a.nome_mae].filter(Boolean).join(' e ') || '—'}</dd>
            <dt>Morada</dt><dd>{a.endereco ?? '—'}</dd><dt>Telefone</dt><dd>{a.telefone ?? '—'}</dd>
          </dl>
        </div>
      </Cartao>
      <Cartao titulo="Encarregados de educação" accoes={editavel && <button onClick={() => setEnc(true)}>Associar</button>}>
        <Tabela linhas={a.encarregados} colunas={[
          { k: 'nome', t: 'Nome' }, { k: 'parentesco', t: 'Parentesco' }, { k: 'telefone', t: 'Telefone' }, { k: 'principal', t: 'Principal', c: true, r: (l) => (l.principal ? 'Sim' : '') },
          { k: 'x', t: '', r: (l) => editavel && <button className="perigo" onClick={async () => { if (confirm('Retirar este encarregado?') && (await accao(() => apagar(`/alunos/${a.id}/encarregados/${l.id}`)))) recarregar(); }}>Retirar</button> },
        ]} />
      </Cartao>
      <Cartao titulo="Histórico académico">
        <Tabela linhas={a.historico} colunas={[{ k: 'ano_lectivo', t: 'Ano' }, { k: 'classe', t: 'Classe' }, { k: 'turma', t: 'Turma' }, { k: 'estado_matricula', t: 'Matrícula', r: (l) => <Etiqueta v={l.estado_matricula} /> }, { k: 'situacao', t: 'Resultado', r: (l) => (l.situacao ? <Etiqueta v={l.situacao} /> : '—') }, { k: 'media', t: 'Média', c: true }]} />
      </Cartao>
      {a.financeiro && <Cartao titulo="Situação financeira"><Tabela linhas={a.financeiro} colunas={[{ k: 'tipo', t: 'Tipo' }, { k: 'referencia', t: 'Referência' }, { k: 'total', t: 'Valor', r: (l) => kz(l.total) }, { k: 'vencimento', t: 'Vencimento', r: (l) => dataPt(l.vencimento) }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }]} /></Cartao>}
      {a.documentos && <Cartao titulo="Documentos emitidos"><Tabela linhas={a.documentos} colunas={[{ k: 'numero', t: 'Número' }, { k: 'tipo', t: 'Tipo', r: (l) => l.tipo.replace('_', ' ') }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }, { k: 'x', t: '', r: (l) => <Baixar url={`/documentos/${l.id}/pdf`}>PDF</Baixar> }]} /></Cartao>}
      {editar && <Modal titulo="Editar aluno" fechar={() => setEditar(false)}><Formulario campos={CAMPOS} inicial={a} enviar={async (v) => { if (await accao(() => put(`/alunos/${a.id}`, v), 'Guardado.')) { setEditar(false); recarregar(); } }} /></Modal>}
      {enc && (
        <Modal titulo="Associar encarregado" fechar={() => setEnc(false)}>
          <p className="suave">Escolha um encarregado já registado ou preencha os dados de um novo.</p>
          <Formulario limparVazios campos={[
            { n: 'encarregado_id', r: 'Encarregado já registado', opcoes: { url: '/encarregados', rotulo: (e) => `${e.nome} (${e.telefone})` }, largo: true },
            { n: 'nome', r: 'Ou novo: nome' }, { n: 'telefone', r: 'Telefone' }, { n: 'parentesco', r: 'Parentesco', req: true }, { n: 'principal', r: 'Encarregado principal', t: 'checkbox' },
          ]} enviar={async ({ nome, telefone, ...v }) => {
            const corpo = v.encarregado_id ? v : { ...v, novo: { nome, telefone } };
            if (await accao(() => post(`/alunos/${a.id}/encarregados`, corpo), 'Associado.')) { setEnc(false); recarregar(); }
          }} />
        </Modal>
      )}
    </Pagina>
  );
}
