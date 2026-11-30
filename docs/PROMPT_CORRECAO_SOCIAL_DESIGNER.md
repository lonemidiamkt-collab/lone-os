# Correção total — Social Media e Designer (25/11/2026)

> Prompt de execução. Serve para uma sessão do Claude Code na raiz do Lone OS. Cada item traz onde
> está o defeito, o que acontece hoje, como fica e o teste que prova. Os achados foram lidos no código
> de `deploy/budget-only` (`7fcee785`); nenhum dado de produção foi consultado.
> **Conferido** = relido linha a linha por uma segunda leitura. **Relatado** = achado de uma auditoria só:
> reproduza com um teste que falha ANTES de corrigir; se não reproduzir, registre e siga.

## Prompt pronto (para colar numa sessão)

> Execute docs/PROMPT_CORRECAO_SOCIAL_DESIGNER.md, uma onda por vez, na ordem. Leia antes CLAUDE.md,
> docs/ERRO_RECUPERAVEL.md, docs/PROCESSO_SOCIAL_DESIGNER.md e as skills area-social e producao-arte.
> Use os agentes social-media e designer-producao para corrigir (cada um só na sua área; o que cruza as
> duas fica com um só, dito antes) e o revisor-social-designer para conferir cada onda. Para cada item:
> reproduza com um teste que falha, corrija, rode o teste, e marque o item neste arquivo com o commit.
> Onde houver "Decisão", use o padrão escrito e siga, sem inventar outra regra. Não toque em produção,
> não aplique migration, não faça deploy. No fim de cada onda, me diga em português: o que mudou para o
> social, o que mudou para o designer, o que ficou de fora e o que eu preciso fazer.

## Regras de trabalho

1. Branch nova a partir de `origin/deploy/budget-only`, em worktree próprio. Uma onda = uma branch e um PR.
2. Teste primeiro: cada correção nasce com o teste que reproduz o defeito. Regra de negócio em função pura
   (`lib/`), tela e rota só chamam.
3. Uma fonte por regra. Formato e limite de arquivo, dono da demanda, troca de etapa, entrega atual e nome
   da pessoa já têm um lugar (ou ganham um aqui). Não copiar a regra para a segunda tela.
4. Falha nunca vira sucesso, vazio ou zero (docs/ERRO_RECUPERAVEL.md). Toda leitura confere `.error`; toda
   gravação confere linhas afetadas; toast de sucesso só depois do sim do servidor.
5. Nada digitado ou colado se perde: fechar, trocar de card, cair a rede e recarregar preservam ou perguntam.
6. Os dois temas, celular de 375 px e teclado funcionam em toda tela tocada (skill `designer`).
7. Repositório público: nenhum nome de cliente, pessoa, telefone ou valor em código, teste ou doc.
8. Migration: arquivo em `supabase/migrations/`, idempotente, e o código aguenta rodar antes dela. Quem
   aplica em produção é o dono.
9. `npx tsc --noEmit` (com `NODE_OPTIONS=--max-old-space-size=8192`) e `npx vitest run` antes do push. O
   hook repete os dois e leva 10 a 13 min. Nunca `--no-verify`.
10. Arquivo novo entra no git na hora. Ao final, o `insert` em `platform_updates` com o que a equipe vai notar.

## Decisões (padrão adotado até o dono dizer outra coisa)

| # | Pergunta | Padrão |
|---|---|---|
| D1 | O portal mostra arte para aprovar antes da revisão do social? | Não. Só a partir de "Com o cliente" |
| D2 | Cliente novo nasce com qual designer? | Com a sugestão de menor carga, marcada "sugestão"; quem cadastra confirma. Nunca o primeiro em ordem alfabética |
| D3 | Cliente só de tráfego pode ter designer fixo? | Pode, escolhido à mão (campo opcional). Segue fora da redistribuição automática de carteira |
| D4 | Pedido de arte com menos de 1 dia útil | Avisa e pede motivo; não bloqueia. O motivo fica no card |
| D5 | Pedido incompleto | Não vai para a fila sem objetivo, formato e prazo. "Enviar mesmo assim" pede motivo e marca o card |
| D6 | Trocar arte já conferida ou aprovada | Derruba conferência e aprovação e volta à Revisão interna |

