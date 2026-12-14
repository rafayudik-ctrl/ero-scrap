# 0.5.10

Problema: o scan mostrava vídeos "na fila" (`newlyQueued`/`waitingInQueue`), mas o processamento dizia `claimed: 0` e nada chegava à biblioteca.

Causa possível tratada: um vídeo `eligible`/`processing` sem nenhuma tarefa de cópia ativa (tarefa cancelada, `dead`, `succeeded` ou nunca criada). A chave única da tarefa (`process:<id>`) impedia criar outra, então o vídeo ficava esperando para sempre.

- Quando a fila está ociosa (`claimed: 0`), o processamento faz **uma** consulta de saúde por execução (`process.diagnose`) e escreve o log `copy queue is idle` com `jobs` (contagem por status), `stuck` (vídeos sem tarefa ativa) e `repaired`.
- Se houver vídeos presos, até 20 por execução têm a tarefa reaberta/criada e são copiados na mesma execução.
- Fila saudável = nenhum custo extra de escrita.
- Sem migration. Publique o Cloudflare Pages (a API ganhou `process.diagnose`) e suba o runner.
