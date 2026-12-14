import { useState } from 'react';
import { dataPt, hoje, kz, post } from '../api';
import { useSessao } from '../App';
import { Crud } from '../crud';
import { Abas, Baixar, Cartao, Escolha, Etiqueta, Formulario, Modal, Pagina, Paginacao, Tabela, useAccao, useDados } from '../ui';
import { F_ANO, F_CLASSE, F_TURMA } from './comum';

const METODOS: [string, string][] = [['numerario', 'Numerário'], ['transferencia', 'Transferência'], ['tpa', 'TPA'], ['deposito', 'Depósito']];
const F_TIPO = { url: '/financeiro/tipos', rotulo: (t) => `${t.nome} (${kz(t.valor)})` };
const F_ALUNO = { url: '/alunos', rotulo: (a) => `${a.nome} (${a.numero_processo})` };

function Cobrancas() {
  const { pode } = useSessao();
  const accao = useAccao();
  const editar = pode('financeiro:editar');
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('');
  const [pagina, setPagina] = useState(1);
  const [gerar, setGerar] = useState(false);
  const [pagar, setPagar] = useState<any>(null);
  const { dados, recarregar } = useDados<any>(`/financeiro/cobrancas?pagina=${pagina}&estado=${estado}&q=${encodeURIComponent(q)}`);
  return (
    <Cartao titulo="Cobranças" accoes={editar && <button className="primario" onClick={() => setGerar(true)}>Gerar cobranças</button>}>
      <div className="filtros">
        <label className="filtro"><span>Aluno</span><input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPagina(1); }} /></label>
        <Escolha rotulo="Estado" valor={estado} mudar={(v) => { setEstado(v); setPagina(1); }} opcoes={[['pendente', 'Pendente'], ['parcial', 'Parcial'], ['paga', 'Paga'], ['anulada', 'Anulada']]} />
      </div>
      <Tabela linhas={dados?.itens} colunas={[
        { k: 'aluno', t: 'Aluno' }, { k: 'tipo', t: 'Tipo' }, { k: 'referencia', t: 'Referência' }, { k: 'total', t: 'Valor', r: (l) => kz(l.total) }, { k: 'divida', t: 'Em dívida', r: (l) => kz(l.divida) },
        { k: 'vencimento', t: 'Vencimento', r: (l) => dataPt(l.vencimento) }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> },
        { k: 'x', t: '', r: (l) => editar && ['pendente', 'parcial'].includes(l.estado) && (
          <div className="accoes">
            <button onClick={() => setPagar(l)}>Receber</button>
            {l.estado === 'pendente' && <button className="perigo" onClick={async () => { if (confirm('Anular a cobrança?') && (await accao(() => post(`/financeiro/cobrancas/${l.id}/anular`), 'Cobrança anulada.'))) recarregar(); }}>Anular</button>}
          </div>
        ) },
      ]} />
      {dados && <Paginacao total={dados.total} pagina={pagina} mudar={setPagina} />}
      {gerar && (
        <Modal titulo="Gerar cobranças" fechar={() => setGerar(false)}>
          <p className="suave">Cria uma cobrança por aluno matriculado, aplicando descontos e isenções. Sem turma nem classe, abrange toda a escola.</p>
          <Formulario botao="Gerar" limparVazios campos={[{ n: 'tipo_cobranca_id', r: 'Tipo', opcoes: F_TIPO, req: true }, { n: 'ano_lectivo_id', r: 'Ano lectivo', opcoes: F_ANO, req: true }, { n: 'referencia', r: 'Referência (ex.: Março 2027)', req: true }, { n: 'vencimento', r: 'Vencimento', t: 'date', req: true }, { n: 'classe_id', r: 'Só a classe', opcoes: F_CLASSE }, { n: 'turma_id', r: 'Só a turma', opcoes: F_TURMA }]}
            enviar={async (v) => { let n = 0; if (await accao(async () => { n = (await post('/financeiro/cobrancas/gerar', v)).criadas; })) { alert(`${n} cobrança(s) criada(s).`); setGerar(false); recarregar(); } }} />
        </Modal>
      )}
      {pagar && (
        <Modal titulo={`Receber · ${pagar.aluno}`} fechar={() => setPagar(null)}>
          <p>{pagar.tipo} · {pagar.referencia} · em dívida: <strong>{kz(pagar.divida)}</strong></p>
          <Formulario botao="Registar pagamento" limparVazios inicial={{ valor: pagar.divida }} campos={[{ n: 'valor', r: 'Valor (Kz)', t: 'number', req: true }, { n: 'metodo', r: 'Forma de pagamento', opcoes: METODOS, req: true }, { n: 'referencia_externa', r: 'Referência do banco/TPA', largo: true }]}
            enviar={async (v) => { if (await accao(() => post('/financeiro/pagamentos', { ...v, cobranca_id: pagar.id }), 'Pagamento registado. O recibo está no separador Recibos.')) { setPagar(null); recarregar(); } }} />
        </Modal>
      )}
    </Cartao>
  );
}