---

## Onda 1 — O que a equipe pediu: HEIC e designer no cliente

### 1.1 HEIC aceito em toda a área — Conferido
**Hoje.** `lib/upload/limites-arte.ts` e `/api/upload-art` recusam HEIC. No Windows e em parte dos navegadores o
arquivo chega com `type` vazio e a recusa diz "Tipo não suportado ()". O reconhecedor de
`app/api/upload-art/route.ts` (`detectMime`) trata qualquer `ftyp` como MP4, então HEIC seria lido como vídeo.
Marca, estilo visual e catálogo também recusam. Onde HEIC já é aceito (cadastro, documentos, logo, portal), ele
é guardado cru e aparece quebrado no Chrome e no Windows. Há ainda `ModoFoco.tsx:38` com regex próprio.

**Medido.** `sharp` 0.34.5 lê o cabeçalho do HEIC do iPhone (HEVC) mas não decodifica. `heic-convert`/`libheif-js`
decodifica, com ~5 s e ~650 MB de memória para uma foto de 12 MP num Mac. Não serve na VPS (1 vCPU, 4 GB).

**Fica.** Conversão para JPEG **no navegador**, uma foto por vez, em Web Worker, com a biblioteca carregada só
quando aparece um HEIC (import dinâmico; avaliar `heic-to`: conferir licença LGPL, tamanho, CSP e HEIC de iPhone
recente).
- `lib/upload/imagem.ts`: reconhece HEIC/HEIF por extensão **ou** bytes (`ftyp` + marca `heic|heix|hevc|hevx|heim|heis|mif1|msf1`),
  nunca por `file.type`; distingue de MP4, MOV e AVIF. Mesma função no servidor e no navegador.
- `lib/upload/converter-heic.ts` (navegador): HEIC vira `.jpg` (qualidade 0,9, lado maior até 4096, rotação certa)
  antes da regra de tamanho. O limite vale para o arquivo convertido; HEIC de origem até 30 MB.
- Um ponto só (`prepararImagens(files)`) usado por todos: CampoReferencias, CardArtAttachments, EntregarArteModal,
  ModoFoco, Nova tarefa do `/design`, PedirArteModal, CreativeWallet, MarcaDoCliente, EstiloVisual, CatalogoProdutos,
  logo, documentos (cadastro e DadosTab) e portal. Arrastar e colar também.
- `accept` inclui `.heic,.heif`. O texto do limite passa a "PNG, JPEG, WebP, GIF ou HEIC (convertemos para JPEG)".
- A tela mostra "Convertendo 2 de 5…"; falha diz o nome do arquivo e o que fazer. Um HEIC ruim não derruba o lote.
- Servidor: HEIC cru que chegar a uma rota de arte leva 415 com frase clara, nunca "vídeo". Portal e cadastro:
  se a conversão falhar no aparelho do cliente, o original é aceito e guardado.
- HEIC já guardado: onde a tela faz `<img>`, mostra cartão "Foto HEIC" com **Converter e ver** e **Baixar**.

**Testes.** Reconhecimento por bytes (HEIC, HEIF `mif1`, MP4, MOV, AVIF, tipo vazio, extensão trocada); lote com 1 HEIC
ruim; limite aplicado depois da conversão; 415 no servidor. Trocar o caso de `tests/upload-limites-arte.test.ts:16-17`.
Prova manual: foto real de iPhone no Chrome/Windows e no Mac, da referência à arte baixada no zip.

**Feito (25/11/2026, branch `feature/onda1-heic-designer`).** `lib/upload/imagem.ts` (reconhece), `preparar-imagens.ts` (lote),
`converter-heic.ts` (navegador; nativo primeiro, depois `heic-to` 1.6.7, LGPL-3.0, ~3,2 MB carregados só quando aparece um HEIC),
`components/shared/ImagemGuardada.tsx` (HEIC já guardado). Conversão conferida no Chrome: foto de 12 MP em 5,6 s.
**Falta:** prova manual com iPhone real em Windows/Chrome e Safari. Cadastro, portal, Pendentes e ficha convertem, mas mostram só
"Enviando…" (sem "Convertendo 2 de 5…").

