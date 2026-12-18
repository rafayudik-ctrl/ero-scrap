# 0.5.13

O log `D1 usage this run` mostrou o culpado: `process.claim` lia ~24 mil linhas por chamada (72 mil por execução). Vídeos cuja cópia desistiu (`dead`: palavra-chave não casa mais, post removido 410...) ficavam em `error` e continuavam na lista que o pedido de tarefa percorre, acumulando por dias.

- Vídeo com tarefa `dead` agora vira `copy_blocked` e sai dessa lista. Vídeos que ainda vão tentar de novo continuam em `error`.
- Migration `0012_release_dead_videos.sql`: move uma vez os já acumulados (algumas centenas de escritas).
- Aplique *Apply Cloudflare D1 migrations* e publique o Pages. Meta: `process.claim` abaixo de ~1 mil linhas por chamada.
