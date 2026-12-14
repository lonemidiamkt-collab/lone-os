# Revisão das regras de cliente — 13/12/2026

> Simulação (`?dry=1`) sobre os dados de produção (`loneos.cs_client_rules`), rodada em 13/12/2026
> às 22h30 (BRT). **Nada foi desligado.** A lista abaixo só sai do papel com o ok de um gestor no
> grupo interno, código por código.

## Por que

O Cérebro do cliente (`lib/cerebro`) virou a fonte de regra de todo agente. No teste com 31 pedidos
reais de arte e legenda, o erro que sobrou veio das próprias regras: contradição no mesmo cliente,
data que já passou e ajuste de uma peça só que virou regra eterna. Tirar essas regras é o que deixa
a ficha dar instrução melhor.

## Resultado

**592 regras ativas, 47 clientes → 37 regras para revisar (6%), em 16 clientes.**

| Grupo | Regras | Como foi achado |
|---|---:|---|
| ⚔️ Contradição no mesmo cliente | **10** (em 4 brigas) | 8 pelo código, 2 eram dúvida e a IA confirmou |
| 📅 Data ou evento que já passou | **18** | 14 pelo código, 4 eram dúvida e a IA confirmou |
| ✂️ Ajuste de uma peça só | **9** | 7 pelo código, 2 eram dúvida e a IA confirmou |

Dúvidas mandadas à IA (`gpt-6-luna`): 26. Confirmou 8, **recusou 18** (ficam fora da lista), 0 sem
resposta.

### Os 10 piores clientes

| # | Cliente | Na lista | ⚔️ | 📅 | ✂️ | Regras ativas |
|---:|---|---:|---:|---:|---:|---:|
| 1 | Reformar construção | 6 | 5 | 0 | 1 | 22 |
| 2 | Engetec | 5 | 0 | 3 | 2 | 13 |
| 3 | Veneza Estofados | 3 | 3 | 0 | 0 | 20 |
| 4 | Calabria Decorações | 3 | 0 | 1 | 2 | 34 |
| 5 | Hentzy Acabamentos | 3 | 0 | 3 | 0 | 12 |
| 6 | Madereira D´Aldeia | 3 | 0 | 1 | 2 | 7 |
| 7 | Maicon minerais | 2 | 2 | 0 | 0 | 4 |
| 8 | Bruno Tintas Araruama | 2 | 0 | 2 | 0 | 9 |
| 9 | Contele Energia Solar | 2 | 0 | 2 | 0 | 11 |
| 10 | Dumar Comercio e serviços | 2 | 0 | 2 | 0 | 40 |

Empate em 2 regras: ordem por contradição e depois pelo nome.

### ⚔️ Contradições (4 brigas, 10 regras)

| Cliente | Assunto | Lado mais antigo (sugiro tirar) | Lado mais novo (fica) |
|---|---|---|---|
| Veneza Estofados | cor verde | "Usar as cores verde escuro ou claro e branco nas artes" (31/08) · "Usar a identidade visual do cliente: cores verde escuro ou claro e branco" (06/09) | "Não usar a cor verde nas artes, escolha outra cor" (11/10) |
| Reformar construção | horário de sábado | "…sábado das 7:30 às 17:00…" (06/09) | "07:30 às 13:00 aos sábados" (11/10) |
| Reformar construção | carrossel × peça por produto | "Criar conteúdo estático para cada produto no/nos/em todos os encarte(s)" (3 regras, 31/08–13/09) | ficha fixa: "Muitos itens numa arte = carrossel" (`lib/cs/guia-legendas.ts`, não sai por aqui) |
| Maicon minerais | telefone | "Incluir o telefone (22) 99872-4568 em todas as peças" | "Conferir o telefone: 22992377366" |

O "carrossel" da Reformar **não está em `cs_client_rules`**: está na ficha fixa do código
(`lib/cs/guia-legendas.ts`). A busca de briga lê essa ficha também, mas só propõe desligar o lado
que está no banco. Se quem vale é a peça por produto, a mudança é na ficha fixa (código), não aqui.

### 📅 Vencidas (18)

Engetec — sorteio 28/10; rota "para segunda-feira" (04/10); "fechará às 16:30 para treinamento"
(23/08, IA confirmou) · Hentzy — feriado de 07/09 e duas frases para as postagens de 7 de setembro ·
Bruno Tintas — café da manhã "dia 27" e "nesta sexta-feira" · Contele — "este mês" (19/07) e
"Fechamento em 07/09" · Dumar — fechado em 12/10; "ação de Dia dos Pais" (IA confirmou) · Calabria —
"café de terça dia 15" · Império dos Pisos — evento de doação 11/10 · Madereira — "fechamento no
feriado" (04/09, IA confirmou) · Mercadão — horário de 7 de setembro · Nova União — "pausa até
terça-feira" (02/09) · UNAFER — "feriado do comércio" (18/10, IA confirmou).

### ✂️ Pontuais (9)

Madereira — "Remover alisar e caixonete da imagem da Porta Lisa"; "nota de que o valor da Porta
Lisa é só da porta" (IA confirmou) · Engetec — "usar 3,50 por 2,90"; "refletor: usar 45 por 40,50" ·
Calabria — "Retirar o piso Rochaforte e colocar o Durag… no encarte"; "Alterar o tamanho da foto da
régua conforme solicitado" · Reformar — "Refazer o encarte seguindo o estilo visual padrão" · Body
Skin — "Trocar os telefones para contato na arte" · CIIL — "Diminuir o tamanho da Omint Saúde e
Klini Saúde" (IA confirmou).