### 1.2 O designer não entra no cliente — Conferido (cinco causas no código)
1. **Campo escondido no cadastro.** `NewClientModal.tsx:196` não mostra Designer para `assessoria_social` (e grava vazio);
   `EditClientModal` e Pendentes mostram. São três cópias da regra.
2. **Campo escondido na edição.** `lib/clients/editar-cliente.ts:75-78` esconde Designer em `assessoria_trafego`,
   `trafego_pago`, `trafego_social_site` e `site` quando ainda não há ninguém: não existe como pôr o primeiro.
3. **Padrão alfabético.** `NewClientModal.tsx:198-206` e `pending/page.tsx:259-261` escolhem o primeiro da lista. Quem
   não é o primeiro nunca é sugerido. Em Pendentes, se a equipe ainda não carregou, fica vazio sem aviso.
4. **Nome como chave.** Cliente, pedido e tarefa guardam o NOME; filas e carteira comparam texto exato
   (`lib/design/dono.ts:55`, `app/clients/page.tsx:262`, `app/design/page.tsx`, `app/my-work/Hoje.tsx`,
   `app/calendar/Agenda.tsx:1361`). Renomear em Equipe (`app/api/team/route.ts`, PATCH) não propaga. Uma letra de diferença:
   o `Select` abre em branco e a pessoa some do próprio quadro.
5. **Lista que falha calada.** `lib/hooks/useTeamMembers.ts`: erro vira lista vazia sem mensagem; o cache vale até recarregar
   a página (pessoa nova não aparece); só entra papel `designer` (quem desenha com outro papel some); contas `qa-*` entram.

**Fica.**
- `lib/clients/equipe-do-servico.ts`: UMA regra (quem é obrigatório, opcional ou não se aplica por serviço), usada pelas três
  telas. Designer: obrigatório em growth, social, design e `trafego_social_site`; opcional nos demais (D3).
- Opção "Nenhum" e, quando o nome gravado não está na equipe ativa, o valor aparece como "Fulano (fora da equipe)" em vez de branco.
- Sugestão por carga (D2), reusando `escolherDesigner`. Sem equipe carregada, "Carregando a equipe…" / "Não consegui carregar a
  equipe — tentar de novo" e o botão de aprovar explica o que falta.
- Salvar confere o que ficou gravado (`updated.assigned_designer`) e diz "Designer: Fulano". `pending/page.tsx` deixa de
  gravar direto do navegador (`supabase.from("clients").update`, que devolve sem erro mesmo com 0 linhas) e usa rota com
  linhas conferidas.
- **Nome:** leitura por `canonizarDono` + `mesmaPessoa` (acento, caixa, espaço e primeiro nome único) num helper só
  (`lib/equipe/pessoa.ts`), trocando os `===` da área. **Renomear** propaga na mesma operação para clients (3 colunas),
  design_requests, content_cards abertos e tasks abertas, por RPC transacional, e mostra quantos registros mudaram.
  `/api/diagnostico` passa a olhar também `assigned_designer` e `design_requests` (hoje só social e tarefas).
- Ao trocar social ou designer do cliente, oferecer "mover os N cards/pedidos abertos" (ver 3.2).
- **Fase 2 (proposta, não fazer sem ok):** colunas `*_member_id` com o id da pessoa, nome só para mostrar.
  Já existem `clients.default_designer_id` e `design_requests.assignee_id` (20260918120000), preenchidas uma vez e não mantidas.

**Feito (25/11/2026, mesma branch).** Menos: "mover os N cards abertos" (fica com a 3.2); primeiro nome único na leitura ("Ana" não vira
"Ana Silva" sozinha: com uma segunda Ana na equipe o trabalho trocaria de dono — a ficha e o diagnóstico apontam a grafia para alguém corrigir);
"Designer: Fulano" conferido depois de criar em Novo cliente (Editar e Pendentes conferem). Renomear depende da migração
`20261125120000_renomear_pessoa_equipe.sql` (o dono aplica). Sem ela, quem tem trabalho no nome atual não é renomeado e a tela diz por quê.
Pedido concluído de card vivo muda junto (o ajuste reabre o mesmo pedido). Não mudam de nome: publicado, arquivado, entregue por, reuniões e o responsável de ações fora da área (tráfego, prospecção).

