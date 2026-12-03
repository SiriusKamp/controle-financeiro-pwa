# Listas editáveis e gastos mensais

O pedido é tornar TAGs de lançamentos, instituições e TAGs de origem da Casa selecionáveis e editáveis, além de cadastrar gastos que aguardam baixa a cada mês.

## Implementação escolhida

Manter HTML/CSS/JS e Supabase existentes. Uma tabela de opções por usuário guarda os três tipos de lista; os campos de texto existentes permanecem compatíveis com importações e registros atuais. Renomear uma opção atualiza os registros do próprio usuário de forma atômica. Opções utilizadas não são excluídas; podem ser renomeadas. Alternativa de trocar todos os registros para FK de opções foi descartada por exigir migração maior sem benefício para este pedido.

Gastos mensais são modelos com descrição, origem, TAG e valor positivo. A interface mostra o mês atual no fuso America/Sao_Paulo. Pendência vermelha tem texto Pendente; após clicar em Dar baixa, uma RPC autenticada cria uma saída no controle financeiro com a data atual e marca a competência mensal como paga, em verde. Restrição única no banco evita duas baixas para o mesmo modelo e mês, mesmo entre abas. No mês seguinte o mesmo modelo volta a ficar pendente, sem jobs ou lançamentos automáticos antes do clique. Editar o modelo afeta as próximas baixas; o histórico permanece. Pausar o modelo impede novas baixas e preserva movimentos anteriores.

Exemplo do pedido: Pós Graduação, TAG Gastos Mensais, origem Salário, R$370. O exemplo será usado em demonstração/testes, sem criar uma conta a pagar real sem ação do usuário.

Todos os dados continuam por usuário com RLS; referências a origens de outra pessoa são recusadas. A migração preserva a planilha já importada e preenche as listas a partir dos valores existentes. Novas importações também registram suas opções. Não republicar no Sites, pois o usuário pediu a retirada daquela publicação e passou a configurar Vercel/GitHub.