function Recibos() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [de, setDe] = useState('');
  const [ate, setAte] = useState(hoje());
  const { dados, recarregar } = useDados<any[]>(`/financeiro/pagamentos?de=${de}&ate=${ate}`);
  return (
    <Cartao titulo="Recibos">
      <div className="filtros">
        <label className="filtro"><span>De</span><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></label>
        <label className="filtro"><span>Até</span><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
      </div>
      <Tabela linhas={dados} colunas={[
        { k: 'recibo_numero', t: 'Recibo' }, { k: 'data', t: 'Data', r: (l) => dataPt(l.data) }, { k: 'aluno', t: 'Aluno' }, { k: 'tipo', t: 'Tipo' }, { k: 'valor', t: 'Valor', r: (l) => (l.anulado ? <Etiqueta v="anulado" /> : kz(l.valor)) },
        { k: 'x', t: '', r: (l) => (
          <div className="accoes">
            <Baixar url={`/financeiro/pagamentos/${l.id}/recibo.pdf`}>PDF</Baixar>
            {pode('financeiro:editar') && !l.anulado && <button className="perigo" onClick={async () => { const motivo = prompt('Motivo da anulação do recibo:'); if (motivo && (await accao(() => post(`/financeiro/pagamentos/${l.id}/anular`, { motivo }), 'Recibo anulado.'))) recarregar(); }}>Anular</button>}
          </div>
        ) },
      ]} />
    </Cartao>
  );
}

export function Financeiro() {
  const { pode } = useSessao();
  const editar = pode('financeiro:editar');
  return (
    <Pagina titulo="Financeiro">
      <Abas abas={[
        ['Cobranças', () => <Cobrancas />],
        ['Recibos', () => <Recibos />],
        ['Tipos de cobrança', () => <Crud titulo="Tipos de cobrança" url="/financeiro/tipos" editar={editar} eliminar
          colunas={[{ k: 'nome', t: 'Nome' }, { k: 'valor', t: 'Valor', r: (l) => kz(l.valor) }, { k: 'periodicidade', t: 'Periodicidade' }]}
          campos={[{ n: 'nome', r: 'Nome', req: true }, { n: 'valor', r: 'Valor (Kz)', t: 'number', req: true }, { n: 'periodicidade', r: 'Periodicidade', opcoes: [['unica', 'Única'], ['mensal', 'Mensal'], ['trimestral', 'Trimestral'], ['anual', 'Anual']] }]} />],
        ['Descontos e isenções', () => <Crud titulo="Descontos e isenções" url="/financeiro/descontos" editar={editar}
          colunas={[{ k: 'aluno', t: 'Aluno' }, { k: 'tipo', t: 'Aplica-se a', r: (l) => l.tipo ?? 'Todos' }, { k: 'percentagem', t: '%', c: true }, { k: 'motivo', t: 'Motivo' }, { k: 'activo', t: 'Activo', r: (l) => (l.activo ? 'Sim' : 'Não') }]}
          campos={[{ n: 'estudante_id', r: 'Aluno', opcoes: F_ALUNO, req: true, largo: true }, { n: 'tipo_cobranca_id', r: 'Tipo (vazio = todos)', opcoes: F_TIPO }, { n: 'percentagem', r: 'Desconto em % (100 = isenção)', t: 'number', req: true }, { n: 'motivo', r: 'Motivo', req: true, largo: true }, { n: 'activo', r: 'Activo', t: 'checkbox' }]} />],
      ]} />
    </Pagina>
  );
}