**Testes.** Tabela serviço × campo para os 7 serviços nas três telas; cliente só-social criado com designer; tráfego sem
designer pode receber o primeiro; nome fora da equipe aparece; equipe com erro ≠ lista vazia; renomear move tudo e não toca
publicado; "José " = "Jose".

**Conferência em produção (somente leitura, com permissão do dono).**
```sql
select id, name, service_type, draft_status, active, quote_literal(assigned_designer) designer
  from clients where name ilike '%<parte do nome>%' or nome_fantasia ilike '%<parte do nome>%';
select name, email, role, is_active, deleted_at from team_members where role = 'designer' order by name;
select quote_literal(assigned_designer) grafia, count(*) from clients where active is not false group by 1 order by 2 desc;
select quote_literal(assigned_designer) grafia, count(*) from design_requests where status <> 'done' group by 1 order by 2 desc;
```

---

## Onda 2 — Ninguém perde trabalho

| # | Onde | Hoje | Fica | Teste |
|---|---|---|---|---|
| 2.1 Conferido | `ContentCardModal.tsx:119-127,263-274`; `content-cards/update/route.ts:95` | Salvar manda tudo da abertura e apaga o ajuste que o cliente escreveu no briefing | Só o que mudou; `updated_at` lido na abertura; mudou no meio = 409 com as duas versões e escolha | Abre v1, briefing muda, salva legenda: corpo sem briefing; dois saves no mesmo campo: 409 |
| 2.2 Conferido | `ModoFoco.tsx:65-67,85-89` | Guarda o índice: a fila recarrega, o card troca sozinho, a arte colada some ou vai para outro cliente | Guarda `card.id`; só troca por ação da pessoa; avisa "a fila mudou"; o colado nunca é descartado | Item entra antes do atual: mesmo card e mesmas imagens |
| 2.3 Conferido | `content-cards/create/route.ts:43-48`; store | Mesmo cliente + título em 2 min é engolido com "criado" | `idempotencyKey` por formulário; sem chave, compara data, hora e formato; `dedupe` avisa e abre o existente | 2 cards com datas diferentes; duplo clique = 1 |
| 2.4 Conferido | `CalendarioEstrategico.tsx`; `api/cs/calendario/route.ts:57-91` | Clicar de novo duplica o mês; card que falha some da conta; upsert do plano sem conferir | Chave cliente+período+data; resposta por data; botão travado após criar; tempo esgotado diz e retoma | Dois POST = mesmo total; 1 de 3 falha e é nomeado |
| 2.5 Conferido | `app/social/page.tsx:948-957`; `useOperationalStore.ts:222`; `queries.ts` (acessos) | Acessos dizem "Salvo!" sem esperar; limpar campo não limpa; erro calado | Espera o servidor, mantém o formulário na falha, vazio = `null`, erro de banco vira 500 | Banco com erro não dá 200; limpar envia null |
| 2.6 Conferido | `queries.ts` `insertCreativeAsset`; rota de mutations | Creative Wallet mostra "Referência salva." mesmo quando o banco recusa. As duas migrations divergem (`uploaded_by` TEXT × UUID) e o código grava nome | Função lança, rota 500, grava de forma compatível com o tipo real; o designer vê no Kit da marca (Onda 6) | Insert com erro dá 500 |
| 2.7 Relatado | `ComentariosDoCard.tsx:49-54` | Limpa o texto e marca pessoas antes de salvar | Salva, depois limpa e notifica | Falha mantém o texto e não notifica |
| 2.8 Relatado | Novo conteúdo, lote, `Agenda.tsx:1300`, Nova tarefa do `/design` | Esc ou clique fora descarta; a agenda fecha antes da resposta | Confirmar descarte quando há algo digitado; fechar só depois do sim | 12 linhas + clique fora: pergunta |
| 2.9 Relatado | `LegendasEmLote.tsx:83,148-157` | Limpar hashtags não grava; IA fora impede escrever à mão | null limpa; editor manual sempre disponível | IA com erro: campo editável |
| 2.10 Relatado | `lib/conteudo/producao.ts:190` | Novo motivo de alteração apaga o anterior | Com alteração pendente, soma com autor e hora | Dois pedidos seguidos: os dois no destaque |
| 2.11 Relatado | `app/social/page.tsx:1306-1339` | Onboarding comemora antes de gravar | Comemora após o sim; erro ≠ 0 etapas | Falha não abre o modal |

