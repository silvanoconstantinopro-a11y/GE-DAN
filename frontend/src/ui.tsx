import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, baixar } from './api';

// ---------- avisos ----------
const AvisoCtx = createContext<(texto: string, tipo?: 'ok' | 'erro') => void>(() => {});
export function Avisos({ children }) {
  const [lista, setLista] = useState<{ id: number; texto: string; tipo: string }[]>([]);
  const avisar = useCallback((texto: string, tipo = 'ok') => {
    const id = Date.now() + Math.random();
    setLista((l) => [...l.slice(-3), { id, texto, tipo }]);
    setTimeout(() => setLista((l) => l.filter((x) => x.id !== id)), tipo === 'erro' ? 8000 : 4000);
  }, []);
  return (
    <AvisoCtx.Provider value={avisar}>
      {children}
      <div className="avisos" role="status" aria-live="polite">{lista.map((a) => <div key={a.id} className={'aviso ' + a.tipo}>{a.texto}</div>)}</div>
    </AvisoCtx.Provider>
  );
}
export const useAviso = () => useContext(AvisoCtx);

/** Executa uma acção e mostra o resultado; devolve true se correu bem. */
export function useAccao() {
  const avisar = useAviso();
  return useCallback(async (accao: () => Promise<unknown>, sucesso?: string) => {
    try {
      await accao();
      if (sucesso) avisar(sucesso);
      return true;
    } catch (e: any) {
      avisar(e.message, 'erro');
      return false;
    }
  }, [avisar]);
}

export function useDados<T = any>(url: string | null) {
  const [estado, setEstado] = useState<{ url?: string; dados?: T; erro?: string }>({});
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    if (!url) return;
    let vivo = true;
    api<T>(url).then((dados) => vivo && setEstado({ url, dados }), (e) => vivo && setEstado({ url, erro: e.message }));
    return () => { vivo = false; };
  }, [url, versao]);
  // Não mostra dados de um pedido anterior enquanto o novo não chega.
  const actual = url && estado.url?.split('?')[0] === url.split('?')[0];
  return { dados: actual ? estado.dados : undefined, erro: actual ? estado.erro : undefined, recarregar: () => setVersao((v) => v + 1) };
}

// ---------- blocos ----------
export const Pagina = ({ titulo, accoes, children }: { titulo: string; accoes?: ReactNode; children: ReactNode }) => (
  <section>
    <header className="pagina"><h1>{titulo}</h1><div className="linha">{accoes}</div></header>
    {children}
  </section>
);
export const Cartao = ({ titulo, accoes, children }: { titulo?: string; accoes?: ReactNode; children: ReactNode }) => (
  <div className="cartao">
    {(titulo || accoes) && <div className="cartao-topo"><h2>{titulo}</h2><div className="linha">{accoes}</div></div>}
    {children}
  </div>
);
const CORES: Record<string, string> = {
  activo: 'verde', actual: 'verde', confirmada: 'verde', paga: 'verde', validado: 'verde', publicada: 'verde', admitido: 'verde', presente: 'verde', transita: 'verde', deferido: 'verde',
  pendente: 'ambar', condicional: 'ambar', parcial: 'ambar', submetida: 'ambar', verificada: 'ambar', validada: 'ambar', atraso: 'ambar', planeado: 'ambar',
  anulada: 'vermelho', anulado: 'vermelho', falta: 'vermelho', nao_admitido: 'vermelho', desligado: 'vermelho', indeferido: 'vermelho', bloqueado: 'vermelho',
};
export const Etiqueta = ({ v }: { v: string }) => <span className={'etiqueta ' + (CORES[v] ?? '')}>{String(v ?? '').replace('_', ' ')}</span>;

