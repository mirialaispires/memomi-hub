# Backend — Memomi Hub

Servidor Node.js + Express. Serve o frontend existente, disponibiliza APIs
autenticadas de gestão financeira e a integração server-side com a Nuvemshop,
e aplica cabeçalhos de segurança com Helmet.

## Requisitos

- Node.js 22 ou superior (requisito da versão de `better-sqlite3` no lockfile).
- Python 3.10 ou superior para o assistente.
- Uma instalação de dependências concluída com `npm ci`.

## Rodar no Windows

```powershell
cd backend
npm ci
Copy-Item .env.example .env
# Defina PYTHON_BIN para seu interpretador Python (python no Windows, python3 em geral no Linux/macOS).
# Gere uma chave aleatória; copie o resultado para SESSION_SECRET no .env.
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
npm run create-admin
npm start
```

O comando de configuração solicita nome, e-mail e senha do administrador. A
senha é digitada sem eco no terminal, precisa ter ao menos 12 caracteres e é
armazenada somente como hash scrypt. Não existe conta ou senha padrão, cadastro
público ou credencial embutida no aplicativo.

Abra <http://localhost:3000> para usar o sistema e
<http://localhost:3000/api/health> para testar a API. Para desenvolvimento com
reinício automático, use `npm run dev`.

Por padrão, o servidor usa o frontend que já existe na raiz do projeto
(`html/`, `css/`, `js/`, `data/` e `assets/`). Se necessário, configure
`FRONTEND_DIR` no `.env`; o caminho é relativo à pasta `backend`.

## Executar continuamente no Windows com PM2

O PM2 mantém o backend ativo em segundo plano, reinicia o processo se ele
falhar e permite consultar os logs sem deixar um terminal de servidor aberto.
O arquivo `ecosystem.config.cjs` usa `src/server.js`, uma única instância,
`backend/` como diretório de trabalho e carrega as variáveis de `backend/.env`.
Não coloque credenciais no arquivo PM2.

No PowerShell, instale o PM2 globalmente e entre na pasta do backend:

```powershell
npm.cmd install --global pm2
Set-Location C:\caminho\para\memomi-hub\backend
```

O arquivo `backend/.env` deve existir e conter a configuração local do
backend antes de iniciar. Se ainda não existir, crie-o a partir do modelo e
configure os valores localmente:

```powershell
Copy-Item .env.example .env
```

Para iniciar ou atualizar o processo sem criar uma segunda instância:

```powershell
pm2.cmd startOrReload ecosystem.config.cjs --only memomi-backend
pm2.cmd save
```

Comandos úteis (execute-os no PowerShell):

```powershell
pm2.cmd list
pm2.cmd logs memomi-backend
pm2.cmd restart memomi-backend
pm2.cmd stop memomi-backend
pm2.cmd delete memomi-backend
```

Confira o endpoint de saúde em <http://localhost:3000/api/health>. A
sincronização automática da Nuvemshop continua sendo iniciada pelo backend e
funciona sem o navegador ou frontend aberto.

### Iniciar com o Windows

O PM2 não instala sozinho a inicialização automática no Windows. Para usar o
helper de inicialização do Windows, instale-o junto do PM2 e registre a
inicialização uma vez:

```powershell
npm.cmd install --global pm2 pm2-windows-startup
pm2-startup.cmd install
Set-Location C:\caminho\para\memomi-hub\backend
pm2.cmd startOrReload ecosystem.config.cjs --only memomi-backend
pm2.cmd save
```

O helper registra o PM2 para iniciar no login do Windows; `pm2 save` grava a
lista de processos que será restaurada. Para parar o backend, use `pm2.cmd
stop memomi-backend`; para removê-lo da lista do PM2, use `pm2.cmd delete
memomi-backend`. A remoção do processo não apaga `backend/.env` nem o banco
SQLite.

## Integração com a Nuvemshop

1. Abra `backend/.env` e preencha manualmente as credenciais existentes da sua
   loja:

   ```dotenv
   NUVEMSHOP_ACCESS_TOKEN=
   NUVEMSHOP_STORE_ID=
   ```

   O token de acesso existente e o identificador numérico da loja ficam somente
   nesse arquivo local. Nunca os coloque no frontend, em `localStorage` ou no
   `.env.example`. O `.env` já está coberto pelo `.gitignore`. A API recebe o
   cabeçalho oficial `Authorization: bearer <token>` somente em chamadas
   feitas pelo backend; o `User-Agent` identifica o Memomi Hub e o e-mail da
   conta administrativa autenticada.

