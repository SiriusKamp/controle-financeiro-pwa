# Listas editáveis e gastos mensais Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development; files are owned by separate agents and root integrates.

**Goal:** Listas editáveis nos selects e baixa mensal manual segura.
**Architecture:** Opções por usuário, modelos mensais e transações mensais únicas; RPCs invoker com RLS. Frontend estático existente e modo demonstração equivalente.
**Tech Stack:** HTML/CSS/JS, Supabase Auth/Postgres, Node test.
**Spec:** ../specs/2026-12-03-listas-mensal-design.md

## Global Constraints
Preservar dados existentes, isolamento e importação. Fuso America/Sao_Paulo. Nenhum lançamento real sem clique. Não publicar no Sites.

## Review Focus
Baixa concorrente não duplica. Virada de mês volta a pendente. Renomear preserva vínculos e não afeta outro usuário. Exclusão de lançamento pago retorna a pendente. Editar modelo não altera baixa passada.

### Task 1: Banco e RPCs
- [x] Criar migração incremental, backfill de opções e testes SQL transacionais.
- [x] Testar isolamento, reimportação, rename, referência cruzada, dupla baixa e histórico.
- [x] Aplicar somente no projeto gxtdczmmthaiwdwkqbuq; rollback dos fixtures confirmado. Revisão de advisors ao final.

### Task 2: Dados e regras
- [x] Testes antes da implementação para opções e baixa mensal no demo.
- [x] Ampliar data.js e criar monthly.js com data no fuso, competência e estado pago/pendente.
- [x] Executar suite completa: 30/30. Clique concorrente no demo e constraint/lock revisados no banco; duas sessões SQL simultâneas não foram executadas.

### Task 3: Interface
- [x] Selects e gerenciadores de listas em lançamentos/Casa/modelos mensais.
- [x] Tela Gastos mensais com CRUD, pausa e botão Dar baixa com estado pendente/pago.
- [x] Atualizar cache PWA, testar navegador desktop/mobile e revisar código. Três achados corrigidos: instituição120, rascunho com espaços, não recriar TAG renomeada.
