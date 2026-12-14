import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataHora, post } from '../api';
import { useSessao } from '../App';
import { Baixar, Cartao, Escolha, Formulario, Modal, Pagina, Tabela, useAccao, useDados } from '../ui';
import { F_ANO, F_TURMA } from './comum';

export function Painel() {
  const { sessao } = useSessao();
  const { dados } = useDados<any>('/painel');
  return (
    <Pagina titulo={`Bem-vindo(a), ${sessao.nome.split(' ')[0]}`}>
      {dados && !dados.ano && <p className="nota-info">Ainda não há um ano lectivo actual. Crie-o em Estrutura académica → Anos lectivos e escolha “Tornar actual”.</p>}
      {dados?.ano && <p className="suave">Ano lectivo {dados.ano}</p>}
      <div className="cartoes">
        {dados?.cartoes.map((c) => <Link className="indicador" key={c.titulo} to={c.ligacao}><span>{c.titulo}</span><strong>{c.valor.toLocaleString('pt-PT')}</strong></Link>)}
      </div>
      {dados?.blocos.map((b) => b.linhas.length > 0 && (
        <Cartao key={b.titulo} titulo={b.titulo}>
          <div className="barras">
            {b.linhas.map((l) => <div key={l.rotulo}><span>{l.rotulo}</span><span><i style={{ width: `${(100 * l.valor) / Math.max(...b.linhas.map((x) => x.valor))}%` }} /></span><strong>{l.valor}</strong></div>)}
          </div>
        </Cartao>
      ))}
      {dados?.actividade.length > 0 && (
        <Cartao titulo="Actividade recente">
          <Tabela linhas={dados.actividade} colunas={[
            { k: 'criado_em', t: 'Quando', r: (l) => dataHora(l.criado_em) }, { k: 'utilizador', t: 'Quem', r: (l) => l.utilizador ?? 'Sistema' },
            { k: 'acao', t: 'Operação', r: (l) => ({ INSERT: 'Criação', UPDATE: 'Alteração', DELETE: 'Eliminação' } as Record<string, string>)[l.acao] ?? l.acao }, { k: 'entidade', t: 'Registo' }]} />
        </Cartao>
      )}
    </Pagina>
  );
}

export function Comunicados() {
  const { pode, actualizar } = useSessao();
  const accao = useAccao();
  const [novo, setNovo] = useState(false);
  const { dados, recarregar } = useDados<any[]>('/comunicados');
  const { dados: notificacoes } = useDados<any[]>('/notificacoes');
  useEffect(() => { if (notificacoes?.some((n) => !n.lida)) post('/notificacoes/lidas').then(actualizar); }, [notificacoes]);
  const editar = pode('comunicados:editar');
  return (
    <Pagina titulo="Comunicados e notificações" accoes={editar && <button className="primario" onClick={() => setNovo(true)}>Novo comunicado</button>}>
      {notificacoes && notificacoes.length > 0 && (
        <Cartao titulo="As minhas notificações">
          <Tabela linhas={notificacoes} colunas={[{ k: 'criada_em', t: 'Data', r: (l) => dataHora(l.criada_em) }, { k: 'titulo', t: 'Assunto', r: (l) => (l.lida ? l.titulo : <strong>{l.titulo}</strong>) }, { k: 'mensagem', t: 'Mensagem' }]} />
        </Cartao>
      )}
      {dados?.length === 0 && <p className="vazio">Sem comunicados.</p>}
      {dados?.map((c) => (
        <Cartao key={c.id} titulo={c.titulo} accoes={<><span className="suave">{dataHora(c.criado_em)} · {c.turma ?? c.publico}{!c.activo && ' · arquivado'}</span>
          {editar && c.activo && <button onClick={async () => { if (await accao(() => post(`/comunicados/${c.id}/arquivar`))) recarregar(); }}>Arquivar</button>}</>}>
          <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{c.conteudo}</p>
        </Cartao>
      ))}
      {novo && (
        <Modal titulo="Novo comunicado" fechar={() => setNovo(false)}>
          <Formulario botao="Publicar" limparVazios campos={[{ n: 'titulo', r: 'Título', req: true, largo: true }, { n: 'publico', r: 'Destinatários', req: true, opcoes: [['todos', 'Todos'], ['professores', 'Professores'], ['alunos', 'Alunos'], ['encarregados', 'Encarregados'], ['funcionarios', 'Funcionários'], ['turma', 'Uma turma']] }, { n: 'turma_id', r: 'Turma (se aplicável)', opcoes: F_TURMA }, { n: 'conteudo', r: 'Mensagem', t: 'textarea', req: true }]}
            enviar={async (v) => { if (await accao(() => post('/comunicados', v), 'Publicado.')) { setNovo(false); recarregar(); } }} />
        </Modal>
      )}
    </Pagina>
  );
}

export function Relatorios() {
  const { dados: lista } = useDados<any[]>('/relatorios');
  const [codigo, setCodigo] = useState('');
  const [ano, setAno] = useState('');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const params = new URLSearchParams(Object.entries({ ano, de, ate }).filter(([, v]) => v));
  const { dados, erro } = useDados<any>(codigo ? `/relatorios/${codigo}?${params}` : null);
  return (
    <Pagina titulo="Relatórios">
      <div className="filtros">
        <Escolha rotulo="Relatório" valor={codigo} mudar={setCodigo} vazio="— escolher —" opcoes={lista?.map((r) => [r.codigo, r.titulo]) ?? []} />
        <Escolha rotulo="Ano lectivo" opcoes={F_ANO} valor={ano} mudar={setAno} />
        <label className="filtro"><span>De</span><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></label>
        <label className="filtro"><span>Até</span><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
      </div>
      {erro && <p className="erro">{erro}</p>}
      {codigo && dados && (
        <Cartao titulo={dados.titulo} accoes={<><Baixar url={`/relatorios/${codigo}?${params}&formato=pdf`}>PDF</Baixar><Baixar url={`/relatorios/${codigo}?${params}&formato=xlsx`}>Excel</Baixar></>}>
          <Tabela linhas={dados.linhas.map((l, i) => ({ id: i, l }))} colunas={dados.colunas.map((t, j) => ({ k: t, t, r: (x) => x.l[j] ?? '—' }))} />
        </Cartao>
      )}
    </Pagina>
  );
}
