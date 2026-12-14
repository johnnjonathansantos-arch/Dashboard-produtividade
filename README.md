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
| `script.js` | Lógica principal: filtros, KPIs, gráficos, tabelas, comparação |
| `melhorias.js` | Busca global, exportação, meta de SLA, tendências, ranking, filtros salvos/URL, apresentação, tema |
| `excel-import.js` | Parser XLSX próprio + importação guiada com prévia |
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
   **Pré-visualizar importação**. A prévia mostra quantos registros são novos,
   quantos são duplicados (ticket/protocolo já existente ou repetido no
   arquivo) e quais linhas serão ignoradas e por quê — **nada é gravado**
   até você clicar em **Confirmar importação**.
   - Formato aceito: `.xlsx` (o `.xls` antigo não é lido), até 20 MB.
   - Cabeçalhos reconhecidos automaticamente (Ticket/Título/Status… no Jira;
     Protocolo/Motivo/Data… no Multi). Datas em `dd/mm/aaaa`, ISO ou serial
     do Excel; SLA em minutos ou texto (`2d 3h 15min`); nota com vírgula (`9,5`).
   - "Mês de referência" é só um rótulo do relatório; o mês de cada registro
     vem da data dele.
   - Para apagar tudo que foi importado: *Limpar dados importados*
     (não afeta o `data.js`).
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
  salta para a linha na tabela e destaca.
- **Meta de SLA**: campo "Meta (horas)" no painel de SLA (salvo no navegador).
  O semáforo compara a média do período com a meta (verde ≤ meta, amarelo
  até 120%, vermelho acima) e a lista abaixo mostra os chamados estourados
  e os perto de estourar (≥ 80% da meta) — clique para localizar o chamado.
- **Tendência**: no modo "Por mês", cada KPI mostra a variação % vs. o mês
  anterior (nota subindo é bom; SLA subindo é ruim; volumes são neutros).
- **Ranking de clientes**: top 10 do período cruzando Jira + Multi360, por
  volume ou por tempo consumido (soma de SLA + duração dos atendimentos).
- **Comparação mensal**: barra lateral → *Comparação* (ano + meses).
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
  cada bloco, ajusta tamanho (P/M/G) e fixa favoritos no topo (📌). Tudo
  salvo no navegador. Perfis prontos: *Visão chefia*, *Minha operação*,
  *Apresentação* e *Restaurar padrão*.
- **Alertas automáticos**: variações relevantes vs. mês anterior (SLA,
  volume, nota e cliente que dobrou chamados), calculadas dos dados.
- **SLA por classe A/B/C**: média e semáforo por classe contra a meta.
- **Previsão de fechamento**: no mês corrente, projeção pelo ritmo diário
  (premissa exibida na tela).
- **Anotação do mês**: texto livre por mês (mutirão, feriado…), salvo no
  navegador e exibido ao selecionar o mês.
- **Link da reunião**: botão copia um link com filtros + layout; quem abrir
  vê a mesma tela.
- **Modo TV**: tela cheia alternando os blocos visíveis a cada 8s, com
  pausar/retomar e sair (Esc).
- **Após importar**, um aviso mostra o que mudou (registros novos e
  variação de KPIs).
- *Comparação com o time* está preparada, mas só aparece se os dados
  trouxerem responsável/atendente/equipe (a base atual não traz); fora do
  modo *Editar layout* ela fica oculta.
- Os blocos novos (alertas, previsão, SLA por classe e anotação) são
  cards compactos em grade: 2 por linha no desktop, 1 no celular. O
  layout salvo em versões anteriores é migrado automaticamente (v2),
  preservando ordem/visibilidade/fixados.

## Testes

```bash
node tests/run-tests.js
```

Sem dependências. Cobre o parser XLSX (ZIP com/sem compressão, strings
compartilhadas, entidades XML), normalização Jira/Multi, deduplicação,
datas, durações/SLA e escape de HTML. Deve terminar com
`23 passaram, 0 falharam` e código de saída 0.

## Publicar com segurança

1. Decida sobre o `data.js` (ver alerta acima) — para link público, **sem ele**.
2. Suba apenas os arquivos do painel (`index.html`, `styles.css`,
   `script.js`, `melhorias.js`, `excel-import.js`, `personalizacao.js` e, se for o caso, `data.js`).
3. Qualquer hospedagem estática serve (GitHub Pages, servidor interno,
   pasta compartilhada). Não há backend nem segredos no código.
4. Lembre que dados importados vivem no navegador de cada pessoa — não são
   compartilhados entre usuários.
