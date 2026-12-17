# 0.5.12

Limite diário do D1 estourado (5,48 mi de 5 mi leituras). Com a cota esgotada toda consulta falha até 00:00 UTC (21:00 em Brasília), por isso o site ficou sem miniaturas e "abrir no MEGA" devolvia `open_failed`.

- Diagnóstico da fila: a contagem por status lia todas as tarefas de cópia (~10 mil linhas por execução ociosa). Agora conta só `pending`/`retry`/`leased`, até 300.
- Migration `0011_read_budget_indexes.sql`: índice parcial por duração (as ordens "Mais longos/curtos" liam e ordenavam o catálogo inteiro a cada página) e índice em `scan_runs(started_at)` para "última verificação". Sem a migration o site continua funcionando (caminho antigo).
- Erro claro: `d1_quota_exceeded` (HTTP 503) com a hora em que a cota volta, no catálogo, abrir, apagar, miniaturas e status.
- Medição: a API devolve as linhas lidas/escritas de cada operação interna e o runner imprime `D1 usage this run` com as operações mais pesadas.
- Aplique a migration (workflow *Apply Cloudflare D1 migrations*) e publique o Pages.