2. Inicie o backend com `npm start` dentro de `backend/` (no PowerShell do
   Windows, `npm.cmd start`) e entre no sistema com sua conta administrativa.
3. Abra **Integrações** e use **Verificar conexão**. A API também disponibiliza
   `GET /api/nuvemshop/status`, que nunca retorna o token.
4. Use **Sincronizar agora** para importar a loja pela primeira vez. A
   sincronização usa paginação, atualiza registros existentes por ID remoto e
   grava os recursos no SQLite. Produtos, variantes, estoque/preços/imagens,
   clientes, pedidos e categorias aparecem nas telas de gestão como registros
   da Nuvemshop somente para leitura; os cadastros locais continuam editáveis.

### Rotas Nuvemshop

As rotas abaixo exigem uma sessão autenticada. `POST /api/nuvemshop/sync`
também exige o token CSRF retornado por `GET /api/auth/csrf`.

- `GET /api/nuvemshop/status` — `CONNECTED`, `MISSING_TOKEN`, `INVALID_TOKEN`
  ou `API_ERROR` (e informa quando falta o identificador da loja).
- `GET /api/nuvemshop/products` — produtos; variantes, preços, imagens e
  categorias são trazidos junto dos produtos.
- `GET /api/nuvemshop/variants` e `GET /api/nuvemshop/inventory` — variantes e
  respectivos dados de estoque.
- `GET /api/nuvemshop/customers`, `GET /api/nuvemshop/orders` e
  `GET /api/nuvemshop/categories`.
- `POST /api/nuvemshop/sync` — sincronização completa e transacional, com
  contagens e resultado da execução.
- `GET /api/nuvemshop/sync/status` — contagens e última execução.

Esta integração usa a versão `2025-03` da API, o formato de autenticação por
token de acesso existente e os endpoints REST oficiais. A documentação da
Nuvemshop informa que a API de inventário multi-localização está sendo
disponibilizada gradualmente; as quantidades exibidas aqui são as quantidades
de estoque por variante retornadas pelo endpoint de produtos para a loja.

Os recursos importados são persistidos em tabelas SQLite próprias, com chaves
compostas por loja e ID da Nuvemshop. Repetir uma sincronização atualiza as
linhas existentes em vez de criar cópias. Uma indisponibilidade da Nuvemshop
não impede o backend de iniciar nem afeta o acesso aos dados locais existentes.
Se não houver token configurado, o status informa que
`NUVEMSHOP_ACCESS_TOKEN` deve ser preenchido em `backend/.env`.

