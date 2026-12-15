# Baterias de teste

Rede de segurança do StudyFlow: casos de banco, API, telas e layout. Cada
bateria cria os próprios dados e apaga o que criou no `finally` (dados do
seed que ela mexe voltam ao que eram). Nada aqui faz reseed sozinho.

## Antes de rodar

1. `npm install` nesta pasta (uma vez). O navegador é o **Chrome já
   instalado** (`puppeteer-core`); outro caminho: `CHROME_PATH`.
2. Postgres no Docker de pé (`docker compose up -d`, na raiz).
3. Backend (`cd backend && npm run dev`, porta 3333) e frontend
   (`cd frontend && npm run dev`, porta 5173). As baterias falam com a API
   pelo proxy do site (`http://127.0.0.1:5173/api`, o mesmo endereço que a
   página chama), então precisam dos dois. O Vite escuta só em `127.0.0.1`
   (`vite.config.ts`), como o backend: com "localhost" o nome cairia primeiro
   no IPv6. Depois de checkout, merge ou commit que regrave o `vite.config.ts`,
   confira (`netstat -ano | findstr :5173`) se ele continua em `127.0.0.1` e, se
   não, reinicie o Vite. Observado em 2026-12-15: o Vite reiniciou sozinho logo
   depois do commit que trouxe o `host` e voltou ao `[::1]` (hipótese: releu a
   configuração no meio da regravação). O `run.mjs` para na pré-condição.
4. **Seed aplicado hoje.** O seed ancora "hoje" no dia em que roda: de um dia
   pro outro, os registros "de hoje" viram "ontem" e baterias falham sem bug.
   Refazer (na raiz; só mexe nos ids `5eed…`, nunca nos seus dados):

   ```
   docker exec -i study-flow-postgres-1 psql -U studyflow -d studyflow -v ON_ERROR_STOP=1 < backend/seeds/dev_unseed.sql
   docker exec -i study-flow-postgres-1 psql -U studyflow -d studyflow -v ON_ERROR_STOP=1 < backend/seeds/dev_seed.sql
   ```

5. **Sessão**: a API tem trava. As baterias entram com `TEST_PASSWORD` do
   `backend/.env` (só dev, nunca a senha de produção; o hash dela no
   `AUTH_PASSWORD_HASH`), por `sessao.mjs`: `apiFetch` é o `fetch` do lado
   Node com o cookie e o `X-StudyFlow` (a API recusa DELETE sem ele), e
   `launch` abre o Chrome com o cookie posto. Bateria nova usa os dois; um
   `fetch` dentro do `page.evaluate` já leva o cookie da página, mas DELETE ali
   precisa do `X-StudyFlow` à mão. Sem o cookie, o site mostra a tela de entrada
   (é o que `telas/entrada` e `layout/entrada` testam, com um Chrome sem cookie).

6. **Limite geral**: a API aceita no máximo `RATE_LIMIT_PER_MIN` pedidos por
   minuto por IP, e as baterias saem todas do mesmo IP (pico medido de ~950 por
   minuto, na `painel-layout`). No `backend/.env` de dev: `RATE_LIMIT_PER_MIN=1500`
   (aceita de 30 a 1500; fora disso vale 300). **A variável NÃO existe em
   produção** (lá vale 300, o uso humano). A linha "API rodando…" da partida diz
   o limite em vigor. Um 429 no `apiFetch` para a bateria com o motivo; na página,
   a tela mostra erro e a bateria falha.

O `run.mjs` confere tudo isso antes de começar e **para** dizendo o que
falta.

## Rodar

```
npm run tudo      # banco → api → telas → layout (~15 min)
npm run banco     # casos de constraint, cada arquivo numa transação desfeita
npm run api
npm run telas
npm run layout
npm run telas -- a3e1   # só as baterias cujo nome contém "a3e1"
npm run telas -- painel.mjs   # nome exato: só ela (não a s5-painel nem a o4b-painel)
# FILTRO_EXATO=1 recusa um filtro que não seja o nome exato de uma bateria
```

