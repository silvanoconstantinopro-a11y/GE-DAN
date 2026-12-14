import { useState, type ReactNode } from 'react';
import { apagar, post, put } from './api';
import { Cartao, Escolha, Formulario, Modal, Paginacao, Tabela, useAccao, useDados, type Campo, type Col } from './ui';

export interface CrudProps {
  titulo: string; url: string; colunas: Col[]; campos: Campo[]; editar: boolean;
  pesquisa?: boolean; filtros?: Campo[]; eliminar?: boolean;
  accoes?: (linha: any, recarregar: () => void) => ReactNode;
  topo?: (recarregar: () => void, filtros: any) => ReactNode;
}

/** Listagem + criação/edição usada pela maioria dos registos. */
export function Crud({ titulo, url, colunas, campos, editar, pesquisa, filtros = [], eliminar, accoes, topo }: CrudProps) {
  const [q, setQ] = useState('');
  const [f, setF] = useState<Record<string, string>>({});
  const [pagina, setPagina] = useState(1);
  const [aberto, setAberto] = useState<any>(null);
  const accao = useAccao();
  const params = new URLSearchParams({ pagina: String(pagina), ...(q ? { q } : {}), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
  const { dados, erro, recarregar } = useDados<any>(`${url}?${params}`);

  const cols: Col[] = editar || accoes ? [...colunas, {
    k: '_a', t: '', r: (l) => (
      <div className="accoes">
        {accoes?.(l, recarregar)}
        {editar && <button onClick={() => setAberto(l)}>Editar</button>}
        {editar && eliminar && <button className="perigo" onClick={async () => {
          if (confirm('Eliminar este registo?') && (await accao(() => apagar(`${url}/${l.id}`), 'Registo eliminado.'))) recarregar();
        }}>Eliminar</button>}
      </div>
    ),
  }] : colunas;

  return (
    <Cartao titulo={titulo} accoes={<>{topo?.(recarregar, f)}{editar && <button className="primario" onClick={() => setAberto({})}>Novo</button>}</>}>
      {(pesquisa || filtros.length > 0) && (
        <div className="filtros">
          {pesquisa && <label className="filtro"><span>Pesquisar</span><input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPagina(1); }} /></label>}
          {filtros.map((c) => <Escolha key={c.n} rotulo={c.r} opcoes={c.opcoes} valor={f[c.n] ?? ''} mudar={(v) => { setF({ ...f, [c.n]: v }); setPagina(1); }} />)}
        </div>
      )}
      {erro ? <p className="erro">{erro}</p> : <Tabela colunas={cols} linhas={dados?.itens} />}
      {dados && <Paginacao total={dados.total} pagina={pagina} mudar={setPagina} />}
      {aberto && (
        <Modal titulo={aberto.id ? `Editar · ${titulo}` : `Novo · ${titulo}`} fechar={() => setAberto(null)}>
          <Formulario campos={campos} inicial={aberto} enviar={async (v) => {
            if (await accao(() => (aberto.id ? put(`${url}/${aberto.id}`, v) : post(url, v)), 'Guardado.')) { setAberto(null); recarregar(); }
          }} />
        </Modal>
      )}
    </Cartao>
  );
}
