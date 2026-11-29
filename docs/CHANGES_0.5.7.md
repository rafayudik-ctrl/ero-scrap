# 0.5.7

- `SEARCH_KEYWORD` (secret) e `config/search-keyword.txt` aceitam várias palavras separadas por vírgula: `palavra1,palavra2`. O post é aceito se o título ou alguma tag contiver qualquer uma.
- Limites: 10 termos, 80 caracteres por termo, 400 no total; espaços, maiúsculas, acentos, termos repetidos e a ordem são ignorados.
- A lista é normalizada uma única vez por varredura e título/tags uma vez por post, então o custo de CPU quase não muda.
- Mudar a lista (acrescentar ou tirar um termo) faz a próxima varredura reinspecionar os álbuns visíveis; só reordenar ou mudar maiúsculas não reinspeciona.
- Uma vírgula agora sempre separa termos. Sem migration.
- Correção: a API (posts.pending) também aceita a lista de termos (limite 400) e ordena por qualquer termo no título.