Referências oficiais: [introdução, autenticação, paginação e limites](https://tiendanube.github.io/api-documentation/intro),
[produtos e variantes](https://tiendanube.github.io/api-documentation/resources/product),
[clientes](https://tiendanube.github.io/api-documentation/resources/customer),
[pedidos](https://tiendanube.github.io/api-documentation/resources/order) e
[categorias](https://tiendanube.github.io/api-documentation/resources/category).

## Autenticação e dados

- `SESSION_SECRET` é obrigatório e deve conter pelo menos 32 bytes aleatórios.
  Mantenha-o no `backend/.env`, fora do frontend e do controle de versão. Gerar
  uma chave nova invalida as sessões existentes.
- As contas e sessões ficam em `backend/data/memomi.sqlite`; crie uma cópia
  protegida desse arquivo para backup. O SQLite cria arquivos WAL auxiliares,
  que também são ignorados pelo Git.
- `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout` e
  `GET /api/auth/csrf` implementam o login, consulta da sessão, logout e token
  anti-CSRF. O endpoint existente `GET /api/health` continua público.
- As sessões usam cookies `HttpOnly`, `SameSite=Lax` e duração deslizante de
  oito horas. Em produção o cookie também exige HTTPS (`Secure`); termine TLS
  em um proxy confiável antes de publicar o servidor; o modo de produção
  rejeita solicitações que não chegam por HTTPS. Configure
  `TRUST_PROXY_HOPS` para o número exato de proxies confiáveis (o padrão `0`
  não confia em cabeçalhos encaminhados).
- Crie as contas administrativas pelo comando `npm run create-admin`, em um
  terminal interativo. O comando permite mais de uma conta e não oferece
  cadastro público nem recuperação de senha.
- Produtos, clientes, vendas, estoque e configurações são armazenados no
  SQLite, vinculados à conta autenticada. A Nuvemshop permanece em tabelas
  separadas, somente leitura para o CRUD local.

## Dados operacionais e migração do navegador

Produtos, clientes, vendas, movimentações de estoque, configurações da conta,
lançamentos financeiros e saldo de caixa são persistidos no SQLite do backend
e isolados pelo usuário autenticado. O navegador não é mais a fonte dos dados
operacionais. Criar/cancelar/excluir uma venda ajusta estoque e registra os
movimentos como uma única operação SQLite. Lançamentos financeiros continuam
separados e não alteram estoque nem vendas. As tabelas `nuvemshop_*` e variantes
continuam isoladas e somente a sincronização Nuvemshop as modifica.

Todas as rotas abaixo exigem sessão. Operações de escrita exigem
`X-CSRF-Token` obtido em `GET /api/auth/csrf`.

- `GET /api/data/products`, `/customers`, `/sales` e `/stockMovements` — leitura
  das coleções manuais da conta.
- `POST`, `PATCH` e `DELETE /api/data/products` e `/api/data/customers` — CRUD
  de produtos/clientes.
- `POST /api/data/sales` — cria venda local e baixa o estoque atomicamente.
  `POST /api/data/sales/:id/cancel` devolve o estoque; `DELETE
  /api/data/sales/:id` só exclui venda pendente e também devolve o estoque;
  `POST /api/data/sales/:id/pay` marca como paga sem nova baixa.
- `POST /api/data/stock-movements` — aplica entrada, saída ou ajuste e grava o
  histórico na mesma transação.
- `GET` e `PUT /api/data/settings` — configurações da conta, categorias e
  pedidos Nuvemshop ocultos nesta interface.
- `GET /api/financial/analysis?period=AAAA-MM` — calcula no servidor usando
  SQLite local e pedidos Nuvemshop sincronizados disponíveis.

### Importar dados legados do navegador

1. Entre no Memomi Hub pelo backend e abra **Configurações → Segurança**.
2. Selecione **Analisar dados antigos**. A prévia informa registros novos,
   duplicados e inválidos; não grava nada.
3. Selecione **Baixar backup e importar**. O navegador baixa um JSON com os
   dados persistidos e a cópia legada local. Depois confirme explicitamente.
4. O backend revalida cada registro. IDs, SKU/e-mails/números de pedido
   repetidos, vínculos financeiros duplicados e entradas inválidas são
   ignorados, nunca sobrescritos. Registros com IDs/origem Nuvemshop não são
   importados. Movimentos históricos são importados apenas como histórico, sem
   alterar novamente o estoque. Registros de demonstração legados reconhecidos
   pelo aplicativo não são importados como dados reais e permanecem no arquivo
   de backup.

A cópia antiga do `localStorage` não é apagada após a importação. Mantenha-a
como arquivo de segurança ou remova-a manualmente somente depois de conferir o
backup e os dados importados. Se a importação for interrompida, repita a
prévia: o backend reconhece os registros aceitos como duplicados. As tabelas
`operational_records`, `account_settings` e `data_migrations` são criadas
aditivamente; nenhuma tabela ou registro Nuvemshop é alterado.

Depois da migração, `localStorage` permanece apenas como cópia legada para
backup/migração explícita. Telas e cálculos não leem registros operacionais
dele; novos dados ficam acessíveis entre navegadores e dispositivos pela conta
autenticada.

## Gestão financeira

Os lançamentos financeiros manuais são armazenados em SQLite, isolados por
usuário autenticado. Lançamentos antigos só são importados pelo fluxo explícito
de prévia, backup e confirmação descrito acima. Valores monetários são
persistidos em centavos inteiros. Alterações exigem sessão válida e token CSRF.

Rotas disponíveis:

- `GET /api/financial/transactions` — lista os lançamentos do usuário.
- `POST /api/financial/transactions` — cria receita ou despesa manual.
- `POST /api/financial/transactions/import` — endpoint de importação idempotente
  de até 500 registros; a interface usa o fluxo explícito em `/api/data/migration`.
- `GET /api/financial/analysis?period=AAAA-MM` — análise calculada com dados do
  servidor, incluindo vendas locais e pedidos Nuvemshop sincronizados.
- `PATCH /api/financial/transactions/:id` e
  `DELETE /api/financial/transactions/:id` — atualiza/remove somente registros
  pertencentes ao usuário autenticado.
- `GET /api/financial/settings` e
  `PUT /api/financial/settings/cash-balance` — consulta/informa saldo atual
  agregado. O saldo é uma declaração manual; não há conexão bancária.

Receitas manuais e vendas são apresentadas como fontes distintas. Apenas vendas
com estado explicitamente `paid` contam como receita de pedidos. O vínculo
opcional de uma receita manual a um pedido impede a soma duplicada quando esse
pedido já está pago; cada pedido pode ter no máximo uma receita manual
vinculada. O cadastro de despesas recorrentes registra a periodicidade, mas não
cria lançamentos futuros automaticamente. Lançamentos financeiros não criam
vendas, não alteram estoque e não escrevem nas tabelas Nuvemshop.

Fórmulas e limitações:

- Fluxo realizado: pedidos pagos mais receitas manuais pagas não duplicadas;
  saídas realizadas são despesas manuais pagas. Itens pendentes aparecem
  separadamente e não entram nos totais realizados. Pedidos cancelados,
  reembolsados ou parcialmente reembolsados não entram na receita paga; como a
  integração não apura o valor líquido de reembolsos parciais, exclui esses
  pedidos da métrica em vez de estimar um valor.
- Resultado operacional exibido é receita realizada menos despesas manuais
  registradas; é parcial, não lucro líquido, porque o projeto não registra
  custos de mercadoria vendidos, impostos e taxas de forma estruturada.
- Lucro e margem bruta ficam indisponíveis sem custo unitário dos produtos.
- Margem de contribuição requer receitas e despesas classificadas como fixas
  ou variáveis. Ponto de equilíbrio usa média de despesas fixas dos três últimos
  meses completos e a margem de contribuição observada nesse histórico.
- Crescimento compara os dois últimos meses completos. Saúde financeira e
  projeções exigem receita e despesas registradas nos três últimos meses
  completos; a análise alerta que dados omitidos não são presumidos.
- Cenários otimista e pessimista usam, respectivamente, o melhor e o pior
  resultado mensal observado nesse histórico; o cenário base usa a média
  simples. Projeções multiplicam esses valores pelos horizontes de 1, 3 ou 6
  meses. Despesas recorrentes informadas funcionam como piso projetado.
- Caixa projetado só é mostrado após informar manualmente o saldo disponível.
  Capital de giro permanece indisponível porque ativos circulantes e passivos
  de curto prazo não são armazenados. Fluxo projetado não é lucro contábil.
- O simulador usa somente premissas digitadas ou valores históricos classificados
  para custo variável/despesa fixa. Calcula em memória, não altera dados reais e
  não é uma previsão garantida.

## Memomi Assistente

O assistente acrescenta uma interface na navegação do Hub e as rotas
autenticadas `GET /api/assistant/status`, `POST /api/assistant/messages`,
`GET /api/assistant/conversations` e
`GET /api/assistant/conversations/:id/messages`. Mensagens aceitam até 2.000
caracteres, gravações exigem CSRF e são limitadas a 20 por minuto.

O backend invoca `assistant/intent_classifier.py` usando `PYTHON_BIN` (padrão
`python` no Windows e `python3` nos demais sistemas). Esse classificador usa
somente regras e a biblioteca padrão do Python; nenhum modelo de IA ou API
externa está conectado. As respostas consultam os registros operacionais da
conta e os dados Nuvemshop previamente sincronizados. Não havendo informação
confirmada, a resposta sinaliza a limitação ou atendimento humano.

As tabelas `assistant_conversations`, `assistant_messages`,
`assistant_intents` e `assistant_interactions` são adicionadas ao SQLite
existente com escopo por usuário. Execute `py -m unittest discover -s
assistant -p "test_*.py"` dentro de `backend/` para os testes Python; `npm test`
também cobre as rotas, a validação, as consultas e o histórico.

## Segurança

- Credenciais e variáveis locais ficam em `backend/.env`, que não deve ser
  enviado ao GitHub.
- O arquivo `.env.example` contém apenas valores de desenvolvimento.
- `node_modules/` e arquivos de banco de dados locais são ignorados pelo Git.
- Execute `npm test` em `backend/` para testar autenticação e sessões, APIs
  financeiras e operacionais (migração explícita, isolamento, atomicidade,
  fórmulas e imutabilidade do inventário) e a integração Nuvemshop.
