# Backend — Memomi Hub

Servidor Node.js + Express. Serve o frontend existente, disponibiliza a API de
autenticação e a integração server-side com a Nuvemshop, e aplica cabeçalhos
de segurança com Helmet.

## Requisitos

- Node.js 20 ou superior
- Uma instalação de dependências concluída com `npm install`

## Rodar no Windows

```powershell
cd backend
Copy-Item .env.example .env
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
- Produtos, vendas e os demais dados de negócio ainda são armazenados no
  `localStorage` do navegador, conforme a arquitetura atual. A autenticação
  protege o acesso à aplicação, mas não converte esse CRUD local em dados
  privados no servidor nem sincroniza os dados entre usuários/dispositivos.

## Segurança

- Credenciais e variáveis locais ficam em `backend/.env`, que não deve ser
  enviado ao GitHub.
- O arquivo `.env.example` contém apenas valores de desenvolvimento.
- `node_modules/` e arquivos de banco de dados locais são ignorados pelo Git.
- Execute `npm test` em `backend/` para testar as rotas de autenticação, a
  persistência da sessão e os casos simulados da integração Nuvemshop.
