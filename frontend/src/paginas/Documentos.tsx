import { useState } from 'react';
import { dataPt, emBase64, post } from '../api';
import { useSessao } from '../App';
import { Abas, Baixar, Cartao, EscolherAluno, Escolha, Etiqueta, Formulario, Modal, Pagina, Tabela, useAccao, useDados } from '../ui';
import { F_ANO } from './comum';

export const TIPOS: [string, string][] = [['declaracao_frequencia', 'Declaração de frequência'], ['declaracao_notas', 'Declaração com notas'], ['boletim', 'Boletim de notas'], ['certificado', 'Certificado'], ['diploma', 'Diploma'], ['historico', 'Histórico escolar']];
const PERFIS: [string, string][] = [['direccao', 'Direcção'], ['secretaria', 'Secretaria'], ['pedagogica', 'Área pedagógica'], ['professor', 'Professor'], ['tesouraria', 'Tesouraria'], ['aluno', 'Aluno'], ['encarregado', 'Encarregado']];

function Emitidos() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('');
  const [novo, setNovo] = useState(false);
  const [aluno, setAluno] = useState<any>(null);
  const { dados, recarregar } = useDados<any[]>(`/documentos?q=${encodeURIComponent(q)}&estado=${estado}`);
  return (
    <Cartao titulo="Documentos académicos" accoes={pode('documentos:editar') && <button className="primario" onClick={() => { setAluno(null); setNovo(true); }}>Emitir documento</button>}>
      <div className="filtros">
        <label className="filtro"><span>Aluno ou número</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <Escolha rotulo="Estado" valor={estado} mudar={setEstado} opcoes={[['pendente', 'Pendente'], ['validado', 'Validado'], ['anulado', 'Anulado']]} />
      </div>
      <Tabela linhas={dados} colunas={[
        { k: 'numero', t: 'Número' }, { k: 'tipo', t: 'Tipo', r: (l) => TIPOS.find((t) => t[0] === l.tipo)?.[1] }, { k: 'aluno', t: 'Aluno' }, { k: 'criado_em', t: 'Data', r: (l) => dataPt(l.criado_em) },
        { k: 'codigo_verificacao', t: 'Código' }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> },
        { k: 'x', t: '', r: (l) => (
          <div className="accoes">
            <Baixar url={`/documentos/${l.id}/pdf`}>PDF</Baixar>
            {pode('documentos:validar') && l.estado === 'pendente' && <button onClick={async () => { if (await accao(() => post(`/documentos/${l.id}/validar`), 'Documento validado.')) recarregar(); }}>Validar</button>}
            {pode('documentos:validar') && l.estado !== 'anulado' && <button className="perigo" onClick={async () => { const motivo = prompt('Motivo da anulação:'); if (motivo && (await accao(() => post(`/documentos/${l.id}/anular`, { motivo }), 'Documento anulado.'))) recarregar(); }}>Anular</button>}
          </div>
        ) },
      ]} />
      {novo && (
        <Modal titulo="Emitir documento" fechar={() => setNovo(false)}>
          <Formulario botao="Emitir" limparVazios campos={[{ n: 'tipo', r: 'Tipo de documento', opcoes: TIPOS, req: true }, { n: 'ano_lectivo_id', r: 'Ano lectivo (vazio = mais recente)', opcoes: F_ANO }]}
            enviar={async (v) => {
              if (!aluno) return void accao(async () => { throw new Error('Escolha o aluno.'); });
              if (await accao(() => post('/documentos', { ...v, estudante_id: aluno.id }), 'Documento emitido.')) { setNovo(false); recarregar(); }
            }}><EscolherAluno escolher={setAluno} /></Formulario>
        </Modal>
      )}
    </Cartao>
  );
}

function Arquivo() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [q, setQ] = useState('');
  const [novo, setNovo] = useState(false);
  const [ficheiro, setFicheiro] = useState<File | null>(null);
  const [aluno, setAluno] = useState<any>(null);
  const { dados, recarregar } = useDados<any[]>(`/arquivo?q=${encodeURIComponent(q)}`);
  return (
    <Cartao titulo="Arquivo documental" accoes={pode('arquivo:editar') && <button className="primario" onClick={() => { setFicheiro(null); setAluno(null); setNovo(true); }}>Arquivar ficheiro</button>}>
      <div className="filtros"><label className="filtro"><span>Título</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label></div>
      <Tabela linhas={dados} colunas={[
        { k: 'categoria', t: 'Categoria' }, { k: 'titulo', t: 'Título' }, { k: 'aluno', t: 'Aluno' }, { k: 'tamanho', t: 'Tamanho', r: (l) => `${Math.ceil(l.tamanho / 1024)} KB` }, { k: 'criado_em', t: 'Data', r: (l) => dataPt(l.criado_em) },
        { k: 'x', t: '', r: (l) => (
          <div className="accoes">
            <Baixar url={`/arquivo/${l.id}/ficheiro`}>Abrir</Baixar>
            {pode('arquivo:editar') && <button className="perigo" onClick={async () => { if (confirm('Retirar do arquivo?') && (await accao(() => post(`/arquivo/${l.id}/anular`), 'Retirado.'))) recarregar(); }}>Retirar</button>}
          </div>
        ) },
      ]} />
      {novo && (
        <Modal titulo="Arquivar ficheiro" fechar={() => setNovo(false)}>
          <Formulario botao="Arquivar" limparVazios campos={[{ n: 'titulo', r: 'Título', req: true }, { n: 'categoria', r: 'Categoria', req: true, opcoes: ['Aluno', 'Funcionário', 'Ofício', 'Acta', 'Regulamento', 'Outro'].map((x) => [x, x]) }, { n: 'perfis_acesso', r: 'Perfis com acesso', t: 'multi', opcoes: PERFIS }]}
            enviar={async (v) => {
              if (!ficheiro) return void accao(async () => { throw new Error('Escolha o ficheiro.'); });
              if (await accao(async () => post('/arquivo', { ...v, perfis_acesso: v.perfis_acesso ?? [], nome_ficheiro: ficheiro.name, conteudo: await emBase64(ficheiro), estudante_id: aluno?.id ?? null }), 'Arquivado.')) { setNovo(false); recarregar(); }
            }}>
            <div className="campo largo"><label>Ficheiro (PDF, JPG, PNG, DOCX ou XLSX até 3 MB) *<input type="file" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" onChange={(e) => setFicheiro(e.target.files?.[0] ?? null)} /></label></div>
            <p className="suave campo largo">Se o documento for de um aluno, escolha-o abaixo (opcional).</p>
            <EscolherAluno escolher={setAluno} />
          </Formulario>
        </Modal>
      )}
    </Cartao>
  );
}

export function Documentos() {
  const { pode } = useSessao();
  return (
    <Pagina titulo="Documentos">
      <Abas abas={[pode('documentos:ver') && ['Emitidos', () => <Emitidos />], ['Arquivo', () => <Arquivo />]]} />
    </Pagina>
  );
}
