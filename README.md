# Romaneio ERP

Demonstração de ERP vertical para distribuidora de produtos de consumo. O projeto conecta compras, recebimentos, lotes, estoque por depósito, vendas, separação, expedição e financeiro operacional.

## Ambiente

- Interface Next.js publicada na Netlify; API executada em Cloudflare Workers.
- Cloudflare D1 para dados persistentes e migrations gerenciadas pelo projeto.
- Dados inteiramente fictícios; nenhuma integração de pagamento, frete ou fornecedor é chamada.
- Os arquivos WebP em `public/images/` são assets otimizados para esta demonstração. A folha de catálogo contém 12 fotografias distintas, exibidas como recortes diferentes nos produtos.

## Acesso demonstrativo

Os perfis são selecionados na tela de entrada. A senha é injetada no Cloudflare Worker como secret `DEMO_PASSWORD`; o valor não fica no código nem neste repositório. O acesso é somente para dados fictícios.

## Regras operacionais

### Compras e recebimentos

1. Um pedido começa como **Em aberto**.
2. Cada recebimento indica item, quantidade, depósito, código do lote e validade.
3. Recebimentos parciais criam lotes e movimentos separados; o pedido permanece parcial até completar todas as quantidades.
4. Cada recebimento gera uma conta a pagar pelo custo recebido, com o prazo de pagamento do fornecedor. Assim, um pedido recebido em duas etapas gera dois títulos proporcionais.
5. Não é aceito receber mais do que o saldo ainda pendente do item nem registrar lote vencido.

### Vendas, reserva e expedição

1. Vendas podem conceder até **5%** de desconto. Administração pode conceder até **15%**. O administrador configura os dois tetos, até o limite demonstrativo de 20%.
2. Cada cliente usa sua tabela de preço (**Padrão, Varejo, Atacado ou Rede**). O valor unitário é resolvido no servidor e gravado no item do pedido; alterações de preço atualizam as quatro tabelas demonstrativas.
3. Ao criar um pedido, o sistema verifica o depósito escolhido e reserva apenas lotes não vencidos. A alocação segue **FEFO** (*first expired, first out*): vence primeiro, sai primeiro.
4. O pedido passa por **Aguardando separação → Conferido** ou **Com divergência → Expedido**.
5. A conferência registra a quantidade solicitada e a quantidade encontrada sem apagar a linha original. O envio pode concluir uma divergência registrada; o estoque baixa apenas o que foi conferido e libera a reserva restante.
6. O contas a receber é criado ao registrar a venda e ajustado ao valor efetivamente expedido. A liquidação é demonstrativa e pode ser parcial.

### Estoque e alertas

- **Disponível = saldo físico − reservado**. Reserva não reduz o saldo físico; expedição efetiva a baixa.
- O alerta de mínimo compara saldo disponível consolidado com o mínimo cadastrado por produto. A sugestão de reposição é a diferença entre esses valores.
- A janela de alerta de validade é configurável (30 dias por padrão). Lotes vencidos não são elegíveis para novas vendas.
- Transferências preservam código, custo e validade do lote, registrando origem e destino.
- Ajustes exigem justificativa. Baixas não podem consumir unidades já reservadas.
- As quantidades de lote têm restrições no D1 para impedir saldo negativo e reserva superior ao saldo físico.

## Matriz resumida de acesso

| Área / ação | Admin | Compras | Estoque | Vendas | Financeiro |
|---|---:|---:|---:|---:|---:|
| Dashboard e relatórios | ✓ | ✓ | ✓ | ✓ | ✓ |
| Criar produto / alterar preço | ✓ | — | — | — | — |
| Fornecedor e pedido de compra | ✓ | ✓ | Receber | — | — |
| Estoque, ajuste e transferência | ✓ | — | ✓ | Consulta | — |
| Cliente e pedido de venda | ✓ | — | — | ✓ | — |
| Separação e expedição | ✓ | — | ✓ | — | — |
| Contas e liquidações | ✓ | — | — | — | ✓ |
| Regras operacionais | ✓ | — | — | — | — |
| Auditoria | Completa | Própria | Própria | Própria | Própria |

O menu é filtrado por perfil e o servidor repete a validação; ocultar um botão não é tratado como controle de segurança.

## Roteiro de demonstração

1. Entre como Administrador e mostre o painel, os alertas de estoque/validade e os dados identificados como fictícios.
2. Abra **Compras**, crie um pedido com Café e Arroz e faça um recebimento parcial indicando lote, validade e depósito. Mostre que o pedido continua parcial, que o saldo aumentou e que nasceu uma conta a pagar proporcional.
3. Abra **Vendas**, crie um pedido para um cliente e mostre o limite de desconto. O sistema reserva os lotes FEFO no depósito escolhido.
4. Abra **Separação e expedição**, reduza uma quantidade na conferência para registrar divergência. Conclua o envio e mostre a baixa de estoque, o saldo reservado liberado e o valor do recebível ajustado.
5. Abra **Financeiro**, registre uma liquidação parcial e depois complete o saldo. Mostre a situação e a trilha em **Auditoria**.
6. Em **Estoque**, transfira um produto entre depósitos ou faça um ajuste justificado. Exporte posição de estoque, vendas e compras em CSV.
7. Saia e selecione Vendas. Tente usar uma ação restrita para mostrar que o servidor a bloqueia.

## Estrutura de dados e rastreabilidade

As tabelas normalizadas guardam produtos, terceiros, depósitos, lotes, pedidos e itens, alocações FEFO, movimentos, expedições, lançamentos financeiros, sessões e auditoria. Movimentações e auditorias são registros append-only da operação; saldo atual fica associado ao lote. Migrações de esquema ficam em `drizzle/`; a carga fictícia é idempotente e separada das migrations.

## Desenvolvimento local

Use Node.js 22.13 ou superior. As migrations locais do D1 são aplicadas pela rotina de preview do Sites. Não coloque credenciais reais neste projeto. Os dados do Site publicado são independentes dos dados D1 locais.

## Implantação

Antes de publicar, valide a interface com `cd netlify-app`, `npm ci` e `npm run build`. O arquivo `package-lock.json` deve acompanhar as dependências de `package.json`.

A interface para Netlify fica em `netlify-app/`. A API Cloudflare Workers usa `worker/api.ts` e o binding D1 definido em `wrangler.api.toml`. O arquivo `netlify.toml` configura o build de produção no diretório `netlify-app`.

1. Publique o Worker com `npx wrangler deploy --config wrangler.api.toml` após autenticar o Wrangler na conta Cloudflare correta.
2. Configure `ROMANEIO_API_URL` na Netlify com a URL HTTPS do Worker (sem barra final). O proxy same-origin em `/api/*` encaminha as chamadas e mantém cookies e respostas.
3. Aplique ao D1 as migrations em `drizzle/` antes de liberar o app. A migração inicial já inclui as restrições de saldo e reserva; a carga de dados de demonstração deve ser executada pelo Worker.
4. Configure a URL principal do site como `romaneiocentral.netlify.app` e verifique os headers CSP no deploy publicado.

O login demonstrativo é compartilhado e não serve para contas reais. Antes de adaptar o sistema a dados de clientes, substitua as credenciais fictícias e faça revisão independente de autenticação, proteção de abuso e políticas de acesso.
