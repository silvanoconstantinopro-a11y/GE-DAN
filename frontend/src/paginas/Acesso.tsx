import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import QRCode from 'qrcode';
import { api, dataPt, post } from '../api';
import { useSessao } from '../App';
import { Formulario, useAccao, useAviso, useDados } from '../ui';

export function Entrar({ entrou }) {
  const [doisPassos, setDoisPassos] = useState(false);
  const [recuperar, setRecuperar] = useState<0 | 1 | 2>(0);
  const [login, setLogin] = useState('');
  const avisar = useAviso();
  const accao = useAccao();
  const { dados: escola } = useDados('/publico/escola');
  return (
    <div className="entrada">
      <div className="cartao">
        <h1>{escola?.nome ?? 'SIGE-DAN'}</h1>
        <p className="suave centro">Sistema Integrado de Gestão Escolar</p>
        {recuperar === 0 && (
          <Formulario key={String(doisPassos)} botao="Entrar" limparVazios inicial={{ login }}
            campos={[
              { n: 'login', r: 'Utilizador ou n.º de processo', req: true, largo: true },
              { n: 'senha', r: 'Palavra-passe', t: 'password', req: true, largo: true },
              ...(doisPassos ? [{ n: 'codigo', r: 'Código de verificação (6 dígitos)', req: true, largo: true }] : []),
            ]}
            enviar={async (v) => {
              setLogin(v.login);
              try { await post('/auth/entrar', v); await entrou(); } catch (e: any) {
                if (e.codigo === '2FA' && !doisPassos) setDoisPassos(true); else avisar(e.message, 'erro');
              }
            }} />
        )}
        {recuperar === 1 && (
          <Formulario key="pedir" botao="Pedir código" campos={[{ n: 'login', r: 'Utilizador', req: true, largo: true }]}
            enviar={async (v) => {
              await accao(async () => {
                const r = await post('/auth/recuperar/pedir', v);
                setLogin(v.login);
                if (r.porEmail) { avisar('Se a conta tiver e-mail, o código foi enviado.'); setRecuperar(2); }
                else avisar('O envio por e-mail não está configurado. Peça uma nova palavra-passe ao administrador.', 'erro');
              });
            }} />
        )}
        {recuperar === 2 && (
          <Formulario key="confirmar" botao="Definir nova palavra-passe" campos={[{ n: 'codigo', r: 'Código recebido', req: true, largo: true }, { n: 'senha', r: 'Nova palavra-passe', t: 'password', req: true, largo: true }]}
            enviar={async (v) => { if (await accao(() => post('/auth/recuperar/confirmar', { ...v, login }), 'Palavra-passe alterada. Já pode entrar.')) setRecuperar(0); }} />
        )}
        <p className="centro">
          <button className="simples" onClick={() => setRecuperar(recuperar ? 0 : 1)}>{recuperar ? 'Voltar à entrada' : 'Esqueci a palavra-passe'}</button>
          <Link to="/verificar">Verificar documento</Link>
        </p>
      </div>
    </div>
  );
}

/** Palavra-passe e verificação em dois passos. */
export function Conta() {
  const { sessao, actualizar } = useSessao();
  const accao = useAccao();
  const [mfa, setMfa] = useState<{ segredo: string; qr: string } | null>(null);
  return (
    <>
      <h1>A minha conta</h1>
      <p className="suave">{sessao.nome} · {sessao.login} · {sessao.perfis.join(', ')}</p>
      <h3>{sessao.deveMudarSenha ? 'Defina uma nova palavra-passe para continuar' : 'Mudar palavra-passe'}</h3>
      <Formulario botao="Mudar palavra-passe" campos={[{ n: 'actual', r: 'Palavra-passe actual', t: 'password', req: true, largo: true }, { n: 'nova', r: 'Nova palavra-passe', t: 'password', req: true, largo: true, ajuda: 'Pelo menos 10 caracteres, com letras e números.' }]}
        enviar={async (v) => { if (await accao(() => post('/auth/mudar-senha', v), 'Palavra-passe alterada.')) await actualizar(); }} />
      {!sessao.deveMudarSenha && (
        <>
          <h3>Verificação em dois passos</h3>
          {sessao.totpActivo ? <p><span className="etiqueta verde">activa</span></p> : !mfa ? (
            <>
              <p>{sessao.exige2fa ? 'O seu perfil exige a verificação em dois passos.' : 'Recomendada para proteger a conta.'}</p>
              <button onClick={() => accao(async () => { const r = await post('/auth/2fa/iniciar'); setMfa({ segredo: r.segredo, qr: await QRCode.toDataURL(r.url) }); })}>Activar</button>
            </>
          ) : (
            <>
              <p>Leia o código com uma aplicação de autenticação (Google Authenticator, Microsoft Authenticator…).</p>
              <img src={mfa.qr} alt="Código QR para a aplicação de autenticação" width={180} height={180} />
              <p className="suave">Ou introduza manualmente: <code>{mfa.segredo}</code></p>
              <Formulario botao="Confirmar" campos={[{ n: 'codigo', r: 'Código de 6 dígitos', req: true, largo: true }]}
                enviar={async (v) => { if (await accao(() => post('/auth/2fa/confirmar', v), 'Verificação em dois passos activada.')) await actualizar(); }} />
            </>
          )}
        </>
      )}
    </>
  );
}

export function Verificar() {
  const { pathname } = useLocation();
  const [codigo, setCodigo] = useState(pathname.split('/')[2] ?? '');
  const [res, setRes] = useState<any>(null);
  const verificar = (c: string) => api(`/publico/verificar/${encodeURIComponent(c.trim())}`).then(setRes, () => setRes({ erro: true }));
  useEffect(() => { if (codigo) verificar(codigo); }, []);
  return (
    <div className="entrada">
      <div className="cartao">
        <h1>Verificar documento</h1>
        <form className="grelha-form" onSubmit={(e) => { e.preventDefault(); verificar(codigo); }}>
          <div className="campo largo"><label htmlFor="cod">Código de verificação</label><input id="cod" value={codigo} onChange={(e) => setCodigo(e.target.value)} required /></div>
          <div className="campo largo"><button className="primario">Verificar</button></div>
        </form>
        {res && (res.erro ? <p className="erro">Não existe nenhum documento com este código.</p> : (
          <dl style={{ marginTop: 14 }}>
            <dt>Situação</dt><dd><span className={'etiqueta ' + (res.estado === 'validado' ? 'verde' : 'vermelho')}>{res.estado}</span></dd>
            <dt>Número</dt><dd>{res.numero}</dd><dt>Documento</dt><dd>{res.tipo.replace('_', ' ')}</dd><dt>Aluno</dt><dd>{res.aluno}</dd><dt>Emissão</dt><dd>{dataPt(res.criado_em)}</dd>
          </dl>
        ))}
        <p className="centro"><a href="/">Ir para a entrada</a></p>
      </div>
    </div>
  );
}
