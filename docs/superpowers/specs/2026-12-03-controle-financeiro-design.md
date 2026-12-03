# Controle Financeiro

PWA pessoal simples em português, baseado exclusivamente na estrutura do XLSX fornecido. Login aprovado: e-mail e senha. Cada usuário possui seus próprios dados no projeto Supabase gxtdczmmthaiwdwkqbuq.

## Escolhas de implementação
HTML, CSS e JavaScript sem framework ou compilação reduzem manutenção; bibliotecas Supabase JS 2.120.0 e SheetJS 0.20.3 ficam locais. Framework com servidor não traz benefício para este cadastro. Supabase Auth e tabelas com RLS são responsáveis pela autenticação e persistência. Publicação privada no Sites.

## Comportamento
Resumo: entradas, saídas, saldo por origem, fluxo mensal, despesas por TAG, reserva da casa e projeção bruta. Controle: CRUD de fontes e lançamentos com valor assinado, origem, TAG, data e descrição. Origens iniciais preservam as cinco colunas da planilha. Casa: CRUD de aportes com quantidade, valor total, datas, tipo de taxa, taxa, instituição e TAG de origem. Renda fixa e dividendos têm projeções separadas; CDI é hipótese editável, sem taxa atual inventada. Rendimentos são brutos e não garantidos.

Importação lê o arquivo XLSX no navegador, mostra avisos e exige ação de importar. Dados pessoais não são distribuídos no site. Datas ausentes permanecem ausentes e podem ser corrigidas. A reserva positiva integra entradas e saldo como na planilha. Aportes da Casa não geram saída automática nem são somados ao saldo financeiro para evitar dupla contagem. Importações repetidas não duplicam linhas.

Manifesto, ícones 192/512 e service worker fornecem instalação e abertura da interface offline. Dados financeiros não ficam no cache do service worker; gravações exigem conexão. Login, cadastro, recuperação de senha e logout. Modo demonstração separado, com dados fictícios em memória.

## Restrições e situação
A conexão denominada Conta de Projetos foi disponibilizada e o acesso ao projeto solicitado foi confirmado. Usar explicitamente essa conexão em todas as chamadas do Supabase. Não utilizar outro projeto. Validar backend e isolamento antes da entrega. Configuração dos links de confirmação e recuperação pode exigir autenticação manual do usuário no painel, pois o conector não expõe essa configuração.