### O que a IA recusou (18) — fica ativa, ninguém é perguntado

Preço "não nas imagens" × "observação nos preços" (Calabria, UNAFER, Madereira); os três CTAs
obrigatórios da Portuga's; títulos de Dia dos Pais × Dia do Cliente (Armazém); "Outubro Animal" e
"Dia do Cliente" (regras de todo ano); a data de exemplo entre aspas da UNAFER; "não mencionar que a
equipe não funcionará sem dar horários" (Body Skin); "o correto é o que foi
aprovado" (Dumar) e "o número atualizado" (Reformar).

## Como funciona

1. **Código primeiro** (`lib/cs/regras-limpeza.ts`, puro, sem banco nem IA):
   - *vencida*: datas escritas (28/10, "dia 15", "28 de outubro"), datas comerciais (Black Friday,
     Dia das Mães, Páscoa…), tempo relativo à criação ("esta semana", "para segunda-feira") e mês
     solto. Recorrente ("todo dia 10", "aos sábados", "sempre no Natal") não vence.
   - *pontual*: verbo de conserto + uma peça ("remover … da imagem"), troca de valor ("3,50 por
     2,90"), "refazer". Com "sempre", "todas", "quando" vira jeito de trabalhar e não entra.
   - *contradição*: mesmo cliente, um termo usado numa regra e proibido noutra (cor só quando fala do
     visual; negação local — "azul, nunca laranja"; "cores que não sejam azul" restringe), carrossel ×
     peça por produto, horário diferente para o mesmo dia e a mesma unidade, telefone e CTA
     obrigatório diferentes. Sugere tirar o lado mais antigo.
2. **IA só para a dúvida** (origem `cs:revisao-regras`, no agente "Faxina de regras" do catálogo):
   confirma ou recusa cada caso; contradição vai como um caso só, com os dois lados. Na dúvida, a IA
   recusa. Se a IA falhar, a dúvida fica fora da lista e aparece como "não conferida".
3. **Uma pessoa decide** (`lib/cs/regras-revisao.ts`, fila `cs_regras_revisao`), no grupo interno:
   - `ok a1b2 c3d4` desliga (gestor/admin) · `não a1b2` mantém e não pergunta de novo pelo mesmo
     motivo · `volta a1b2` religa do jeito que estava (gestor/admin) · `ok todas`, citando o resumo,
     desliga as 📅 e ✂️ — briga ⚔️ sempre pelo código.
   - Desligar = `ativo = false` + `motivo_desativacao` ("revisão de regras (…): … — ok de <quem>
     [código]") + `desativada_em`. A fila guarda em `antes` como a regra estava. Nada é apagado.
   - Proposta sem resposta em 14 dias **expira e a regra fica ativa**.
   - O resumo vai sempre ao grupo interno (`CS_INTERNAL_GROUP_JID`), nunca ao do cliente.

Rota: `POST /api/system/cs-revisao-regras` (guarda de cron). Padrão é simulação; `?apply=1` grava
as propostas (sem desligar nada); `?apply=1&enviar=1` também manda o resumo; `?ia=0` pula a IA.

## Para ligar (precisa do ok do dono)

1. Aplicar `supabase/migrations/20261213180000_regras_revisao.sql` (cria `cs_regras_revisao`).
2. Publicar a branch `ia/limpeza-regras-cliente`.
3. `POST …/cs-revisao-regras?dry=1` de novo (a lista muda com o tempo) e conferir.
4. `?apply=1&enviar=1` → o resumo chega ao grupo interno; cada regra sai com `ok <código>`.

## O que este passo NÃO cobre

- **Contradição que só se vê pelo sentido** (sem termo, horário, telefone ou CTA em comum). O código
  acha 4 brigas em 592 regras; deve haver mais. Ampliar exigiria mandar pares à IA sem pista do
  código — fora do "código primeiro" pedido.
- **67 regras repetem outra mais nova do mesmo cliente** (≥ 60% das mesmas palavras; ex.: três
  "padrão de post azul, nunca laranja" na Reformar). Não entram nos três grupos; são contadas no
  relatório.
- **Não sei quantos dos erros dos 31 pedidos do teste do Cérebro estas 37 regras explicam** — o teste
  não estava neste repositório para cruzar.
- A faxina antiga (`/api/system/cs-faxina-regras?apply=1`) ainda desliga direto, sem ok e sem gravar
  `motivo_desativacao`/`desativada_em`.

## Como a simulação foi rodada

A branch não está publicada, então a rota não existe em produção. A simulação usou o mesmo motor
(`analisarRegras` + `confirmarDuvidas` + `montarRelatorio`), compilado para JS e rodado dentro do
container `loneos-app-1` com a chave da OpenAI de lá, sobre as 592 regras exportadas por `psql`
(somente leitura). Os arquivos temporários foram apagados do container depois. Essas 26 chamadas de
IA não ficaram em `llm_calls` (o registro é feito pelo `chatJson`, que a rota usa e a simulação não
usou).
