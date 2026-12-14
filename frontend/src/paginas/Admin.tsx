import { useState } from 'react';
import { dataHora, emBase64, post, put } from '../api';
import { useSessao } from '../App';
import { Abas, Cartao, Etiqueta, Formulario, Modal, Pagina, Paginacao, Tabela, useAccao, useDados, type Campo } from '../ui';

const mostrarSenha = (login: string, senha: string) => alert(`Utilizador: ${login}\nPalavra-passe temporária: ${senha}\n\nAnote agora: não volta a ser mostrada.`);

function Contas() {
  const { pode } = useSessao();
  const accao = useAccao();
  const editar = pode('usuarios:editar');
  const [q, setQ] = useState('');
  const [aberto, setAberto] = useState<any>(null);
  const { dados, recarregar } = useDados<any>(`/utilizadores?q=${encodeURIComponent(q)}`);
  const { dados: perfis } = useDados<any>('/perfis');
  const opcoesPerfis: [string, string][] = perfis?.perfis.map((p) => [p.codigo, p.nome]) ?? [];
  const campos: Campo[] = [
    { n: 'nome', r: 'Nome', req: true }, ...(aberto?.id ? [] : [{ n: 'login', r: 'Nome de utilizador', req: true }]),
    { n: 'email', r: 'E-mail (recuperação de acesso)', t: 'email' }, ...(aberto?.id ? [{ n: 'activo', r: 'Conta activa', t: 'checkbox' as const }] : []),
    { n: 'perfis', r: 'Perfis', t: 'multi', opcoes: opcoesPerfis },
  ];
  const operacao = async (l, op: string, mensagem: string) => {
    if (!confirm(`${mensagem} para ${l.nome}?`)) return;
    await accao(async () => { const r = await post(`/utilizadores/${l.id}/${op}`); if (r.senhaTemporaria) mostrarSenha(l.login, r.senhaTemporaria); }, 'Feito.');
    recarregar();
  };
  return (
    <Cartao titulo="Utilizadores" accoes={editar && <button className="primario" onClick={() => setAberto({})}>Novo utilizador</button>}>
      <div className="filtros"><label className="filtro"><span>Pesquisar</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label></div>
      <Tabela linhas={dados?.itens} colunas={[
        { k: 'nome', t: 'Nome' }, { k: 'login', t: 'Utilizador' }, { k: 'perfis', t: 'Perfis', r: (l) => l.perfis.join(', ') },
        { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.bloqueado ? 'bloqueado' : l.activo ? 'activo' : 'inactivo'} /> },
        { k: 'totp_activo', t: '2FA', c: true, r: (l) => (l.totp_activo ? 'Sim' : '—') }, { k: 'ultimo_acesso', t: 'Último acesso', r: (l) => dataHora(l.ultimo_acesso) },
        { k: 'x', t: '', r: (l) => editar && (
          <div className="accoes">
            <button onClick={() => setAberto(l)}>Editar</button>
            <button onClick={() => operacao(l, 'redefinir-senha', 'Gerar nova palavra-passe')}>Nova senha</button>
            {l.bloqueado && <button onClick={() => operacao(l, 'desbloquear', 'Desbloquear')}>Desbloquear</button>}
            {l.totp_activo && <button onClick={() => operacao(l, 'repor-2fa', 'Repor a verificação em dois passos')}>Repor 2FA</button>}
          </div>
        ) },
      ]} />
      {aberto && perfis && (
        <Modal titulo={aberto.id ? 'Editar utilizador' : 'Novo utilizador'} fechar={() => setAberto(null)}>
          <Formulario campos={campos} inicial={aberto} enviar={async (v) => {
            const ok = await accao(async () => {
              if (aberto.id) await put(`/utilizadores/${aberto.id}`, v);
              else { const r = await post('/utilizadores', v); mostrarSenha(r.login, r.senhaTemporaria); }
            }, 'Guardado.');
            if (ok) { setAberto(null); recarregar(); }
          }} />
        </Modal>
      )}
    </Cartao>
  );
}

