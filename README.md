# Memomi Hub

[![Testes do backend](https://github.com/mirialaispires/memomi-hub/actions/workflows/memomi-ci.yml/badge.svg)](https://github.com/mirialaispires/memomi-hub/actions/workflows/memomi-ci.yml)

**Painel de gestão comercial que centraliza catálogo, estoque, vendas, clientes e finanças de uma pequena loja, com integração opcional à Nuvemshop.**

![Captura real do dashboard do Memomi Hub em execução local, com vendas e estoque fictícios](docs/screenshots/dashboard.webp)

*Interface real em execução local. Todos os produtos, clientes, pedidos e valores são fictícios; nenhuma base de produção foi utilizada.*

[Case de produto](docs/case-de-produto.md) · [Executar localmente](#requisitos-e-instalação) · [Guia técnico](docs/guia-tecnico.md) · [API e backend](backend/README.md)

---

## Visão do produto

Uma venda não termina no pagamento: é preciso consultar o catálogo, validar a disponibilidade, atualizar o estoque e preservar o histórico da operação. O Memomi Hub reúne esses fluxos em uma aplicação web autenticada, desenvolvida a partir de uma necessidade de gestão comercial.

| Área | O que a aplicação entrega |
| --- | --- |
| Operação | Produtos, clientes, vendas e movimentações de estoque em SQLite. |
| Financeiro | Receitas, despesas, saldo informado e análises com dados registrados. |
| E-commerce | Sincronização opcional de produtos, variantes, clientes, pedidos e categorias da Nuvemshop. |
| Memomi Assistente | Classificação de intenções em Python e consultas aos dados disponíveis, com sinalização de atendimento humano. |

## Interface em execução

O painel foi executado com o backend real e uma base SQLite temporária, abastecida pelas APIs autenticadas. As imagens mostram o funcionamento da interface, não um mockup.

| Vendas | Assistente interno |
| --- | --- |
| [![Tela de vendas do Memomi Hub com pedidos demonstrativos](docs/screenshots/vendas.webp)](docs/screenshots/vendas.webp) | [![Assistente do Memomi Hub respondendo sobre estoque fictício e prazo indisponível](docs/screenshots/assistente.webp)](docs/screenshots/assistente.webp) |
| Consulta e acompanhamento de pedidos. | Consulta real do estoque local, com sinalização de atendimento humano quando o prazo de entrega não está registrado. |

[Sobre a captura e os dados de demonstração](docs/screenshots/README.md)

## Engenharia em destaque

| Problema técnico | Decisão implementada | Explore o código |
| --- | --- | --- |
| Evitar divergência entre venda e estoque | Preço e saldo validados no backend; venda, baixa e histórico registrados em uma transação SQLite. | [Rota de vendas](backend/src/routes/data.js) · [Teste de integração](backend/test/data-persistence.test.js) |
| Integrar a loja sem duplicar registros | Sincronização server-side; atualização por loja e ID remoto em tabelas dedicadas. | [Repositório Nuvemshop](backend/src/nuvemshop/repository.js) · [Teste de sincronização](backend/test/nuvemshop.test.js) |
| Consultar dados sem inventar respostas | Classificador Python baseado em regras; consultas predefinidas no Node.js e histórico autenticado. | [Classificador](backend/assistant/intent_classifier.py) · [Serviço do assistente](backend/src/assistant/service.js) |

## Arquitetura

```mermaid
flowchart LR
    UI["Navegador<br/>HTML · CSS · JavaScript"] <-->|"API REST + sessão"| API["Node.js / Express"]
    API <-->|"Registros e snapshots"| DB[("SQLite · WAL")]
    API <-->|"Mensagem e intenção"| PY["Python<br/>Classificador por regras"]
    API <-->|"Sincronização opcional"| NS["Nuvemshop API"]
```

A API concentra autenticação, validação e acesso aos dados. O Python recebe a mensagem via subprocesso local e devolve somente a classificação; não tem acesso direto ao banco. A integração Nuvemshop usa credenciais mantidas no backend.

**Stack:** JavaScript (ES modules) · HTML/CSS · Node.js 22+ · Express · SQLite (better-sqlite3) · Python 3.10+ · REST APIs · Git.

## Requisitos e instalação

A aplicação pode funcionar com **dados locais**, sem credenciais nem uma loja da Nuvemshop. Use somente dados de exemplo para explorar o projeto.

**Pré-requisitos:** Node.js 22 ou superior, npm e Python 3.10 ou superior.

Clone este repositório e entre na pasta `backend`:

```bash
cd backend
npm ci
```

Crie o arquivo local de configuração a partir de `.env.example`.

- Windows (PowerShell): `Copy-Item .env.example .env`
- Linux/macOS: `cp .env.example .env`

Gere o segredo da sessão no terminal:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Copie o resultado para `SESSION_SECRET` no seu `.env`. Aponte `PYTHON_BIN` para o Python instalado (`python` no Windows, normalmente `python3` no Linux/macOS). Não versione o arquivo `.env`.

No mesmo diretório, crie uma conta administrativa interativa e inicie o servidor:

```bash
npm run create-admin
npm start
```

Abra [localhost:3000](http://localhost:3000). O painel não possui credenciais administrativas públicas. Para configurar a integração externa, consulte o [manual do backend](backend/README.md#integração-com-a-nuvemshop).

## Qualidade e testes

[Ver execuções da CI no GitHub Actions](https://github.com/mirialaispires/memomi-hub/actions/workflows/memomi-ci.yml) · [Primeira execução concluída](https://github.com/mirialaispires/memomi-hub/actions/runs/52648980174)

A aplicação possui testes de integração para autenticação, isolamento de dados, transações de venda/estoque, sincronização Nuvemshop e rotas do assistente. O classificador também possui testes unitários independentes.

Execute a partir de `backend/`:

```bash
npm test
python3 -m unittest discover -s assistant -p "test_*.py"
```

No Windows, substitua `python3` por `python` ou `py`. Os testes de integração usam bases temporárias e respostas externas controladas. Não precisam de credenciais de produção.

## Segurança e limites

- Senhas administrativas armazenadas como hash scrypt; sessões autenticadas, cookies protegidos, CSRF e cabeçalhos de segurança.
- Dados operacionais separados por conta; segredos e bancos locais não versionados.
- O Memomi Assistente é **baseado em regras**, sem modelo generativo nem chamadas de IA externa. Não estima prazos de entrega sem dados suficientes.
- A sincronização depende de credenciais e disponibilidade da Nuvemshop. Não há demonstração pública com contas de produção abertas.
- Os indicadores financeiros dependem dos dados lançados e não substituem resultados contábeis.

## Documentação

- [Case de produto — problema e decisões](docs/case-de-produto.md)
- [Guia técnico — endpoints, variáveis, arquitetura, testes e limitações](docs/guia-tecnico.md)
- [Backend — autenticação, integração, dados e finanças](backend/README.md)
- [Código do servidor](backend/src/server.js)

## Licença

O repositório não declara uma licença de reutilização. Marcas, imagens e materiais de terceiros permanecem sujeitos aos direitos de seus titulares.
