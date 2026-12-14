# 0.5.11

Causa real encontrada pelo log `copy queue is idle`: 9.265 tarefas de cópia pendentes, quase todas de vídeos que já não existem (apagados pela limpeza diária). A fila pega primeiro a tarefa mais antiga; a cada execução ela pegava **uma** tarefa velha inválida, cancelava e devolvia `claimed: 0`. As tarefas novas, válidas, ficavam atrás dessa pilha.

- O pedido de tarefa agora parte dos vídeos que realmente podem ser copiados (poucos) e procura a tarefa de cada um pela chave única. Tarefas de vídeos que não existem mais nunca são visitadas, então não bloqueiam e quase não geram leitura.
- Limpeza gradual: quando a fila está ociosa, até 25 tarefas órfãs (pendentes/em nova tentativa sem vídeo copiável) são apagadas por execução. É feita aos poucos para não gastar a cota diária de escrita do D1 (cerca de 125 escritas por execução, só enquanto houver órfãs).
- O log `copy queue is idle` ganhou `orphansRemoved`.
- Sem migration. Publique o Cloudflare Pages e suba o runner.