**Feito (25/11/2026, branch `feature/onda2-ninguem-perde-trabalho`, sobre a da Onda 1).** 2.1 `419e5664` · 2.2 `c2d4aa0b` ·
2.3 e 2.8 `96509281` · 2.5, 2.6 e 2.11 `e3d3f400` · 2.7, 2.9 e 2.10 `246de70c` · 2.4 `68d9e4b6` ·
correções das revisões `689e4f0f` e `eaa5d56b`. Sem migração nova.
Regras novas: `lib/conteudo/edicao-card.ts`, `fila-do-foco.ts`, `chave-envio.ts`, `motivo-alteracao.ts`, `lib/ui/descarte.ts`,
`lib/clients/mudancas-acesso.ts`, `lib/cs/plano-abrir.ts` (e `-server`).
- 2.4: a chave é o plano + data, sem o período: semana dentro do mês não repete o dia. Outro card de plano no mesmo dia só é "já
  existia" com o mesmo título; com título diferente a peça volta em `ocupadas`, a tela mostra o card que está lá e a pessoa pode criar
  mesmo assim. Card arquivado libera a data. A tela também deixava o plano de um cliente aberto ao trocar de cliente; corrigido.
- 2.3: a chave é do formulário, sem o conteúdo. Repetir igual devolve o card; corrigido atualiza só os campos que mudaram.
  Campo que outra pessoa mexeu no meio, ou cliente diferente, é recusado com o caminho: o card nunca leva briefing de um cliente a outro.
  Pedido de arte sem card tem a mesma chave; lá, mudar e reenviar avisa que a tarefa já está na fila.
- 2.3 e 2.4 seguram a repetição na memória do processo (1 container). Reinício no meio: a conferência no banco cobre.
- 2.6: grava nos dois tipos de `uploaded_by`; onde a coluna é UUID, o autor fica vazio.
- 2.7: o rascunho do comentário fica por card até recarregar a página.

**Achado fora da onda.** `POST /api/data/operational/mutations` grava acessos sem conferir papel e usa o `actor` do corpo (vai com 4.12);
conferir em produção as políticas RLS antigas de `client_access`.
O plano confirmado pelo WhatsApp (`criarCardsDoPlano`) ainda não usa a conferência por data. A trava por `updated_at` foi testada com banco
simulado, não com Postgres. Se a resposta do upload
de arte se perde, a nova tentativa sobe de novo e a primeira fica no card como "entrega" (vai com 4.2). A grade do lote não cabe em 375 px, e modais antigos não têm `role="dialog"` nem X com nome (Onda 6).

## Onda 3 — O card aparece para quem tem que fazer

