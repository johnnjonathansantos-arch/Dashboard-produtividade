# Painel SAC · apLIS — Projeto 2.0

Dashboard de indicadores de produtividade do SAC: consolida chamados do **Jira**
e atendimentos do **Multi360**, com KPIs, gráficos, filtros, comparação entre
meses, ranking de clientes e importação de Excel. HTML/CSS/JavaScript puro,
sem framework e sem bibliotecas externas (gráficos em `<canvas>` e parser
XLSX próprios).

## Como rodar

Abra o `index.html` no navegador — ou sirva a pasta com qualquer servidor
estático (recomendado, para a URL com filtros funcionar melhor):

```bash
# na pasta do projeto
python3 -m http.server 8000
# depois abra http://localhost:8000
```

Não há build nem instalação. Funciona em computador e celular (layout
responsivo, sidebar vira menu lateral no mobile).

## Estrutura de arquivos

| Arquivo | Papel |
|---|---|
| `index.html` | Estrutura da página (topbar, sidebar, KPIs, gráficos, tabelas) |
| `styles.css` | Visual apLIS, responsivo, tema escuro, apresentação e impressão |
| `script.js` | Lógica principal: filtros, KPIs com confiança, gráficos clicáveis, tabelas paginadas/ordenáveis, comparação, persistência com overrides |
| `melhorias.js` | Busca global por teclado, ficha do cliente, exportação, meta/confiança de SLA, tendências, ranking, filtros salvos/URL, apresentação, tema |
| `excel-import.js` | Parser XLSX próprio + importação guiada com upsert, diff e desfazer |
| `personalizacao.js` | Personalização de blocos (arrastar ou setas), Configurações, qualidade dos dados, alertas, previsão, SLA por classe, evolução do SLA, link temporário, Modo TV |
| `data.js` | **Base histórica (opcional)** — ver alerta abaixo |
| `tests/run-tests.js` | Testes automatizados (Node, sem dependências) |

## Dados: `data.js` é opcional

O painel funciona **com ou sem** o `data.js`:

- **Com `data.js`**: a base histórica dele é carregada junto com o que for
  importado pela tela.
- **Sem `data.js`** (arquivo removido/renomeado): o painel abre vazio, com um
  aviso amigável pedindo a importação de uma planilha `.xlsx`. Tudo que for
  importado fica salvo no navegador (`localStorage`) e persiste entre sessões.

> ⚠️ **Alerta de segurança:** o `data.js` atual contém **dados reais de
> clientes e chamados** embutidos no código. **Não publique o painel com esse
> arquivo em link público** (GitHub Pages, site aberto etc.) — qualquer pessoa
> com o link baixa os dados. Para publicar, remova o `data.js` (o painel passa
> a funcionar só com importação) ou hospede em ambiente interno/restrito.
> O mesmo cuidado vale para os CSVs exportados e para o `localStorage` de
> computadores compartilhados (use "Limpar dados importados" ao terminar).

## Atualizar os dados

Duas formas:

1. **Importação pela tela (recomendada)** — barra lateral → *Importar Excel*:
   escolha a origem (Jira ou Multi), selecione o `.xlsx` e clique em
   **Pré-visualizar importação**. A prévia separa **novos**, **atualizados**
   (com exemplos de diff antes → depois), **inalterados** e **ignorados**
   (linhas inválidas e repetidos no arquivo) — **nada é gravado** até você
   clicar em **Confirmar importação**.
   - **Upsert:** ticket/protocolo já existente é atualizado, não duplicado.
     Atualizar um registro que veio do `data.js` **não edita o `data.js`**:
     a versão nova fica como *override* no `localStorage` deste navegador e
     é mesclada por ticket/protocolo ao carregar. Registros inéditos entram
     como importados. Dados importados por versões anteriores continuam
     compatíveis (mesmas chaves `sac_importedJira`/`sac_importedMulti`).
   - **Campo vazio não apaga:** coluna ausente ou célula vazia na planilha
     preserva o valor atual (inclusive status/classe/tipo/motivo padrão da
     normalização quando a coluna nem existe no arquivo).
   - **Repetidos no arquivo:** vale a **última ocorrência**, mesclada campo
     a campo sem apagar valor anterior com vazio; as ocorrências anteriores
     contam como ignoradas na prévia.
   - **Desfazer:** após confirmar, *Desfazer última importação* restaura o
     estado anterior de importados/overrides (o snapshot fica salvo no
     navegador, então funciona mesmo após recarregar a página). Só o último
     lote pode ser desfeito.
   - Se o navegador não conseguir salvar (`localStorage` cheio/indisponível),
     a importação/desfazer/limpeza é revertida e um aviso visível explica —
     o painel nunca finge que salvou.
   - Formato aceito: `.xlsx` (o `.xls` antigo não é lido), até 20 MB.
   - Cabeçalhos reconhecidos automaticamente (Ticket/Título/Status… no Jira;
     Protocolo/Motivo/Data… no Multi). Datas em `dd/mm/aaaa`, ISO ou serial
     do Excel; SLA em minutos ou texto (`2d 3h 15min`); nota com vírgula (`9,5`).
   - "Mês de referência" é só um rótulo do relatório; o mês de cada registro
     vem da data dele.
   - Para apagar tudo que foi importado/atualizado neste navegador:
     *Limpar dados importados* (não afeta o `data.js`; registros dele voltam
     ao valor original).
