---
name: chamado-da-equipe
description: Transforma reclamação da equipe sobre o Lone OS em causa provada, correção com teste e resposta a quem reclamou. Use SEMPRE que o dono repassar problema do time ("o social falou que…", "o designer não consegue…", "não está aceitando…", "sumiu", "não aparece", print de erro, áudio ou lista de queixas), mesmo vago, e quando for triar, priorizar ou responder chamados.
---

# Chamado da equipe

Uma queixa vaga não é um bug, e um bug não é "erro do usuário". O caminho é sempre o mesmo.

## 1. Escrever o chamado

`quem (papel) · tela · cliente · o que fez · o que esperava · o que apareceu · quando · aparelho e navegador · print`

Falta algo e dá para descobrir no código? Descubra. Não dá? Faça **uma** pergunta curta com exemplo, e siga com o resto. Várias
queixas na mesma mensagem viram vários chamados.

## 2. Classificar

| Tipo | Sinal | Para onde |
|---|---|---|
| Defeito | o sistema fez diferente do que diz | corrigir com teste |
| Falha calada | disse "salvo", "0" ou "vazio" e não era | defeito, gravidade alta |
| Dado | o código está certo, o cadastro não | consulta somente leitura; correção com ok do dono |
| Permissão | o papel não alcança | confirmar a regra antes de abrir |
| Falta de recurso | nunca existiu | proposta com tamanho |
| Uso | existe e ninguém acha | é problema de tela: nomear e aproximar |

Gravidade: **alta** perde trabalho, mostra errado ao cliente ou para alguém · **média** atrapalha todo dia · **baixa** incômodo.

## 3. Provar a causa

1. Achar a tela e seguir o clique até o banco. Anotar `arquivo:linha`.
2. Listar as causas possíveis e o que distingue uma da outra. Não parar na primeira que parece boa.
3. Reproduzir com teste que falha. Não reproduziu: dizer "não reproduz" e o que foi tentado.
4. Depende de produção: deixar a consulta **somente leitura** escrita e pedir permissão. Nunca mexer por conta própria.
5. Procurar irmãos: o mesmo padrão em outras telas entra no mesmo chamado.

Causas frequentes aqui: nome comparado letra a letra · campo escondido por tipo de serviço · erro ignorado que vira lista vazia ·
update de 0 linhas tratado como sucesso · salvar o formulário inteiro · lista que recarrega e troca o item · migration não aplicada
(o deploy não aplica) · formato de arquivo lido pelo `type` do navegador.

## 4. Corrigir e conferir

Branch própria, teste junto, agente da área (`social-media` ou `designer-producao`), depois `revisor-social-designer`.

## 5. Responder

Para quem reclamou, em até 5 linhas, sem jargão: *você avisou que… · a causa era… · agora… · para usar… · confirma para mim?*
Nada de arquivo, branch ou sigla. Se ainda não está no ar, dizer que não está. O chamado só fecha com a confirmação da pessoa.

## Registro

| # | Quem (papel) | Queixa | Tipo | Gravidade | Causa (arquivo:linha) | Situação | Confirmado |
|---|---|---|---|---|---|---|---|

Em arquivo versionado, só o papel: o repositório é público. Nome de cliente e de pessoa ficam na conversa.