| # | Onde | Hoje | Fica | Teste |
|---|---|---|---|---|
| 3.1 Conferido | `app/social/page.tsx:152-159,287,545,723` | Cobrir o colega cria o card no quadro de quem cobriu; clientes do colega nem aparecem | Dono = social do cliente; lista segue o workspace aberto | Social em cliente de outro: `socialMedia` do cliente |
| 3.2 Relatado | `clients/update/route.ts:322`; `content-cards/campos.ts:24` | Trocar o social deixa os cards abertos com o antigo; não há tela para corrigir | "Mover os N abertos" na troca; "Trocar responsável" no card (gestão) | 3 abertos + 1 no ar: move 3 |
| 3.3 Conferido | `design-requests/permissao.ts:61-66`; `conteudo/design/route.ts:47-54` | "Pegar" em card sem dono diz "é de outro designer" | Sem dono: pegar = assumir e iniciar. Mesma regra em pegar, devolver e entregar | dono null |
| 3.4 Conferido | `producao-server.ts:159-162` | Status do pedido que não grava (erro ou 0 linhas) vira "Você pegou" | `.select("id")`; 0 linhas = 409 com quem pegou; grava o responsável. Cancelar pedido idem (`:151-157`) | Dois pegam juntos: um 409 |
| 3.5 Relatado | `app/design/page.tsx:67,74,462-520`; `Hoje.tsx:214`; `HojeDoDesigner.tsx:71` | Falha = espera eterna, "0 entregues" ou "Fila zerada" | Carregando / erro com "tentar de novo" (`ErroCargaCards`) / vazio; Hoje também se atualiza | Erro não contém "Fila zerada" |
| 3.6 Conferido | `app/social/page.tsx:1840-1901`; `avaliacao-server.ts` | Na 2ª rodada a Inbox mostra "Recusado" antigo, sem botão; aprova sem ver a arte | Ignora avaliação anterior à entrega ou à entrada na etapa; miniatura e abrir card | Recusa 10h, entrega 11h: botões |
| 3.7 Conferido | `NotificationCenter.tsx:41` e toast | Aviso leva o designer ao quadro do social | Destino por papel: `/design?card=` | Papel designer |
| 3.8 Relatado | `data/content/card/route.ts:24-30` | Card arquivado abre "sem comentários" | Rota devolve comentários e anexos | GET com 2 comentários |
| 3.9 Conferido | `FilaDoDesigner.tsx:199`, `CardDoDesigner.tsx:162`, `HojeDoDesigner.tsx:26` | Usa só `logo`; o upload grava `doc_logo` | `logoDoCliente` | Só `docLogo`: aparece |
| 3.10 Plausível | `queries.ts:467` | Comentários e cards sem paginação; com teto de 1000 somem os mais novos | Paginar; conferir `PGRST_DB_MAX_ROWS` | 1.200 linhas: a última aparece |

**Feito (25/11/2026, branch `feature/onda3-card-aparece`, sobre a da Onda 2).** 3.3 e 3.4 `64cc9554` · 3.1 e 3.2 `1fd3ecc5` ·
3.5 a 3.10 `2379695b` · correções das duas revisões `fab94549` e `d37c509e`. Sem migração nova.
Regras novas: `lib/conteudo/dono-social.ts`, `lib/conteudo/avaliacao.ts`, `lib/notificacoes/destino.ts`, `lib/hooks/useCardAberto.ts`, `deveAssumir` em `permissao.ts`,
rota `content-cards/mover-responsavel` (só gestão).
- 3.2: "Mover" é oferecido num aviso depois da troca, nunca automático; no ar e arquivado ficam com quem fez. Não há desfazer em lote.
- 3.3: pegar e devolver seguem o dono; **entregar** continua permitido na arte do colega (é o "um ajuda o outro"), e a arte sem dono fica
  com quem entregou. Quem não está na equipe não vira responsável: antes o e-mail era gravado.
- 3.4: vale também para "Assumir". O desfazer compara o `updated_at` que o banco devolveu (o gatilho troca o que mandamos) e só devolve campo que foi lido: coluna nova no plano entra em `COLS_CARD`.
- 3.6: a miniatura usa a regra do envio ao cliente; a entrega feita só por link aparece como "Ver no card".
- 3.7: aviso, toast, busca, agenda e Hoje. Com o modo foco aberto, o aviso pergunta antes de sair; com um card aberto, espera fechar.
- 3.10: a leitura segue mesmo que o teto do servidor seja menor que 1000. `PGRST_DB_MAX_ROWS` de produção não foi conferido (só o dono).

**Achado fora da onda.** `content-cards/update` com `status: "blocked"` devolve a arte sem conferir o dono (vai com 4.12). Corrida e gatilho
foram testados com banco simulado, não com Postgres. Claro/escuro e 375 px: conferidos no código, não no navegador.

## Onda 4 — A arte certa vai ao ar

