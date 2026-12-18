# 0.5.14

A v0.5.13 não baixou o `process.claim` (continuou ~24 mil leituras por chamada), então a causa era outra: o pedido de tarefa lia **todos** os vídeos copiáveis e suas tarefas para ordenar e ficar com um só. Como entram mais vídeos por varredura (6 a 12) do que saem por execução (3), a fila acumulou milhares de tarefas válidas e cada chamada relia tudo.

- Migration `0013_process_jobs_due_index.sql`: índice parcial só das tarefas em espera, por horário.
- O pedido agora anda por esse índice das mais novas para as mais antigas e **para no limite**: custo de poucas linhas, não importa o tamanho da fila. Mais novas primeiro porque as antigas são justamente as de posts já removidos (erro 410). Tarefas com mais de 5 dias nunca são pegas.
- Limpeza: a faxina da fila apaga até 100 tarefas em espera com mais de 5 dias por execução ociosa (consulta por faixa de horário, barata). Se o vídeo ainda precisar de cópia, o reparo cria uma tarefa nova.
- Sem a migration o site/runner continuam funcionando com a consulta antiga (mais lenta).
- Aplique *Apply Cloudflare D1 migrations* e publique o Pages. Meta: `process.claim` abaixo de ~100 leituras por chamada.