2. **Regenerar o `data.js`** a partir das planilhas/exports de origem,
   mantendo o formato dos arrays `jiraData` e `multiData` documentado no
   topo do próprio arquivo.

## Recursos

- **Filtros**: período (mês / intervalo / todo), origem (Jira/Multi/Todos) e
  filtros por tabela (cliente, tipo, prioridade, motivo, nota).
- **Filtros na URL**: a visão atual fica na barra de endereços
  (`?modo=mes&mes=2026-08&origem=jira`) — copie o link para compartilhar a
  mesma visão. **Filtros salvos**: nomeie e salve combinações frequentes na
  barra lateral (ficam no navegador).
- **Busca global** (topo): ticket, protocolo ou cliente; clicar no resultado
  (ou navegar com ↑/↓/Home/End e confirmar com Enter; Esc fecha) salta para
  a página certa da tabela, expande o detalhe e destaca a linha.
- **Meta e confiança do SLA**: campo "Meta (horas)" em *Configurações*
  (salvo no navegador). O semáforo compara a média do período com a meta
  (verde ≤ meta, amarelo até 120%, vermelho acima) e o painel mostra também
  **mediana, p90, % dentro da meta e cobertura** (quantos chamados têm SLA),
  com aviso de amostra pequena quando há menos de 10 SLA. A lista de
  estourados/perto de estourar é feita de botões (mouse e teclado) que
  localizam o chamado na tabela.
- **Confiança da satisfação**: o KPI de nota mostra quantos atendimentos
  foram avaliados e o percentual avaliado, com aviso de amostra pequena.
- **Qualidade dos dados**: bloco personalizável com as coberturas do recorte
  selecionado (SLA, avaliação, classe, cliente Jira/Multi, duração Multi e
  datas válidas) e alertas agregados de SLA extremo (>7 dias), datas futuras
  e status desconhecidos.
- **Tendência**: no modo "Por mês", cada KPI mostra a variação % vs. o mês
  anterior (nota subindo é bom; SLA subindo é ruim; volumes são neutros).
- **Ranking de clientes**: top 10 do período cruzando Jira + Multi360, por
  volume ou por tempo consumido (soma de SLA + duração dos atendimentos).
  Clicar no cliente abre a **ficha do cliente** e filtra as tabelas.
- **Gráficos de cliente/motivo**: Top 10 + **Outros**, com valor e percentual,
  tooltip ao passar o mouse e clique para agir — cliente abre a ficha e
  filtra as tabelas Jira+Multi; motivo filtra a tabela Multi. O chip de
  **filtro cruzado** deixa claro que só as tabelas foram filtradas (KPIs e
  gráficos seguem no período) e permite limpar. Todos os gráficos têm
  descrição acessível e alternativa em lista/tabela (“Ver dados em lista”),
  que também serve de alternativa por teclado ao clique no canvas.
- **Ficha do cliente** (drawer): volumes Jira/Multi do período, SLA mediano
  e cobertura, nota e cobertura, tendência mensal do histórico completo,
  principais motivos/status e registros recentes. Fecha com Esc/botão/
  clique fora e devolve o foco a quem abriu.
- **Tabelas profissionais** (Jira e Multi): paginação 25/50 com contador
  “Mostrando X–Y de Z”, ordenação por coluna (com `aria-sort`), detalhe
  expansível por linha (criado/limite/SLA/classe; finalização/duração/
  avaliação) e reset de página ao mudar filtro/período.
- **Comparação mensal**: barra lateral → *Comparação* (ano + meses).
  Os gráficos de linhas usam traço distinto por série e os rótulos de
  valor são empilhados automaticamente para nunca se sobreporem. A
  variação % dos cards usa as médias sem arredondar — o mesmo cálculo
  da tendência dos KPIs do topo, então os dois sempre concordam.
- **Exportar**: *Configurações* → *Exportar arquivos*: CSV do Jira e
  do Multi360 (separador `;`, abre direto no Excel) e **Imprimir / salvar
  PDF** com layout limpo de impressão.
- **Modo apresentação** (botão ⛶ no topo): tela cheia só com KPIs, SLA e
  gráficos — para reunião. `Esc` ou o botão flutuante sai.
- **Tema claro/escuro** (em *Configurações* → *Aparência*): a escolha fica salva.
- **Configurações** (botão ⚙ no fim da barra lateral): página própria com
  exportação (CSV/PDF), aparência/tema, meta de SLA, filtros salvos e a
  personalização do painel. A barra lateral fica só com o uso diário
  (período, origem, comparação e importar). *Editar layout*, *Modo TV* e
  o perfil *Apresentação* voltam automaticamente ao dashboard.