| # | Onde | Hoje | Fica | Teste |
|---|---|---|---|---|
| 4.1 Conferido | `producao.ts` `entregue`; RPC de `20261021120000` | Trocar arte mantém conferida e aprovada; a V2 vai ao ar sem ninguém ver | D6 | Entrega em card conferido: carimbos limpos, etapa Revisão |
| 4.2 Conferido | `previa.ts:82-92`; `artes-zip/route.ts:51`; `portal/agenda.ts` | Zip e prévia juntam V1 com V2 e arte não entregue; erro de anexo = "nenhuma arte" | Uma função "artes da entrega atual" (a do envio ao cliente) nos quatro lugares; erro é erro | V1, V2 e anexo sem entrega |
| 4.3 Conferido | `portal/[token]/content/route.ts:62-70` | Cliente aprova antes da revisão (D1); pendente fica de fora do corte de 12 | Pendente a partir de "Com o cliente"; ordena antes de cortar | Card em revisão não é pendente; 13 itens |
| 4.4 Conferido | `useContentStore.ts` `approveContent`; `ContentCardModal.tsx:858` | "Aprovar Arte" na revisão pula o cliente e grava transição sem carimbos | Da revisão vai a "Com o cliente"; toda troca por uma função de servidor | Carimbos completos |
| 4.5 Relatado | `api/cs/enviar-aprovacao/route.ts:210` | Segunda rodada herda o relógio da primeira | `column_entered_at` + precondição de status | Dias = 0 |
| 4.6 Conferido | `content-cards/update/route.ts:94-96` | Troca de etapa sem trava; rollback restaura o card inteiro | `.eq("status", lido)` + 409; rollback só do que foi enviado | Segundo update 409 |
| 4.7 Relatado | `producao.ts:357-370`; `create/route.ts:37` | Card sem arte pula para Agendado ou No ar | Confirmação com motivo (post sem arte é legítimo) | Pauta → Agendado pede confirmação |
| 4.8 Relatado | `lib/conteudo/no-ar.ts` | O robô fecha de novo o card que a pessoa reabriu | Guarda o par card × post recusado | Reabrir não refecha |
| 4.9 Conferido | `DailyClosePanel.tsx:30` | Referência conta como arte pronta | Só entrega, e só com a carga feita | Só referência: não pronta |
| 4.10 Conferido | `app/design/page.tsx:528` e Histórico | Sem data = atrasado; compara com a data do post; ajuste tardio vira atraso do designer | `prazoArte` × 1ª entrega (`creative_deliveries`); sem prazo = neutro | Três casos |
| 4.11 Relatado | pegar, devolver, entregar | Sem volta | Desfazer no aviso; "cancelar esta entrega" até o social conferir | Ida e volta |
| 4.12 Relatado | rotas de card e anexo | Papel não conferido em alguns campos e na exclusão de anexo | Lista de campos por papel; excluir = lixeira | Comercial 403; designer não grava aprovação |
| 4.13 Relatado | Kit da marca, versões, histórico | Falha de leitura parece "não existe" | Conferir cada `.error`; "não carregou" | Erro por consulta |

## Onda 5 — Avisos que chegam à pessoa certa

1. **5.1 Conferido** `producao-server.ts:166-183`: pedir arte, pedir alteração, devolver e desbloquear não avisam ninguém (o modal
   promete "Ele é avisado."). Inserir aviso com `target_user` (designer dono ou social do card), um por ação, idempotente.
2. **5.2 Conferido** `data/notifications/route.ts:10-18`: mapa fixo de e-mails. Quem entrou depois vê os avisos de todos e não dá
   baixa nos próprios. Resolver por `team_members.email`; sem nome, só avisos gerais.
3. **5.3 Relatado** Menção e "arte entregue" vão ao time inteiro e em dobro: `target_user` na menção; tirar o push do navegador.
4. **5.4 Relatado** Erro pessoal ("falha ao aprovar") usa o sino, que depende da rede que caiu: usar toast.
5. Teste: matriz ação × quem recebe, e cada pessoa marca como lido só o próprio.

## Onda 6 — Processo dentro do sistema e celular

1. **Pedido completo na origem** (D5): o mesmo `faltasNoPedido`, antes de enviar, em todos os caminhos de pedido (card, ficha, agente).
   Campos: objetivo, produto/serviço, preço se houver, texto exato da arte, formato e quantidade de peças, referência, prazo.
