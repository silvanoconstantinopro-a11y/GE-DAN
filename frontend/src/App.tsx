import { createContext, useContext, useEffect, useState, type ComponentType } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { api, post } from './api';
import { Conta, Entrar, Verificar } from './paginas/Acesso';
import { Alunos, FichaAluno } from './paginas/Alunos';
import { Assiduidade } from './paginas/Assiduidade';
import { Avaliacao } from './paginas/Avaliacao';
import { Comunicados, Painel, Relatorios } from './paginas/Geral';
import { Estrutura, Pessoal } from './paginas/Estrutura';
import { Horarios } from './paginas/Horarios';
import { Matriculas } from './paginas/Matriculas';
import { Documentos } from './paginas/Documentos';
import { Financeiro } from './paginas/Financeiro';
import { Auditoria, Configuracoes, Utilizadores } from './paginas/Admin';
import { Portal } from './paginas/Portal';

export interface Sessao {
  id: number; nome: string; login: string; perfis: string[]; permissoes: string[]; professorId: number | null;
  deveMudarSenha: boolean; totpActivo: boolean; exige2fa: boolean; notificacoesPorLer: number;
  escola: { nome: string; moeda: string };
}
const Ctx = createContext<{ sessao: Sessao; pode: (...p: string[]) => boolean; actualizar: () => Promise<void> }>(null!);
export const useSessao = () => useContext(Ctx);

const MENU: [string, string, string[], ComponentType][] = [
  ['/painel', 'Painel', [], Painel],
  ['/portal', 'O meu portal', ['portal:ver'], Portal],
  ['/alunos', 'Alunos', ['alunos:ver'], Alunos],
  ['/matriculas', 'Matrículas', ['matriculas:ver'], Matriculas],
  ['/estrutura', 'Estrutura académica', ['estrutura:ver'], Estrutura],
  ['/pessoal', 'Professores e pessoal', ['pessoal:ver'], Pessoal],
  ['/avaliacao', 'Avaliações e pautas', ['notas:ver', 'pautas:ver'], Avaliacao],
  ['/assiduidade', 'Assiduidade', ['presencas:ver'], Assiduidade],
  ['/horarios', 'Horários', ['estrutura:ver'], Horarios],
  ['/documentos', 'Documentos', ['documentos:ver', 'arquivo:ver'], Documentos],
  ['/financeiro', 'Financeiro', ['financeiro:ver'], Financeiro],
  ['/comunicados', 'Comunicados', [], Comunicados],
  ['/relatorios', 'Relatórios', ['relatorios:ver', 'financeiro:ver'], Relatorios],
  ['/utilizadores', 'Utilizadores e perfis', ['usuarios:ver'], Utilizadores],
  ['/auditoria', 'Auditoria', ['auditoria:ver'], Auditoria],
  ['/configuracoes', 'Configurações', ['configuracoes:ver'], Configuracoes],
];

export default function App() {
  const [sessao, setSessao] = useState<Sessao | null | undefined>(undefined);
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  const actualizar = async () => setSessao(await api('/auth/eu').catch(() => null));
  useEffect(() => {
    actualizar();
    const sair = () => setSessao(null);
    window.addEventListener('sessao-terminada', sair);
    return () => window.removeEventListener('sessao-terminada', sair);
  }, []);
  useEffect(() => setMenu(false), [pathname]);

  if (pathname.startsWith('/verificar')) return <Verificar />;
  if (sessao === undefined) return <p className="suave" style={{ padding: 24 }}>A carregar…</p>;
  if (!sessao) return <Entrar entrou={actualizar} />;

  const pode = (...p: string[]) => p.some((x) => sessao.permissoes.includes(x));
  const bloqueado = sessao.deveMudarSenha || (sessao.exige2fa && !sessao.totpActivo);
  const itens = MENU.filter(([, , p]) => !p.length || pode(...p));
  const terminar = async () => { await post('/auth/sair'); setSessao(null); };

  return (
    <Ctx.Provider value={{ sessao, pode, actualizar }}>
      {bloqueado ? (
        <div className="entrada"><div className="cartao"><Conta /><button onClick={terminar}>Terminar sessão</button></div></div>
      ) : (
        <div className="app">
          <nav className={'lateral' + (menu ? ' aberta' : '')} aria-label="Menu principal">
            <div className="logo">SIGE-DAN<small>{sessao.escola.nome}</small></div>
            {itens.map(([url, t]) => <NavLink key={url} to={url}>{t}</NavLink>)}
          </nav>
          <div className="conteudo">
            <div className="barra">
              <button className="menu" onClick={() => setMenu(!menu)} aria-expanded={menu}>☰ Menu</button>
              <Link to="/comunicados">Notificações{sessao.notificacoesPorLer > 0 && <span className="etiqueta vermelho">{sessao.notificacoesPorLer}</span>}</Link>
              <Link to="/conta">{sessao.nome}</Link>
              <button onClick={terminar}>Sair</button>
            </div>
            <main>
              <Routes>
                {itens.map(([url, , , P]) => <Route key={url} path={url} element={<P />} />)}
                {pode('alunos:ver') && <Route path="/alunos/:id" element={<FichaAluno />} />}
                <Route path="/conta" element={<div className="cartao" style={{ maxWidth: 520 }}><Conta /></div>} />
                <Route path="*" element={<Navigate to={sessao.perfis.every((p) => p === 'aluno' || p === 'encarregado') ? '/portal' : '/painel'} replace />} />
              </Routes>
            </main>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
