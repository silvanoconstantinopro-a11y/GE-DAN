# SIGE-DAN · Sistema Integrado de Gestão Escolar

Escola Dr. António Agostinho Neto. Implementa as versões 1 e 2 do plano de desenvolvimento (RF-01 a RF-34).

| Parte | Pasta | Tecnologia |
|---|---|---|
| Base de dados | `database/` | PostgreSQL: esquema, regras (triggers), dados iniciais, cópias |
| Backend | `backend/` (+ `api/` para o Vercel) | Node.js 22, TypeScript, Express |
| Frontend | `frontend/` | React, Vite |

## 1. Publicar no Vercel

> **Antes de começar:** o plano gratuito (Hobby) do Vercel só permite uso **pessoal ou não comercial**
> ([termos, secção 4](https://vercel.com/legal/terms)). Para uso oficial da escola, confirme o plano adequado.

1. Crie um repositório **privado** no GitHub e envie todo o conteúdo desta pasta.
2. No Vercel: **Add New → Project** e importe o repositório. Não altere as definições de build (vêm do `vercel.json`).
3. No projecto, abra **Storage** e adicione **Neon (Postgres)**, de preferência na região de Frankfurt
   (as funções estão configuradas para `fra1`). Confirme que ficou criada a variável `DATABASE_URL`.
4. Em **Settings → Environment Variables** (ambiente Production) defina `ADMIN_PASSWORD` (10 ou mais caracteres),
   `ADMIN_LOGIN` e, se quiser, `ADMIN_EMAIL`.
5. Faça **Deploy** (ou *Redeploy*, se já tinha feito um antes das variáveis). O build cria as tabelas e o administrador.
6. Entre com o administrador, mude a palavra-passe e active a verificação em dois passos.

As pré-visualizações (*preview*) também executam migrações: use para elas uma base separada ou defina
`MIGRAR_NO_BUILD=0` nesse ambiente.

## 2. Primeira configuração (por esta ordem)

| Quem | O quê |
|---|---|
| Administrador | Configurações (dados e emblema); utilizadores da Direcção, Secretaria, Área Pedagógica e Tesouraria |
| Área Pedagógica | Ano lectivo → *Tornar actual*; 3 trimestres; rever plano curricular; salas; turmas |
| Secretaria | Funcionários e professores (com acesso); período de matrículas; alunos e matrículas |
| Área Pedagógica | Atribuir professores às turmas; horários; **validar as regras de avaliação** |

## 3. Correr no computador ou num servidor da escola (funciona sem internet)

Precisa de Node.js 22 e PostgreSQL 14 ou superior.

```bash
npm install
cp .env.example .env          # preencha DATABASE_URL e ADMIN_PASSWORD
npm run db:migrate && npm run db:seed

npm run dev                   # desenvolvimento: http://localhost:5173
npm run build && npm start    # utilização:      http://localhost:3000
```

Numa rede local sem HTTPS os dados circulam sem cifra: coloque um proxy com HTTPS à frente.
O `npm run build` também aplica as migrações em falta.

## 4. Dados de demonstração

Só numa base **vazia** e de testes. Os nomes são fictícios.

```bash
npm run db:demo               # mostra a palavra-passe gerada (ou use DEMO_PASSWORD)
```

## 5. Testes

```bash
npm run typecheck
TEST_DATABASE_URL=postgres://.../sige_teste npm test   # ATENÇÃO: apaga o esquema dessa base
```

## 6. Cópias de segurança

```bash
DATABASE_URL=... BACKUP_PASSWORD=... ./database/backup.sh            # cria ficheiro cifrado
DATABASE_URL=<base vazia> BACKUP_PASSWORD=... ./database/restore.sh ficheiro.dump.enc
```

Precisam de `pg_dump`, `pg_restore` e `openssl`. Agende a cópia diária, guarde-a fora do servidor e teste o restauro
todos os trimestres.

## 7. A confirmar antes de usar com dados reais

- **Fórmulas das médias são provisórias.** Predefinição: média trimestral = (MAC + NPP + NPT) / 3; final = média dos
  trimestres; em classes de exame, 60 % + 40 % do exame. O Anexo III do Decreto Executivo n.º 106/26 não foi
  consultado. Confirme e ajuste em *Avaliações → Regras de cálculo*.
- **Plano curricular inicial** (disciplinas, tempos, específicas): é um exemplo, a validar.
- **Protecção de dados (Lei n.º 22/11):** alojar no Vercel/Neon coloca dados pessoais, incluindo de menores, fora de
  Angola. Trate a autorização/notificação junto da APD, informe os titulares e assine os contratos de tratamento.
- O sistema não recolhe dados de saúde nem de religião; não os escreva em campos livres nem os arquive.

## 8. Limites conhecidos

- Ficheiros são guardados na base de dados: fotografia até 500 KB, documentos até 3 MB. O espaço dos planos
  gratuitos é limitado.
- Notificações (incluindo avisos de faltas) aparecem dentro do sistema; não há SMS, WhatsApp nem e-mail de avisos.
- O envio por e-mail só serve a recuperação de palavra-passe e não foi testado com um serviço real. Sem ele, o
  administrador gera uma palavra-passe temporária.
- As combinações de disciplinas que impedem transição estão predefinidas; alteram-se pela API, não no ecrã.
- A geração de horários é assistida (preenche o que consegue sem conflitos); reveja o resultado.
- Não foi feito teste de carga (meta do plano: 100 utilizadores em simultâneo).
- Fora do âmbito (versão 3): aplicação móvel, SMS/WhatsApp, cartão QR, biblioteca, inventário, transporte,
  controlo de acessos, assinatura digital.
