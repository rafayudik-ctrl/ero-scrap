# 0.5.6

- Botão **Esconder vistos** na barra de ferramentas (ao lado da ordenação): esconde os vídeos já abertos. O filtro é feito no servidor (`hideOpened=1`), então a paginação continua correta; a escolha fica salva no navegador.
- Botão **Apagar tudo**: expira todos os vídeos do catálogo numa única instrução SQL e a retenção normal remove os arquivos do MEGA. Pede confirmação e a digitação de `APAGAR`; a API exige POST, Origin confiável, sessão e `{"confirm":"delete-all"}`.
- Sem migration nova. Publique o Cloudflare Pages de novo (a API mudou).
