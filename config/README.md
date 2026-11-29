# Configuração do coletor

Edite exclusivamente `search-keyword.txt` para alterar a palavra ou frase monitorada.

- Coloque uma palavra ou frase, ou **várias separadas por vírgula** (`palavra1,palavra2`), em uma única linha. O post corresponde se o título ou alguma tag contiver **qualquer uma** delas. Máximo de 10 termos, 80 caracteres por termo e 400 no total. Espaços em volta da vírgula são ignorados, e a ordem não importa.
- A comparação ignora maiúsculas/minúsculas e acentos.
- O post corresponde quando o título **ou** qualquer tag contém a expressão.
- O arquivo é lido no início de cada varredura; não é necessário reiniciar o executor.
- Arquivo vazio desativa a coleta.
- Linhas adicionais, controles e termos com mais de 80 caracteres são rejeitados. A vírgula é sempre separador: não dá para buscar uma frase que contenha vírgula.

Não coloque comentários no arquivo de palavra-chave. Não existe configuração equivalente no banco, na API ou na interface.
