# 0.5.9

- O log da varredura ganhou `candidateVideos`: onde estão agora os vídeos aceitos das postagens que casam com a busca.
  - `newlyQueued`: ficaram elegíveis agora e a cópia foi enfileirada nesta varredura.
  - `waitingInQueue`: já estavam na fila (ou tentando de novo depois de um erro).
  - `stored`: já estão no catálogo (guardados ou já abertos).
  - `removed`: foram guardados e depois apagados ou expiraram.
  - `failed`: a cópia falhou de vez.
  - `other`: demais casos (por exemplo, `COPY_AUTHORIZED` falso).