O grupo é sempre explícito: `node run.mjs` sem argumento (ou com grupo que não existe) só
mostra o uso e sai com 2, sem rodar nada; `tudo` também se escreve. Quem chama o `run.mjs`
direto (roteiro de regressão) passa o grupo e, de preferência, `FILTRO_EXATO=1` com o nome
da bateria. `api/run-uso-test.mjs` prova isso num ambiente sem `DATABASE_URL`.

Uma bateria só passa com **saída 0 e "N de N" com N > 0**: a que não achou o
que medir, ou que parou sem resumo, conta como falha.

**Falha de CONEXÃO × falha REAL** (`falhas.mjs`, testado em `unidade/falhas-classificacao`):
- **CONEXÃO** só quando o DIAGNÓSTICO registra erro de rede num pedido ou no console
  (`net::ERR_CONNECTION_REFUSED`, `ERR_EMPTY_RESPONSE`, `ERR_ADDRESS_IN_USE`, `Failed to fetch`,
  pedido com 502), a navegação é recusada (`net::ERR_… at http…`) ou o Node dá `fetch failed`
  com `ECONNREFUSED`/`ECONNRESET`, **e** os PIDs das portas do app e do backend são os mesmos
  antes e depois, **e** a saúde responde logo depois.
- Todo o resto é **REAL**, inclusive servidor trocado ou caído.
- **Repetição:** CONEXÃO ganha **uma** repetição ("OK na repetição (conexão)"; duas seguidas
  = FALHOU). REAL nunca se repete sozinha.