- **Personalizar painel** (em *Configurações*): botão *Editar layout* liga o modo
  de arrastar blocos pela alça (mouse e toque); a lista abaixo mostra/oculta
  cada bloco, ajusta tamanho (P/M/G), fixa favoritos no topo (📌) e reordena
  também pelos botões ↑/↓ (teclado), dentro do mesmo grupo. Tudo salvo no
  navegador. Perfis prontos: *Visão chefia*, *Minha operação*,
  *Apresentação* e *Restaurar padrão*. Layouts salvos antigos são migrados
  sem perder ordem/visibilidade/tamanho/fixados (o bloco novo de qualidade
  entra visível e pode ser ocultado).
- **Alertas automáticos**: variações relevantes vs. mês anterior (SLA,
  volume, nota e cliente que dobrou chamados), calculadas dos dados.
- **SLA por classe A/B/C**: média e semáforo por classe contra a meta.
- **Evolução do SLA**: gráfico de linha com a média mensal de SLA de
  todos os meses com dados (histórico completo, independente do período
  selecionado), meta como linha de referência, pontos verdes dentro da
  meta e vermelhos acima, e legenda com a variação dos últimos meses.
  Entra na personalização como os outros blocos (mostrar/ocultar,
  tamanho, arrastar, fixar).
- **Previsão de fechamento**: no mês corrente, projeção pelo ritmo diário
  (premissa exibida na tela).
- **Anotação do mês**: texto livre por mês (mutirão, feriado…), salvo no
  navegador e exibido ao selecionar o mês.
- **Link da reunião**: botão copia um link com filtros + layout; quem abrir
  vê a mesma tela, mas o layout recebido é **temporário**: um aviso oferece
  *Usar como meu layout* (aí sim salva) ou *Voltar ao meu layout*. Abrir o
  link nunca sobrescreve o layout salvo de quem recebe.
- **Modo TV**: tela cheia alternando os blocos visíveis a cada 8s, com
  pausar/retomar e sair (Esc).
- **Após importar**, um aviso mostra o que mudou (novos, atualizados,
  inalterados e variação de KPIs), com opção de desfazer o lote.
- **Acessibilidade**: foco visível consistente, alvos de toque de pelo menos
  44px nos controles principais, gráficos com `role="img"`/descrição e
  alternativa textual, busca e lista de SLA operáveis por teclado e respeito
  a `prefers-reduced-motion`.
- *Comparação com o time* está preparada, mas só aparece se os dados
  trouxerem responsável/atendente/equipe (a base atual não traz); fora do
  modo *Editar layout* ela fica oculta.
- Os blocos novos (alertas, previsão, SLA por classe, evolução do SLA,
  qualidade dos dados e anotação) são cards compactos em grade: 2 por linha
  no desktop, 1 no celular. O layout salvo em versões anteriores é migrado
  automaticamente (v2), preservando ordem/visibilidade/fixados.

## Testes

```bash
node tests/run-tests.js
```

Sem dependências. Cobre o parser XLSX (ZIP com/sem compressão, strings
compartilhadas, entidades XML), normalização Jira/Multi, deduplicação,
datas, durações/SLA, escape de HTML, upsert/diff/repetidos, snapshot do
desfazer, mediana/p90/cobertura, qualidade dos dados, paginação/ordenação,
Top 10 + Outros e navegação da busca. Deve terminar com
`36 passaram, 0 falharam` e código de saída 0.

## Publicar com segurança

1. Decida sobre o `data.js` (ver alerta acima) — para link público, **sem ele**.
2. Suba apenas os arquivos do painel (`index.html`, `styles.css`,
   `script.js`, `melhorias.js`, `excel-import.js`, `personalizacao.js` e, se for o caso, `data.js`).
3. Qualquer hospedagem estática serve (GitHub Pages, servidor interno,
   pasta compartilhada). Não há backend nem segredos no código.
4. Lembre que dados importados vivem no navegador de cada pessoa — não são
   compartilhados entre usuários.

## Limitações conhecidas

- Importados, overrides, layout, filtros salvos e o snapshot de desfazer
  vivem no `localStorage` **deste navegador**: não são compartilhados entre
  pessoas/computadores e somem se o navegador limpar os dados do site.
- Só o **último lote** de importação pode ser desfeito.
- A ficha do cliente e o cross-filter casam Jira × Multi pelo nome
  normalizado do cliente; grafias muito diferentes entre as fontes podem
  não ser reconhecidas como o mesmo cliente.
- “Outros” nos gráficos é um agregado: não abre ficha nem filtra (use a
  busca global ou os filtros da tabela para clientes fora do Top 10).
- O painel continua sem backend: publicar com `data.js` real expõe os dados
  a qualquer pessoa com o link (ver alerta acima).
