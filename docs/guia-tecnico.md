# Memomi Hub · Guia técnico

[← Voltar ao repositório](../README.md)

O Memomi Hub centraliza produtos, clientes, vendas, estoque, relatórios e informações financeiras de uma loja. A integração opcional à Nuvemshop sincroniza dados existentes. O assistente em Python classifica perguntas por regras e consulta os dados disponíveis no painel.

**Stack:** HTML, CSS, JavaScript, Node.js, Express, SQLite, Python e API REST da Nuvemshop.

[Leia o case de produto](case-de-produto.md)

**Para explorar o código:** [Servidor Express](../backend/src/server.js) · [Classificador em Python](../backend/assistant/intent_classifier.py) · [Testes da API](../backend/test/assistant.test.js)

## Comece pelo ambiente local

Siga [Requisitos e instalação](#requisitos-e-instalação) para instalar a partir de backend/, configurar uma sessão local, criar a conta administrativa e iniciar o painel. A aplicação funciona localmente sem credenciais da Nuvemshop. Os testes de integração usam respostas controladas.

## Decisão técnica

O Express concentra autenticação, validação e acesso a dados. O processo Python recebe a mensagem para classificar a intenção. As consultas ficam no backend Node.js, com instruções predefinidas e escopo da conta autenticada.

## Funcionalidades

- Cadastro e gestão de produtos e clientes locais.
- Registro de vendas e movimentações de estoque com persistência no SQLite.
- Gestão financeira e relatórios calculados a partir dos dados registrados.
- Integração autenticada com a Nuvemshop para sincronizar produtos, variantes,
  clientes, pedidos e categorias; a sincronização existente continua opcional.
- Sessões administrativas, senhas armazenadas com scrypt e proteção CSRF.
- Memomi Assistente com classificação por regras em Python, consultas limitadas
  aos dados locais/sincronizados e registro de conversas por conta.
- Sinalização explícita para atendimento humano quando a regra não consegue
  responder com segurança ou não há prazo de entrega registrado.

O assistente não chama um modelo de IA nem uma API externa de IA. Não inventa
respostas, políticas de loja ou estimativas de entrega. Sem dados sincronizados,
responde que não encontrou as informações disponíveis.

## Arquitetura

```text
Navegador (HTML, CSS e JavaScript)
    │ sessão + API REST same-origin
    ▼
Node.js / Express
    ├── autenticação, CSRF e validação de entrada
    ├── APIs operacionais, financeiras e de integração
    ├── APIs do assistente, respostas e histórico
    ├── better-sqlite3 ── SQLite existente
    └── processo Python local ── classificação determinística de intenções
                                   (sem rede ou modelo externo)

Nuvemshop ── sincronização server-side existente ── tabelas SQLite separadas
```

O Express continua sendo a API pública do projeto. Para cada mensagem válida,
o backend executa o classificador Python localmente, consulta apenas tabelas
predefinidas e dados que a conta autenticada pode acessar, compõe a resposta e
grava a interação no SQLite. O processo Python recebe somente a mensagem por
stdin; não executa SQL nem aceita consultas arbitrárias.

As consultas do assistente à Nuvemshop usam os dados já sincronizados no SQLite.
Elas não iniciam uma chamada externa sob demanda. Sem credenciais ou sem uma
sincronização anterior, o assistente informa que não localizou dados; a
integração Nuvemshop existente continua funcionando independentemente do
assistente.

## Tecnologias

- Frontend: HTML, CSS e JavaScript ES modules.
- Backend: Node.js 22+, Express 4, `express-session` e `better-sqlite3`.
- Conversação: Python 3.10+ e biblioteca padrão (`re`, `unicodedata`, `json`).
- Banco: SQLite em modo WAL.
- Integração de loja: API REST da Nuvemshop (token mantido somente no backend).
- Testes: `node:test` e `unittest`.

## Estrutura de pastas

```text
assets/                     identidade visual e imagens
backend/
  assistant/                classificador Python e testes unitários
  data/                     SQLite local (não versionado)
  src/
    assistant/              execução do classificador, serviço e persistência
    auth/                   autenticação, sessões e CSRF
    data/                   acesso a dados operacionais
    nuvemshop/              cliente, sincronização e repositório
    routes/                 endpoints REST do backend
  test/                     testes da API e dos fluxos existentes
css/                        estilos das páginas
html/                       aplicação e tela de login
js/                         módulos da interface
```

## Requisitos e instalação

- Node.js 22 ou superior e npm.
- Python 3.10 ou superior no PATH (Windows: `python`; Linux/Docker:
  `python3`).
- Acesso à internet somente para instalar dependências; a Nuvemshop é opcional.

No PowerShell, na pasta do repositório:

```powershell
Set-Location .\backend
Copy-Item .env.example .env
npm.cmd ci
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Copie o valor gerado para `SESSION_SECRET` em `backend/.env`. Configure
`PYTHON_BIN` se o executável Python tiver outro nome. Para usar a integração da
Nuvemshop, preencha localmente `NUVEMSHOP_ACCESS_TOKEN` e
`NUVEMSHOP_STORE_ID`; não são necessários para usar o restante do Hub.

Crie uma conta administrativa e inicie o servidor:

```powershell
npm.cmd run create-admin
npm.cmd start
```

Acesse <http://localhost:3000>. Em desenvolvimento, `npm.cmd run dev` inicia o
backend com reinício automático. No Linux/macOS, configure `PYTHON_BIN=python3` no `.env` (o modelo de configuração usa `python`). O Dockerfile existente instala Python 3 e
configura `PYTHON_BIN=python3`.

## Variáveis de ambiente

O modelo [backend/.env.example](../backend/.env.example) contém somente valores
sem credenciais. Variáveis principais:

| Variável | Finalidade |
| --- | --- |
| `SESSION_SECRET` | Segredo obrigatório das sessões; use ao menos 32 bytes aleatórios. |
| `NODE_ENV`, `HOST`, `PORT` | Ambiente e endereço do servidor. |
| `PYTHON_BIN` | Executável Python usado pelo classificador (`python` ou `python3`). |
| `DATABASE_PATH` | Caminho opcional do SQLite; padrão `backend/data/memomi.sqlite`. |
| `NUVEMSHOP_ACCESS_TOKEN`, `NUVEMSHOP_STORE_ID` | Credenciais opcionais da integração Nuvemshop. |
| `NUVEMSHOP_SYNC_INTERVAL_MINUTES` | Intervalo de sincronização automática existente. |

`backend/.env`, bancos SQLite e arquivos WAL são ignorados pelo Git. Não coloque
credenciais no frontend, em arquivos versionados ou em mensagens de teste.

## API do Memomi Assistente

As rotas exigem sessão autenticada. Requisições que alteram dados também exigem
`X-CSRF-Token`, obtido em `GET /api/auth/csrf`. O backend limita o envio a 20
mensagens por minuto por cliente e valida mensagens entre 1 e 2000 caracteres.

| Método e rota | Descrição |
| --- | --- |
| `GET /api/assistant/status` | Informa o mecanismo (`python-rules`) e que nenhum modelo está integrado. |
| `POST /api/assistant/messages` | Classifica a mensagem, consulta dados disponíveis e registra a conversa. |
| `GET /api/assistant/conversations` | Lista até 50 conversas da conta autenticada. |
| `GET /api/assistant/conversations/{id}/messages` | Retorna mensagens de uma conversa pertencente à conta. |

Intenções atuais: `consultar_produto`, `consultar_estoque`,
`consultar_pedido`, `consultar_prazo`, `saudacao`, `faq`,
`atendimento_humano` e `desconhecida`.

Exemplo de requisição (com sessão e token CSRF):

```http
POST /api/assistant/messages
Content-Type: application/json
X-CSRF-Token: <token obtido em /api/auth/csrf>
Cookie: memomi.sid=<sessão autenticada>

{
  "message": "Quero falar com uma pessoa"
}
```

Exemplo de resposta:

```json
{
  "conversationId": "<uuid>",
  "intent": "atendimento_humano",
  "source": "rules",
  "requiresHuman": true,
  "messages": [
    {
      "id": "…",
      "role": "user",
      "content": "Quero falar com uma pessoa",
      "createdAt": "<timestamp>"
    },
    {
      "id": "…",
      "role": "assistant",
      "content": "Entendi. Esta conversa foi sinalizada para atendimento humano.",
      "createdAt": "<timestamp>"
    }
  ]
}
```

`<uuid>` e `<timestamp>` representam valores gerados pelo servidor. Quando a
consulta depende de um pedido, inclua seu número em `message`. Para continuar
uma conversa, envie o `conversationId` devolvido na primeira resposta.

## Banco de dados

O assistente acrescenta quatro tabelas ao SQLite existente, sem duplicar
produtos, pedidos ou clientes:

- `assistant_conversations`: conversas vinculadas a `users.id`.
- `assistant_messages`: mensagens do usuário e do assistente, vinculadas à
  conversa e conta.
- `assistant_intents`: intenção identificada para cada mensagem recebida.
- `assistant_interactions`: origem da resposta (`rules`) e sinalização de
  atendimento humano.

As consultas usam as tabelas já existentes `operational_records` e
`nuvemshop_products`, `nuvemshop_variants` e `nuvemshop_orders`. Clientes e
informações de contato não são retornados pelo assistente. Conversas são
isoladas por usuário e removidas em cascata quando a conta é removida.

## Testes

Execute os testes Node.js e de integração do backend:

```powershell
Set-Location .\backend
npm.cmd test
```

Execute também os testes unitários do classificador Python:

```powershell
py -m unittest discover -s assistant -p "test_*.py"
```

Os testes cobrem classificação de intenções, validação de mensagens, consultas
de produto e pedido, proteção de sessão/CSRF, isolamento e persistência do
histórico. As integrações externas existentes são testadas com respostas
controladas pelos próprios testes; isso não substitui credenciais reais da
Nuvemshop.

## Engenharia e Aprendizados

- **Python:** classifica intenções com regras e normalização Unicode pela
  biblioteca padrão. O processo não chama modelos nem serviços externos; a
  fronteira explícita permite trocar ou complementar o classificador no futuro.
- **SQL:** as quatro tabelas novas usam chaves estrangeiras, índices, restrições
  e transações. O conteúdo operacional permanece nas tabelas existentes e as
  consultas usam instruções fixas com escopo de usuário.
- **APIs REST:** o Express organiza rotas de mensagens e histórico, valida
  identificadores e limites de entrada, exige sessão/CSRF e aplica limitação de
  frequência.
- **Automação:** a sincronização agendada da Nuvemshop já existente atualiza o
  SQLite; testes automatizados verificam o classificador, as rotas e os fluxos
  de dados sem depender de chamadas reais ao serviço.
- **Privacidade e precisão:** respostas de pedido expõem apenas número, status
  e data registrada; a API não retorna dados pessoais. Prazos não são estimados
  quando não estão presentes nos dados.

## Decisões técnicas e limitações

- O módulo usa subprocesso Python local por mensagem para manter o backend
  Express como API pública e não adicionar dependências Python externas.
- O classificador por regras é intencionalmente limitado: FAQ sem política
  cadastrada, prazo sem previsão e perguntas não reconhecidas são encaminhados
  para atendimento humano.
- Para consultar dados Nuvemshop, é necessário que a integração esteja
  configurada e já tenha sincronizado. Uma indisponibilidade externa não é
  mascarada por dados inventados nem impede o Hub de operar com registros locais.
- O assistente atual é uma ferramenta do painel autenticado, não um canal
  público de atendimento ao consumidor.

## Melhorias futuras

- Integrar um provedor de IA somente com configuração explícita, proteção de
  dados e testes, mantendo a opção de regras como fallback transparente.
- Permitir cadastrar e revisar políticas de FAQ e prazos da loja no próprio Hub.
- Adicionar informações estruturadas de envio/previsão quando a integração e a
  fonte de dados as fornecerem.
- Definir política de retenção e interface para exclusão de conversas.
- Evoluir permissões administrativas para separar acesso interno de eventual
  atendimento público.

## Licença

O repositório ainda não contém um arquivo de licença. Os direitos sobre imagens, marcas e outros materiais de terceiros pertencem aos respectivos titulares.