export interface Col { k: string; t: string; r?: (linha: any) => ReactNode; c?: boolean }
export function Tabela({ colunas, linhas, vazio = 'Sem registos.', aoClicar }: { colunas: Col[]; linhas?: any[]; vazio?: string; aoClicar?: (l: any) => void }) {
  if (!linhas) return <p className="suave">A carregar…</p>;
  if (!linhas.length) return <p className="vazio">{vazio}</p>;
  return (
    <div className="tabela">
      <table>
        <thead><tr>{colunas.map((c) => <th key={c.k} className={c.c ? 'centro' : ''}>{c.t}</th>)}</tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={l.id ?? l.matricula_id ?? i} className={aoClicar ? 'clicavel' : ''} onClick={aoClicar ? () => aoClicar(l) : undefined}>
              {colunas.map((c) => <td key={c.k} className={c.c ? 'centro' : ''} data-rotulo={c.t}>{c.r ? c.r(l) : l[c.k] ?? '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Paginacao({ total, pagina, mudar, por = 20 }) {
  const n = Math.max(1, Math.ceil(total / por));
  return (
    <div className="paginacao">
      <span className="suave">{total} registo(s)</span>
      {n > 1 && <><button disabled={pagina <= 1} onClick={() => mudar(pagina - 1)}>Anterior</button><span>{pagina} / {n}</span><button disabled={pagina >= n} onClick={() => mudar(pagina + 1)}>Seguinte</button></>}
    </div>
  );
}
export function Modal({ titulo, fechar, children, largo }: { titulo: string; fechar: () => void; children: ReactNode; largo?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} className={largo ? 'largo' : ''} onCancel={(e) => { e.preventDefault(); fechar(); }}>
      <div className="cartao-topo"><h2>{titulo}</h2><button className="simples" onClick={fechar} aria-label="Fechar">✕</button></div>
      {children}
    </dialog>
  );
}
export function Abas({ abas }: { abas: ([string, () => ReactNode] | false)[] }) {
  const lista = abas.filter(Boolean) as [string, () => ReactNode][];
  const [i, setI] = useState(0);
  return (
    <>
      <div className="abas" role="tablist">
        {lista.map(([t], n) => <button key={t} role="tab" aria-selected={n === i} onClick={() => setI(n)}>{t}</button>)}
      </div>
      <div key={lista[i]?.[0]}>{lista[i]?.[1]()}</div>
    </>
  );
}
export const Baixar = ({ url, children }) => {
  const accao = useAccao();
  return <button type="button" onClick={(e) => { e.stopPropagation(); accao(() => baixar(url)); }}>{children}</button>;
};

// ---------- formulários ----------
export interface Fonte { url: string; rotulo: string | ((x: any) => string); valor?: string }
export interface Campo {
  n: string; r: string; t?: 'text' | 'number' | 'date' | 'time' | 'password' | 'email' | 'textarea' | 'checkbox' | 'select' | 'multi';
  req?: boolean; opcoes?: [string | number, string][] | Fonte; ajuda?: string; largo?: boolean;
}

export function useOpcoes(opcoes: Campo['opcoes']): [string | number, string][] {
  const fonte = opcoes && !Array.isArray(opcoes) ? opcoes : null;
  const { dados } = useDados<any>(fonte ? fonte.url + (fonte.url.includes('?') ? '&' : '?') + 'limite=1000' : null);
  if (Array.isArray(opcoes)) return opcoes;
  if (!fonte || !dados) return [];
  return (dados.itens ?? dados).map((x) => [x[fonte.valor ?? 'id'], typeof fonte.rotulo === 'function' ? fonte.rotulo(x) : x[fonte.rotulo]]);
}

export function Entrada({ campo, valor, mudar }: { campo: Campo; valor: any; mudar: (v: any) => void }) {
  const opcoes = useOpcoes(campo.opcoes);
  const id = 'c_' + campo.n;
  const comum = { id, name: campo.n, required: campo.req, value: valor ?? '', onChange: (e) => mudar(e.target.value) };
  if (campo.t === 'checkbox') return <label className="caixa"><input type="checkbox" checked={!!valor} onChange={(e) => mudar(e.target.checked)} /> {campo.r}</label>;
  if (campo.t === 'multi') {
    const sel: any[] = valor ?? [];
    return (
      <fieldset><legend>{campo.r}</legend>
        {opcoes.map(([v, t]) => <label key={v} className="caixa"><input type="checkbox" checked={sel.includes(v)} onChange={(e) => mudar(e.target.checked ? [...sel, v] : sel.filter((x) => x !== v))} /> {t}</label>)}
      </fieldset>
    );
  }
  return (
    <div className={'campo' + (campo.largo || campo.t === 'textarea' ? ' largo' : '')}>
      <label htmlFor={id}>{campo.r}{campo.req && ' *'}</label>
      {campo.t === 'select' || campo.opcoes ? (
        <select {...comum}><option value="">— escolher —</option>{opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      ) : campo.t === 'textarea' ? <textarea rows={4} {...comum} /> : <input type={campo.t ?? 'text'} step={campo.t === 'number' ? 'any' : undefined} {...comum} />}
      {campo.ajuda && <small>{campo.ajuda}</small>}
    </div>
  );
}

export function Formulario({ campos, inicial = {}, enviar, botao = 'Guardar', limparVazios, children }: {
  campos: Campo[]; inicial?: any; enviar: (v: any) => Promise<unknown>; botao?: string; limparVazios?: boolean; children?: ReactNode;
}) {
  const [v, setV] = useState<any>(() => Object.fromEntries(campos.map((c) => [c.n, inicial[c.n] ?? (c.t === 'checkbox' ? false : c.t === 'multi' ? [] : '')])));
  const [aEnviar, setAEnviar] = useState(false);
  const submeter = async (e: FormEvent) => {
    e.preventDefault();
    setAEnviar(true);
    // Na criação não se enviam campos vazios; na edição, vazio significa apagar o valor.
    const corpo = limparVazios ?? !inicial.id ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '')) : v;
    try { await enviar(corpo); } finally { setAEnviar(false); }
  };
  return (
    <form className="grelha-form" onSubmit={submeter}>
      {campos.map((c) => <Entrada key={c.n} campo={c} valor={v[c.n]} mudar={(x) => setV((a) => ({ ...a, [c.n]: x }))} />)}
      {children}
      <div className="campo largo"><button className="primario" disabled={aEnviar}>{aEnviar ? 'A guardar…' : botao}</button></div>
    </form>
  );
}

/** Selector simples (filtros). */
export function Escolha({ rotulo, valor, mudar, opcoes, vazio = 'Todos' }: { rotulo: string; valor: any; mudar: (v: string) => void; opcoes: Campo['opcoes']; vazio?: string }) {
  const lista = useOpcoes(opcoes);
  return (
    <label className="filtro"><span>{rotulo}</span>
      <select value={valor} onChange={(e) => mudar(e.target.value)}><option value="">{vazio}</option>{lista.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
    </label>
  );
}

/** Pesquisa de um aluno por nome, número de processo ou BI. */
export function EscolherAluno({ escolher }: { escolher: (a: any) => void }) {
  const [termo, setTermo] = useState('');
  const [sel, setSel] = useState<any>(null);
  const { dados } = useDados<any>(termo.length >= 2 && !sel ? `/alunos?limite=8&q=${encodeURIComponent(termo)}` : null);
  return (
    <div className="campo largo">
      <label htmlFor="escolher-aluno">Aluno *</label>
      <input id="escolher-aluno" autoComplete="off" placeholder="Escreva o nome ou o n.º de processo" value={sel ? `${sel.nome} (${sel.numero_processo})` : termo}
        onChange={(e) => { setSel(null); escolher(null); setTermo(e.target.value); }} />
      {!sel && dados && (
        <div className="sugestoes">
          {dados.itens.map((a) => <button type="button" key={a.id} onClick={() => { setSel(a); escolher(a); }}>{a.nome} <span className="suave">{a.numero_processo}</span></button>)}
          {!dados.itens.length && <span className="suave">Nenhum aluno encontrado.</span>}
        </div>
      )}
    </div>
  );
}
