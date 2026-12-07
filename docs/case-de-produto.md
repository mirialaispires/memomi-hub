# Memomi Hub · Case de produto
## Problema de negócio
Uma loja pequena pode manter catálogo, pedidos, estoque e controles financeiros em ferramentas diferentes. Isso dificulta saber o que está disponível, acompanhar uma venda e consultar o que foi registrado. O Memomi Hub propõe reunir essas tarefas em um painel para operação e consulta.
## O que já está implementado
- Cadastro de produtos e clientes, registro e cancelamento de vendas, movimentações de estoque e visualização financeira e de relatórios.
- Regras de venda no servidor. A operação consulta o preço no catálogo, verifica o saldo e registra a venda com a movimentação em uma transação SQLite. O cancelamento devolve as unidades ao estoque.
- Sincronização opcional, no servidor, de produtos, variantes, clientes, pedidos e categorias da Nuvemshop. O painel pode operar com dados locais sem credenciais da plataforma.
- Assistente interno que reconhece intenções por regras em Python e usa os dados disponíveis para responder a perguntas sobre produtos, estoque e pedidos. Se faltarem informações ou a pergunta exigir julgamento, sinaliza a necessidade de atendimento humano.
## Decisões de arquitetura
**Frontend em HTML, CSS e JavaScript → API REST em Node.js e Express → SQLite.** O Express mantém a sessão, valida as operações e controla o acesso aos dados. O processo local em Python classifica a intenção da mensagem. A consulta fica no Express, com escopo da conta autenticada. A integração com a Nuvemshop sincroniza pelo servidor e mantém os dados importados em tabelas próprias.
## Como avaliar o case
1. Percorra o fluxo de catálogo, venda e estoque e veja onde a transação mantém os registros consistentes.
2. Compare o funcionamento local com a sincronização opcional. Os testes da integração usam respostas controladas.
3. Veja como o assistente lida com dados ausentes e sinaliza situações que exigem atendimento humano.
## Limites e próximos passos
O painel e o assistente são voltados à operação interna. A integração real depende de credenciais e sincronização. Retenção do histórico, cadastro de FAQs e permissões mais granulares são evoluções previstas. Demonstração pública, adoção comercial e resultados em produção não foram verificados.

[Repositório](https://github.com/mirialaispires/memomi-hub) · [Instalação local](https://github.com/mirialaispires/memomi-hub#requisitos-e-instala%C3%A7%C3%A3o) · [Documentação do backend](https://github.com/mirialaispires/memomi-hub/blob/main/backend/README.md) · [Teste do fluxo venda–estoque](https://github.com/mirialaispires/memomi-hub/blob/main/backend/test/data-persistence.test.js)