- **Aviso:** com 3 ou mais repetições na rodada, o resumo avisa ("ATENÇÃO: N repetições por
  conexão nesta rodada").
- **Log:** toda falha grava `out/falhas/<data>-<grupo>-<bateria>-t<tentativa>.log` (fora do git)
  com a saída inteira, sem segredos, mais a memória, os PIDs e o início dos processos das portas
  e o `TIME_WAIT` por porta.
- **Gate:** bateria de **layout** não roda com menos de 2 GB livres; conta como falha e diz o
  motivo.

**Roteiro de mutação:** uma mutação só conta como **morta** se ao menos uma bateria falhou como
**REAL**. Se todas as falhas da rodada foram de CONEXÃO, a rodada se repete: a rede que piscou
não prova nada sobre o código.

| Pasta | O quê |
| --- | --- |
| `banco/` | Casos SQL das migrations (fase, duração estimada, medidas, treino): cada recusa pela constraint certa. Rodam pelo `psql` do container (`PG_CONTAINER`). |
| `api/` | Rotas do backend: validação, recusas traduzidas, regras da API (medida mais próxima, marcadora do treino…). |
| `telas/` | Fluxos no navegador (Puppeteer), mirando pelo rótulo e pelo conteúdo, nunca pela posição. `a3e1` roda também com o navegador em inglês. |
| `layout/` | Sem rolagem lateral, nada fora da tela e folga do anel de foco, de 320 a 1280, na janela real (barra de rolagem visível). Prints em `out/`. |
| `ferramentas/` | Procedimentos manuais, fora do `npm run tudo` (abaixo). |

Endereços: `APP_URL` e `API_URL` (padrão `127.0.0.1:5173` e `127.0.0.1:5173/api`,
o proxy do site), em `config.mjs`. Ex.: bateria só de API contra um backend de
teste na 3334 apontado pra um banco restaurado, sem Vite no meio:
`API_URL=http://127.0.0.1:3334 npm run api` (as de tela vão pela página, então
pedem a instância isolada inteira, abaixo).

## Ferramentas (manuais)

**Comparar telas antes × depois de uma mudança** (ex.: componente
compartilhado):

```
rm -f out/clock.txt                      # relógio congelado novo
node ferramentas/shots.mjs depois        # com a mudança
git stash -u -- frontend/src             # (na raiz) tira a mudança
# esperar ~12s o Vite recarregar
node ferramentas/shots.mjs antes
git stash pop                            # (na raiz) e conferir o format:check
node ferramentas/compare.mjs antes depois
node ferramentas/where.mjs out/diff-historico-375.png   # faixas (y) que mudaram
node ferramentas/crop.mjs out/antes/historico-375.png out/faixa.png 3880 140
```

Os prints são de página inteira, que **esconde a barra de rolagem**: layout
estreito se confere com as baterias de `layout/` (janela real).

**Regressão da API em volta de uma migration**:

```
node --env-file=../backend/.env ferramentas/api-snapshot.mjs antes
# aplicar a migration / mudar a API
node --env-file=../backend/.env ferramentas/api-snapshot.mjs depois --ignorar=campoNovo
```

Rodar o "depois" **logo depois** da mudança: bateria que restaura dado pelo
fluxo real devolve id novo e a comparação acusaria diferença sem regressão.

**SSL do banco contra um Postgres de verdade** (precisa do Docker; contêiner
próprio na 5433, apagado no fim, com a CA de teste numa pasta temporária):

```
node ferramentas/ssl-container.mjs
```

**Backup e restauração** (`ops/backup.sh` e `ops/restaurar.sh` de verdade, em
contêineres próprios numa rede própria, com chave age descartável; tudo apagado
no fim):

```
node ferramentas/backup-local.mjs
```

## Instância isolada

Um backend e um Vite a mais, numa cópia do banco, sem tocar no par de
desenvolvimento (3333 e 5173). Nada muda no código: a variável de ambiente
ganha do `.env` no backend (`node --env-file`), e o proxy `/api` do Vite segue
`API_PROXY_TARGET` (padrão `http://127.0.0.1:3333`). Sem as variáveis, vale
o de sempre. Comandos no Git Bash, a partir da raiz (testado em
2026-11-06):

```
D="docker exec -i study-flow-postgres-1"
$D createdb -U studyflow studyflow_isolada
$D pg_dump -U studyflow -d studyflow | $D psql -U studyflow -d studyflow_isolada -q -v ON_ERROR_STOP=1

# backend na 3334, na cópia (o DATABASE_URL do .env com o banco trocado)
cd backend
URL=$(grep '^DATABASE_URL=' .env | cut -d= -f2- | sed 's#/studyflow\([?]\|$\)#/studyflow_isolada\1#')
PORT=3334 DATABASE_URL="$URL" node --env-file=.env src/index.js

# Vite na 5174 com o proxy /api apontando pra 3334 (outro terminal, em frontend/)
API_PROXY_TARGET=http://127.0.0.1:3334 npx vite --port 5174 --strictPort

# baterias contra a instância (em tests/): o APP_URL leva a API junto (5174/api);
# as que usam o banco direto também precisam do DATABASE_URL da cópia
APP_URL=http://127.0.0.1:5174 node --env-file=../backend/.env api/seed-obras.mjs
```

- O Vite da instância herda o `host: '127.0.0.1'` do `vite.config.ts`. Uma cópia do
  código ANTERIOR a essa configuração (um "antes" de comparação de prints) escuta
  em `[::1]`: suba-a com `npx vite --host 127.0.0.1 --port 5174 --strictPort`.

- O backend da instância lê o mesmo `.env`: a mesma senha de teste e o mesmo
  `SESSION_SECRET`, então o cookie das baterias vale nas duas.

- `--strictPort`: com a 5174 ocupada, o Vite para com erro em vez de pegar
  outra porta em silêncio.
- A API não manda CORS: uma página de outra origem (a 5173 pedindo à 3334)
  é recusada pelo navegador; o site sempre chama `/api`, na própria origem.
- Encerrar **pela porta**, conferindo a linha de comando do processo (o backend
  de desenvolvimento roda o mesmo `node --env-file=.env src/index.js`, na 3333), e
  apagar a cópia: `$D dropdb -U studyflow studyflow_isolada`.

## Bateria nova

Nasce aqui, na pasta do tipo dela, com `config.mjs` (nunca caminho absoluto),
**limpando o que cria no `finally`** (e conferindo a limpeza), terminando com
`N de M` e `process.exitCode`, e com uma prova de que falha sem o código
(controle negativo). Entra na lista do `run.mjs`.
