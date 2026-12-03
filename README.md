# Controle Financeiro PWA

PWA simples em português, baseado nas abas **Controle Financeiro** e **CasA** da planilha fornecida. Login por e-mail e senha, dados por usuário no Supabase, fontes independentes, lançamentos, aportes da casa, gráficos e projeções.

## Executar

Node.js 24: `node scripts/serve.mjs`, abrir http://127.0.0.1:4173. Sem instalação de dependências ou etapa de build. `node --test --test-isolation=none` executa os testes. Os atalhos `npm start` e `npm test` também funcionam em instalações que incluem npm. O diretório `dist` pode ser hospedado em qualquer serviço estático HTTPS.

## Dados e autenticação

O projeto Supabase é `gxtdczmmthaiwdwkqbuq`. `dist/config.js` contém somente a URL e uma chave **publicável**, destinada ao navegador. Nunca colocar chave secreta ou service_role no frontend. O schema e as políticas estão em `supabase/schema.sql`; os controles de catálogo em `supabase/verify.sql`.

Para uma instalação nova, executar primeiro `supabase/schema.sql` e depois a migração `supabase/20261203_lists_monthly.sql`. Em uma instalação existente, aplicar somente a migração incremental uma vez. O projeto configurado já recebeu o schema inicial; verifique as migrações registradas antes de repetir uma alteração.

Na configuração de Authentication > URL Configuration do Supabase, cadastrar a URL publicada como Site URL e como Redirect URL para confirmação de e-mail e recuperação de senha. Para desenvolvimento, cadastrar `http://127.0.0.1:4173/`. Se confirmação de e-mail estiver habilitada, confirmar a mensagem antes do primeiro login. O aplicativo não armazena senhas.

## Uso

Criar uma conta e usar **Importar planilha** para selecionar o XLSX original. A leitura acontece no navegador; o arquivo inteiro não é enviado ao servidor. Conferir avisos e confirmar. Importações repetidas do mesmo conteúdo não duplicam linhas. A TAG de origem da Casa pode ser preenchida no app. O botão Exportar gera cópia JSON dos registros; não substitui backup do banco e sua reimportação não está implementada.

Os dados reais da planilha não fazem parte dos arquivos hospedados. A demonstração usa exemplos fictícios em memória e reinicia ao recarregar.

A reserva positiva participa das entradas e do saldo, como na planilha. Os aportes da Casa são independentes do controle financeiro; o app não cria uma despesa automática. O capital da Casa não é somado ao saldo financeiro. Lançamentos sem data ficam visíveis para revisão e entram no saldo geral; gráficos mensais exigem data.

TAGs dos lançamentos, instituições e TAGs de origem da Casa são listas selecionáveis. Os botões de gerenciamento permitem criar, renomear e excluir opções sem uso, sem perder o formulário em preenchimento. Renomear atualiza os registros vinculados do próprio usuário; opções em uso podem ser renomeadas, mas não excluídas.

Em **Gastos mensais**, cadastrar descrição, origem, TAG e valor. O modelo começa como **Pendente** em vermelho. **Dar baixa** cria uma saída com a data do clique no fuso `America/Sao_Paulo` e exibe **Pago** em verde. A mesma despesa não pode receber duas baixas no mesmo mês, inclusive em abas diferentes. No mês seguinte volta a ficar pendente. Editar o modelo altera próximas baixas e preserva o histórico; pausar impede novas baixas. Excluir o lançamento da baixa deixa o mês pendente novamente. O exemplo Pós Graduação/R$370 é apenas um exemplo de uso, sem cadastro ou pagamento automático na conta real.

## Projeções

São estimativas brutas, sem impostos, tarifas, inflação, oscilação de cotação ou garantia. CDI é uma hipótese fornecida pelo usuário. A aproximação anual é CDI × percentual contratado; usa composição anual e dias corridos/365, sem calendário de dias úteis. A taxa mensal é composta para equivalente anual. A projeção começa hoje ou na data futura de entrada e para na saída informada. A coluna original Taxa não informa período e, por isso, exige escolher mensal/anual para estimar. Dividendos usam quantidade × valor esperado por unidade e periodicidade, sem reinvestimento. Resgates concluídos não geram projeções.

## PWA

Manifesto, ícones 192/512 e service worker permitem instalar em navegadores compatíveis e abrir a interface offline. O service worker não armazena respostas do Supabase. Consultar e salvar dados exige conexão; não existe fila offline de alterações.

## Bibliotecas

Bibliotecas oficiais vendorizadas para não depender de CDN no uso: `@supabase/supabase-js` **2.120.0** (MIT) e SheetJS Community Edition **0.20.3** (Apache-2.0). Arquivos em `dist/vendor`. Código próprio sem framework. Nenhum segredo ou dado pessoal deve ser incluído no repositório.
