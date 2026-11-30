---
name: area-social
description: Mapa e regras da área de Social Media do Lone OS (pauta, quadro, card, calendário, aprovação do cliente, agendamento, no ar, inbox, legendas, acessos). Use SEMPRE que for criar, corrigir, auditar ou explicar qualquer coisa em /social, /calendar, ContentCardModal, QuadroProducao, content-cards, calendário estratégico, portal de aprovação ou notificação do social, ou quando alguém da equipe disser "meu card sumiu", "não salvou", "duplicou", "o cliente aprovou e não mudou". Para conteúdo e estratégia de post, use a skill de estratégia de marca, não esta.
---

# Área Social — como funciona e o que não pode quebrar

Leia antes: `docs/PLAYBOOK_SOCIAL.md` (regra do negócio), `docs/PROCESSO_SOCIAL_DESIGNER.md` (passagem de bastão),
`docs/ERRO_RECUPERAVEL.md` (regra de produto). Defeitos abertos: `docs/PROMPT_CORRECAO_SOCIAL_DESIGNER.md`.

## Onde mora cada coisa

| Assunto | Arquivo |
|---|---|
| As seis etapas (nome, ordem, status do banco) | `lib/conteudo/etapas.ts` — nunca comparar status na mão; usar `statusNaEtapa` |
| Regra de transição (pura) | `lib/conteudo/producao.ts` (`planejarTransicao`, `planejarMovimento`, `camposDaTroca`) |
| Transição no servidor | `lib/conteudo/producao-server.ts` (`executarTransicao`, `pedirArteSemCard`) |
| Leitura do quadro | `lib/conteudo/quadro.ts` |
| Tela | `app/social/page.tsx`, `components/conteudo/QuadroProducao.tsx`, `components/ContentCardModal.tsx` |
| Store | `stores/useContentStore.ts` (atualização otimista com volta) |
| Criar/editar card | `app/api/content-cards/*` — colunas liberadas em `campos.ts` |
| Novo conteúdo (modal) | `components/social/NovoConteudoModal.tsx` — "Mandar para o designer agora" (`lib/conteudo/novo-card.ts`) e aviso de dia do título (`lib/conteudo/data-do-titulo.ts`) |
| Artes e referências | `components/kanban/CardArtAttachments.tsx`, `components/social/CampoReferencias.tsx`, `/api/upload-art`, `lib/upload/` |
| Envio e cobrança do cliente | `/api/cs/enviar-aprovacao`, `lib/cs/envio-aprovacao.ts`, `lib/conteudo/cobrar-cliente.ts` |
| Aprovação no portal | `app/api/portal/[token]/content`, `.../approve`, `components/portal/PortalContent.tsx` |
| Post no ar | `lib/conteudo/no-ar.ts`, `lib/conteudo/dados.ts` |
| Calendário estratégico | `components/client-tabs/CalendarioEstrategico.tsx`, `/api/cs/calendario` |
| Salvar o card aberto | `lib/conteudo/edicao-card.ts` (+ `-server`) e `useEdicaoDoCard` — só o que mudou, com a base |
| Plano vira card (uma vez por peça; dia com outro card de plano volta em `ocupadas` e a pessoa decide) | `lib/cs/plano-abrir-server.ts` — painel e WhatsApp usam o mesmo `criarCardDaDecisao` |
| Acessos do cliente | `components/social/AcessosTab.tsx`, `lib/clients/mudancas-acesso.ts` (`null` apaga) |
| Quem contratou social | `lib/clients/servico.ts` (o banco repete: `limpar_social_sem_servico`) |

## Regras que já custaram caro

1. **Referência não é arte.** `card_attachments.tipo`: `referencia`, `entrega` ou nulo (legado). Só a entrega atual vai a cliente,
   zip, prévia e portal. Regra certa: `lib/cs/envio-aprovacao.ts`.
2. **Dono do card = social do cliente**, não quem clicou (`socialDoCard`, `lib/conteudo/dono-social.ts`). Trocar o social não move os abertos sozinho: `oferecerMoverCards` pergunta à gestão.
3. **Social só em quem contratou.** `temSocial`, nunca "tem nome gravado".
4. **Nome de pessoa é texto** em cliente, card e tarefa. Comparar com `mesmaPessoa` (`lib/equipe/pessoa.ts`), nunca `===`; quem renomeia propaga.
5. **O ajuste do cliente entra no briefing** (`lib/cs/card.ts`). Salvar campo não tocado apaga o recado dele.
6. **Data é SP.** Usar `todaySP`, `spDateStr`; `due_date` é data seca.
7. **Aviso é para alguém:** `target_user` sempre que houver dono. Sem dono vira ruído. Link de card sai de `lib/notificacoes/destino.ts` (designer → `/design`).
8. **Nada sai para o cliente sem prévia, destinatário e proteção contra clique duplo.**

9. **O que foi digitado não se perde.** Fechar usa `podeDescartar` + `useFecharComEsc`; falha mantém o texto no campo; sucesso e notificação
   só depois do servidor. Texto com base não é otimista.
10. **Repetir o envio não repete o efeito:** `chaveDoEnvio` (por formulário, sem o conteúdo: repetir igual devolve o card, corrigido atualiza só o que mudou) ao criar card; alteração pendente soma (`lib/conteudo/motivo-alteracao.ts`).
11. **Não carregou ≠ vazio:** leitura que pode falhar lança (`ler…`), a rota manda `null` + motivo em `erros`, a tela usa `ErroDaCarga`.
12. **Avaliação vale para a rodada** (`avaliacaoDaRodada`): recusa anterior à entrega não esconde os botões. Miniatura = `arteEmAvaliacao`.
13. **Trava de concorrência usa o valor lido do banco**, nunca o `updated_at` que mandamos: o gatilho troca. Mock de teste precisa imitar isso.

## Ao mexer

1. Siga o clique até o banco: componente → store → rota → lib → coluna e gatilho. O defeito raramente está na tela.
2. Pergunte: e se a rede cair? outra pessoa salvou no meio? clicou duas vezes? é o colega cobrindo férias? é celular?
3. Transição de etapa passa por `producao*.ts`. Carimbos juntos: `status`, `status_changed_at`, `column_entered_at`, confirmação e agenda.
4. Teste em `tests/` (nomes inventados) que falha antes. Modelos: `tests/kanban-move.test.ts`, `tests/content-cards-campos.test.ts`,
   `tests/conteudo-producao*.test.ts`.
5. Tela nova ou tocada: skill `designer` (tokens, dois temas) e 375 px.
