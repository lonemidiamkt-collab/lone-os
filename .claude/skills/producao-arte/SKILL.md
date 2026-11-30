---
name: producao-arte
description: Mapa e regras da produção de arte no Lone OS (fila do designer, pedido de arte, entrega, ajuste, versões, kit da marca, upload e HEIC, carga, designer do cliente). Use SEMPRE que for criar, corrigir, auditar ou explicar qualquer coisa em /design, Modo foco, EntregarArte, design-requests, upload de arte, referências, logo e materiais do cliente, ou quando alguém disser "a demanda não aparece para mim", "a arte não subiu", "foi a versão errada", "não consigo pôr o designer no cliente". Para visual de tela (cores, tipografia, tema), use a skill designer.
---

# Produção de arte — como funciona e o que não pode quebrar

`designer` (skill) = aparência das telas. Esta = o trabalho de quem desenha. Leia antes: `docs/PROCESSO_SOCIAL_DESIGNER.md`,
`docs/pesquisa-area-designer-2026-09.md`, `docs/ERRO_RECUPERAVEL.md`. Defeitos abertos: `docs/PROMPT_CORRECAO_SOCIAL_DESIGNER.md`.

## Onde mora cada coisa

| Assunto | Arquivo |
|---|---|
| De quem é a demanda | `lib/design/dono.ts` (pedido > carteira do cliente > ninguém) |
| Quem recebe a que nasce | `lib/design/atribuicao.ts` + `atribuir-server.ts` (carteira > histórico > menor carga; férias fora) |
| Fila e colunas do designer | `lib/conteudo/fila-designer.ts`, `components/design/*` |
| Estado e transição | `lib/conteudo/producao.ts`, `producao-server.ts` — a etapa mora no card; a fila é leitura |
| Quem pode mexer | `app/api/design-requests/permissao.ts` |
| Entregar | `lib/ops/entregar-arte.ts`, `/api/ops/entregar-arte` (RPC transacional, idempotente, versionada em `creative_deliveries`) |
| Upload | `/api/upload-art`, `lib/upload/limites-arte.ts` (10 MB, 20 por card) |
| Kit da marca e materiais | `/api/conteudo/kit-marca`, `client_brand_assets`, `components/clients/MarcaDoCliente.tsx`, Creative Wallet |
| Carga e prazo | `lib/conteudo/capacidade.ts`, `prazoArte` |
| Designer do cliente | regra única em `lib/clients/equipe-do-servico.ts`; campo `CampoResponsavel`; telas `NewClientModal`, `EditClientModal`, `app/clients/pending`, `DadosTab` |
| Nome da pessoa | `lib/equipe/pessoa.ts` (`mesmaPessoa`); renomear: `lib/equipe/renomear-server.ts` + `renomear_pessoa_equipe` |

## Regras que já custaram caro

1. **Demanda sem dono some.** Nasce com dono; se não houver, aparece em "Sem designer" e qualquer designer pode pegar: pegar = assumir + iniciar (`deveAssumir`). Dois juntos: um leva, o outro recebe 409 com o nome. Sem nome na equipe não assume.
2. **Cada designer na própria fila**, com a do colega a um clique (para ajudar). Assumir uma peça não muda a carteira.
3. **Entrega só pelo botão Entregar.** Subir arquivo não é entregar. Versão nova derruba conferência e aprovação da anterior.
4. **Versão atual = última linha de `creative_deliveries`.** Toda tela que mostra ou baixa arte usa essa regra, não "todo anexo entrega".
5. **Card na tela é identificado pelo id**, nunca pela posição na lista: a fila recarrega sozinha.
6. **Prazo da arte ≠ data do post.** Atraso se mede pelo prazo da arte contra a primeira entrega.
7. **Cliente só de tráfego** pede criativo e pode ter designer escolhido à mão; não entra na redistribuição automática.
8. **Não carregou ≠ não tem.** "Não usar", logo e versões que falharam aparecem como falha: o designer decide com isso. Fila só diz "zerada" com cards e carteira carregados; número sem carga é "—".
9. **Dois pedidos de alteração somam** (`lib/conteudo/motivo-alteracao.ts`): no card, os dois inteiros; em lista, `resumoDoMotivo`.
10. **Arte colada no modo foco é do card** em que foi colada; sair ou trocar pergunta (`lib/conteudo/fila-do-foco.ts`).

## Arquivos e HEIC

- Reconhecer formato por **extensão e bytes**, não por `file.type` (vem vazio no Windows). HEIC e MP4 começam com o mesmo `ftyp`: olhar a marca.
- HEIC de iPhone: o `sharp` deste projeto **não decodifica** (HEVC). Converter para JPEG **no navegador**; no servidor custou
  ~5 s e ~650 MB por foto num Mac e derrubaria a VPS.
- Entrada de arquivo nova usa `usePrepararImagens`/`prepararImagens`; mostrar arquivo guardado usa `ImagemGuardada`. Não criar regex própria.
- Chrome e Windows não mostram HEIC em `<img>`. Aceitar sem converter é trocar a recusa por imagem quebrada.
- Um arquivo ruim não derruba o lote; a frase diz nome, motivo e o que fazer. Limite escrito antes, num lugar só.

## Pedido pronto para começar

Objetivo · produto e preço · texto exato · formato, medida e quantidade · prazo · referência com o porquê · o que não pode · arquivos.
Faltou: devolver no mesmo dia com o que falta (`faltasNoPedido`, `motivoDasFaltas`). Adivinhar vira ajuste.

## Ao mexer

Dois designers ao mesmo tempo? Fila recarregou no meio? Rede caiu depois do upload e antes da entrega? Clicou no card errado? Está
no celular? Cada pergunta é um teste. Modelos: `tests/design-dono.test.ts`, `design-atribuicao`, `design-requests-permissao`,
`conteudo-fila-designer`, `upload-limites-arte`, `ops-entregar-arte-cliente`. Nomes inventados.
