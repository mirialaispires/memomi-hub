# Memomi Hub · Case de produto

> Da venda registrada ao estoque atualizado: consistência dos dados em um painel de gestão comercial.

[← Voltar ao repositório](../README.md) · [Guia técnico](guia-tecnico.md)

## Contexto

Pequenos negócios podem depender de planilhas, ferramentas de catálogo e registros financeiros que não se comunicam. O projeto foi concebido para uma necessidade real de gestão de loja relatada pela autora; a aplicação reúne operação e consulta em um painel autenticado, com uso local e integração opcional à Nuvemshop.

## Fluxo central: registrar uma venda

**Objetivo:** impedir que uma venda seja registrada sem a movimentação correspondente de estoque.

1. O usuário seleciona produtos locais e quantidades.
2. O servidor valida os itens, a disponibilidade, os preços do catálogo e o desconto.
3. A transação SQLite grava a venda, atualiza os saldos e registra o histórico de movimentações.
4. Se a operação falha, as alterações não devem ser aplicadas parcialmente. Cancelar uma venda devolve as unidades ao estoque.

O exemplo concreto pode ser reproduzido pelos testes existentes: um produto fictício parte de um estoque conhecido, uma venda altera seu saldo, e tentativas inválidas são rejeitadas. Confira a [rota de vendas](../backend/src/routes/data.js) e o [teste de persistência](../backend/test/data-persistence.test.js).

## Decisões e trade-offs

| Decisão | Benefício | Limite |
| --- | --- | --- |
| Transação no SQLite | Venda e estoque permanecem consistentes na mesma operação. | O projeto usa uma instância de banco local; escalabilidade distribuída não é uma meta verificada. |
| Snapshots da Nuvemshop em tabelas dedicadas | Dados sincronizados podem ser consultados sem duplicação por ID remoto. A operação local não exige token. | A atualização depende da sincronização e não representa necessariamente o estado remoto em tempo real. |
| Classificação de intenções em Python | Respostas reproduzíveis e baseadas nos registros disponíveis. | O classificador não é um LLM, não entende toda formulação e não inventa informações ausentes. |
| Sessão e CSRF no Express | O backend valida o acesso às operações e protege o envio de requisições. | O assistente é interno, e permissões mais granulares são uma evolução prevista. |

## O que avaliar

- **Integridade comercial:** o preço e a quantidade disponíveis são determinados no servidor, e não aceitos como verdade a partir do navegador.
- **Integrações:** [sincronizações e upserts](../backend/src/nuvemshop/repository.js) preservam os identificadores remotos; os [testes](../backend/test/nuvemshop.test.js) usam respostas controladas.
- **Privacidade e confiabilidade:** o [classificador Python](../backend/assistant/intent_classifier.py) usa regras e a biblioteca padrão; o [serviço Node](../backend/src/assistant/service.js) consulta dados registrados e sinaliza atendimento humano quando não é possível responder.
- **Testabilidade:** o [teste de integração do assistente](../backend/test/assistant.test.js) cobre autenticação, validação e histórico.

## Situação e próximos passos

O código implementa operações locais, sincronização opcional e o assistente interno. A integração real depende de credenciais válidas, o uso público não está demonstrado e resultados de adoção ou desempenho em produção não foram verificados. Por isso, este case não afirma percentuais de economia, usuários ativos ou métricas comerciais.

Evoluções possíveis: demonstração isolada com base fictícia, retenção de histórico, cadastro de FAQs e permissões mais granulares.

[Executar a aplicação](../README.md#requisitos-e-instalação) · [Documentação do backend](../backend/README.md)