2. **Prazo da arte ≠ data do post:** prazo próprio, padrão 2 dias úteis antes do post; menos de 1 dia útil segue D4.
3. **Editar depois de criar:** formato, hora e prioridade no card aberto; card do calendário nasce com formato.
4. **Conferência do social** antes de enviar: ortografia, preço, produto, CTA, marca, formato. Fica gravado quem conferiu.
5. **Horário:** envio ao cliente depois das 15h avisa; depois das 17h pede confirmação.
6. **Vídeo:** Reels percorre o fluxo (link ou arquivo de capa + link), com entrega, revisão e aprovação.
7. **Carrossel:** reordenar peças, quantidade esperada e "faltam 2 de 6".
8. **Materiais num lugar só:** Kit da marca reúne logo, identidade, Drive, Creative Wallet e "baixar tudo"; visível ao designer.
9. **Versões:** comparar qualquer par; motivo por peça do carrossel.
10. **Gestão reatribui** no card do designer (a rota já permite) e o aviso de carga aparece na hora de pedir.
11. **Celular (375 px):** card aberto empilha abaixo de `lg` (`ContentCardModal.tsx:438,739`), ações visíveis no toque, Modo foco com
    seletor de arquivo e limite único de 20 (`ModoFoco.tsx:114` corta em 10 calado; `EntregarArteModal.tsx:182` diz 10), modais com rolagem.

## Pronto quer dizer

- [ ] Todos os itens da onda com teste que falhava antes, ou registrados como "não reproduz" com a evidência.
- [ ] `revisor-social-designer` rodou e os achados confirmados foram corrigidos.
- [ ] tsc e vitest limpos; nenhum teste pulado ou afrouxado sem explicar.
- [ ] Claro, escuro e 375 px conferidos nas telas tocadas.
- [ ] `docs/PROCESSO_SOCIAL_DESIGNER.md` e as skills atualizados com o que mudou.
- [ ] Nota para a equipe em linguagem simples: o que pediram, o que mudou, como usar.
- [ ] Lista do que o dono precisa fazer (migration, deploy, conferência em produção).

## Complementar com a equipe

A lista de reclamações do social e do designer não veio escrita. Antes da Onda 2, peça por pessoa: tela, cliente, o que fez,
o que esperava, o que apareceu, print e horário. Use a skill `chamado-da-equipe` e encaixe cada uma na onda certa.

## Texto para a equipe (rodar depois do deploy da Onda 1)

```sql
insert into platform_updates (title, description, category, icon, published, created_by) values (
  'Foto de iPhone (HEIC) aceita e designer no cliente',
  'Social e Designer: foto HEIC vira JPEG sozinha ao anexar, colar ou arrastar. Se uma não der certo, as outras sobem e a tela diz qual falhou. Cliente: Designer aparece em todo tipo de serviço, com sugestão de quem tem menos clientes; quem já estava gravado não some mais do campo. Equipe: renomear alguém leva clientes, cards, pedidos e tarefas abertos para o nome novo.',
  'fix', 'image', true, 'sistema');
```

Depois do deploy da Onda 2:

```sql
insert into platform_updates (title, description, category, icon, published, created_by) values (
  'Social e Designer: o que você escreve não se perde mais',
  'Card: salvar leva só o que você mudou; se outra pessoa mexeu no mesmo campo, a tela mostra as duas versões e você escolhe. Modo foco: o card não troca sozinho e a arte colada fica. Fechar com algo digitado pergunta antes. Comentário e legenda ficam no campo se a gravação falhar. Dois pedidos de alteração aparecem os dois. Calendário: criar de novo não duplica e mostra qual dia faltou. Acessos e onboarding só dizem salvo depois de gravar; para apagar um acesso, limpe o campo e salve.',
  'fix', 'shield', true, 'sistema');
```

Depois do deploy da Onda 3:

```sql
insert into platform_updates (title, description, category, icon, published, created_by) values (
  'Social e Designer: o card aparece para quem tem que fazer',
  'Social: card criado cobrindo um colega fica com o social do cliente; ao trocar o social, a gestão pode mover os cards abertos. Na Inbox, arte nova volta a ter Aprovar e Recusar, com miniatura. Designer: arte sem dono se pega direto, e só uma pessoa pega; o aviso abre a arte no Designer. Se a fila não carregar, a tela diz e oferece tentar de novo, em vez de mostrar zerada. Card arquivado abre com comentários e artes.',
  'fix', 'users', true, 'sistema');
```
