import './env.js';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { autenticar, contaPronta } from './auth.js';
import { um } from './db.js';
import { Erro, naoEncontrado, tratarErros } from './erros.js';
import admin from './rotas/admin.js';
import alunos from './rotas/alunos.js';
import auth from './rotas/auth.js';
import avaliacao from './rotas/avaliacao.js';
import comunicacao from './rotas/comunicacao.js';
import documentos from './rotas/documentos.js';
import estrutura from './rotas/estrutura.js';
import financeiro from './rotas/financeiro.js';
import horarios from './rotas/horarios.js';
import matriculas from './rotas/matriculas.js';
import painel from './rotas/painel.js';
import pessoal from './rotas/pessoal.js';
import portal from './rotas/portal.js';
import presencas from './rotas/presencas.js';
import relatorios from './rotas/relatorios.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
// Sem "upgrade-insecure-requests": a aplicação também pode correr na rede local da escola por HTTP.
app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null, imgSrc: ["'self'", 'data:'] } } }));

const api = Router();
api.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    // Protecção CSRF: cabeçalho próprio e origem igual ao destino (além do cookie SameSite=Strict).
    const origem = req.headers.origin;
    const destino = req.headers['x-forwarded-host'] ?? req.headers.host;
    if (req.headers['x-requested-with'] !== 'sige' || (origem && new URL(origem).host !== destino)) throw new Erro(403, 'Pedido recusado.');
  }
  next();
});
api.use(express.json({ limit: '4.4mb' })); // o Vercel aceita no máximo 4,5 MB por pedido

api.get('/saude', async (_req, res) => {
  await um('SELECT 1');
  res.json({ ok: true });
});
api.get('/publico/escola', async (_req, res) => {
  res.json(await um('SELECT nome FROM escola WHERE id=1'));
});
/** Verificação de autenticidade de um documento emitido. */
api.get('/publico/verificar/:codigo', async (req, res) => {
  const d = await um(
    `SELECT x.numero, x.tipo, x.estado, x.criado_em, e.nome AS aluno FROM documentos_emitidos x JOIN estudantes e ON e.id=x.estudante_id
      WHERE x.codigo_verificacao=$1`, [String(req.params.codigo).toUpperCase()]);
  if (!d) throw naoEncontrado();
  res.json(d);
});

api.use('/auth', auth);
api.use(autenticar, contaPronta);
api.use('/painel', painel);
api.use(admin);
api.use(estrutura);
api.use(pessoal);
api.use(alunos);
api.use(matriculas);
api.use('/avaliacao', avaliacao);
api.use('/presencas', presencas);
api.use('/horarios', horarios);
api.use(documentos);
api.use('/financeiro', financeiro);
api.use(comunicacao);
api.use('/relatorios', relatorios);
api.use('/portal', portal);
api.use(() => { throw naoEncontrado(); });

app.use('/api', api);
app.use(tratarErros);

export default app;
