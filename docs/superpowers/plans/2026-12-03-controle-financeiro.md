# Controle Financeiro Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development. Execute the authorized request continuously and review the complete result.

**Goal:** Transformar a planilha em PWA simples com isolamento por usuário.
**Architecture:** Frontend estático com Supabase Auth e Postgres RLS; importação local de XLSX.
**Tech Stack:** HTML/CSS/JS, Supabase JS 2.120.0, SheetJS 0.20.3, Node test.
**Spec:** ../specs/2026-12-03-controle-financeiro-design.md

## Global Constraints
Manter a planilha como autoridade; sem dados pessoais no bundle, sem service role no browser; não alterar projetos diferentes do solicitado.

## Review Focus
Lançamento sem data deve permanecer no saldo. Importar duas vezes não duplica. Casa não duplica dinheiro no saldo. Um usuário não acessa fontes ou registros de outro. Taxa CDI ausente não vira rendimento zero garantido.

### Task 1: Cálculos e importação
- [ ] Escrever testes dos totais e projeções com resultados independentes e de importação do XLSX real; observar falhas.
- [ ] Implementar dist/domain.js e dist/importer.js nos contratos acordados.
- [ ] Executar node --test e reconciliar totais com a origem.

### Task 2: Persistência e segurança
- [ ] Criar supabase/schema.sql com ownership, checks, FK composta, índices e importação atômica.
- [ ] Criar dist/data.js com Auth e CRUD; paginação e erros explícitos. Demonstração somente em memória.
- [ ] Quando houver acesso ao projeto, inspecionar schema, aplicar DDL, testar isolamento e advisors.

### Task 3: Interface e PWA
- [ ] Implementar dist/index.html, app.js e styles.css: login, resumo, CRUD de lançamentos e Casa, fontes, filtros, importação e exportação.
- [ ] Criar manifesto, ícones, service worker de interface e servidor local.
- [ ] Validar os fluxos no navegador, testes de cálculos, revisão independente e publicação Sites privada.