function Permissoes() {
  const { pode } = useSessao();
  const accao = useAccao();
  const editar = pode('usuarios:editar');
  const { dados, recarregar } = useDados<any>('/perfis');
  if (!dados) return null;
  const alternar = async (perfil, codigo: string, ligar: boolean) => {
    const permissoes = ligar ? [...perfil.permissoes, codigo] : perfil.permissoes.filter((x) => x !== codigo);
    await accao(() => put(`/perfis/${perfil.id}/permissoes`, { permissoes }));
    recarregar();
  };
  return (
    <Cartao titulo="Perfis e permissões">
      <div className="tabela">
        <table>
          <thead><tr><th>Permissão</th>{dados.perfis.map((p) => <th key={p.id} className="centro">{p.nome}</th>)}</tr></thead>
          <tbody>
            {dados.permissoes.map((codigo) => (
              <tr key={codigo}>
                <td>{codigo}</td>
                {dados.perfis.map((p) => <td key={p.id} className="centro"><input type="checkbox" aria-label={`${p.nome}: ${codigo}`} disabled={!editar} checked={p.permissoes.includes(codigo)} onChange={(e) => alternar(p, codigo, e.target.checked)} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Cartao>
  );
}

export function Utilizadores() {
  return (
    <Pagina titulo="Utilizadores e perfis">
      <Abas abas={[['Utilizadores', () => <Contas />], ['Permissões', () => <Permissoes />]]} />
    </Pagina>
  );
}

export function Auditoria() {
  const [pagina, setPagina] = useState(1);
  const [entidade, setEntidade] = useState('');
  const [q, setQ] = useState('');
  const [detalhe, setDetalhe] = useState<any>(null);
  const { dados } = useDados<any>(`/auditoria?pagina=${pagina}&entidade=${entidade}&q=${encodeURIComponent(q)}`);
  return (
    <Pagina titulo="Auditoria">
      <Cartao>
        <div className="filtros">
          <label className="filtro"><span>Utilizador</span><input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPagina(1); }} /></label>
          <label className="filtro"><span>Entidade (ex.: notas)</span><input value={entidade} onChange={(e) => { setEntidade(e.target.value.trim()); setPagina(1); }} /></label>
        </div>
        <Tabela linhas={dados?.itens} aoClicar={setDetalhe} colunas={[
          { k: 'criado_em', t: 'Quando', r: (l) => dataHora(l.criado_em) }, { k: 'utilizador', t: 'Quem', r: (l) => l.utilizador ?? 'sistema' },
          { k: 'acao', t: 'Operação', r: (l) => ({ INSERT: 'Criação', UPDATE: 'Alteração', DELETE: 'Eliminação' })[l.acao as string] ?? l.acao },
          { k: 'entidade', t: 'Entidade' }, { k: 'entidade_id', t: 'Registo' }, { k: 'x', t: '', r: (l) => <button onClick={() => setDetalhe(l)}>Ver</button> },
        ]} />
        {dados && <Paginacao total={dados.total} pagina={pagina} mudar={setPagina} por={30} />}
      </Cartao>
      {detalhe && (
        <Modal titulo={`${detalhe.entidade} · antes e depois`} fechar={() => setDetalhe(null)} largo>
          <div className="tabela"><table><thead><tr><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead><tbody>
            {Object.keys({ ...detalhe.antes, ...detalhe.depois }).map((k) => {
              const a = JSON.stringify(detalhe.antes?.[k]) ?? '—', d = JSON.stringify(detalhe.depois?.[k]) ?? '—';
              return <tr key={k}><td>{k}</td><td>{a}</td><td className={detalhe.antes && detalhe.depois && a !== d ? 'negativa' : ''}>{d}</td></tr>;
            })}
          </tbody></table></div>
        </Modal>
      )}
    </Pagina>
  );
}

export function Configuracoes() {
  const { pode, actualizar } = useSessao();
  const accao = useAccao();
  const { dados } = useDados<any>('/escola');
  const editar = pode('configuracoes:editar');
  if (!dados) return null;
  return (
    <Pagina titulo="Configurações da escola">
      <Cartao titulo="Dados usados nos documentos">
        {editar ? (
          <Formulario inicial={{ ...dados, id: 1 }} campos={[{ n: 'nome', r: 'Nome da escola', req: true, largo: true }, { n: 'nif', r: 'NIF' }, { n: 'telefone', r: 'Telefone' }, { n: 'email', r: 'E-mail' }, { n: 'endereco', r: 'Endereço' }, { n: 'municipio', r: 'Município' }, { n: 'provincia', r: 'Província' }, { n: 'director', r: 'Director(a)' }, { n: 'subdirector_pedagogico', r: 'Subdirector(a) Pedagógico(a)' }, { n: 'moeda', r: 'Moeda', req: true }]}
            enviar={async (v) => { if (await accao(() => put('/escola', v), 'Guardado.')) actualizar(); }} />
        ) : <dl>{Object.entries(dados).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k.replace('_', ' ')}</dt><dd>{String(v ?? '—')}</dd></div>)}</dl>}
      </Cartao>
      {editar && (
        <Cartao titulo="Emblema da escola">
          <p className="suave">PNG ou JPG até 300 KB. Aparece no cabeçalho dos documentos.</p>
          <input type="file" accept="image/png,image/jpeg" aria-label="Emblema" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) await accao(async () => put('/escola/logotipo', { nome: f.name, conteudo: await emBase64(f) }), 'Emblema guardado.');
          }} />
        </Cartao>
      )}
    </Pagina>
  );
}
