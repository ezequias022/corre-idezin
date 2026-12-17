# Corre, Idezin!

Jogo de letra e palavra da Missão Ide ao Sertão. Etapas 1 a 4: salas, rodadas, votação e pódio.

## O que tem aqui

| Arquivo | Para que serve |
|---|---|
| `index.html`, `estilo.css`, `jogo.js` | O jogo |
| `config.js` | Endereço e chave do Supabase (o único arquivo que você edita) |
| `manifest.json` | Faz o jogo abrir em tela cheia quando adicionado à tela de início |
| `categorias.js` | Nomes das 16 categorias |
| `supabase.sql` | Cria as tabelas, as regras e as permissões no banco |
| `img`, `fontes`, `lib` | Idezin, cenários, letras e bibliotecas, tudo local |

## Colocar no ar

1. **Supabase:** crie um projeto novo, separado do site da missão.
2. **Banco:** abra o SQL Editor, cole todo o `supabase.sql` e clique em Run.
3. **Chaves:** copie a URL do projeto e a chave *publishable* (ou *anon*) para o `config.js`.
   Nunca use a chave *secret* ou *service_role*: ela dá acesso total ao banco.
4. **GitHub:** crie um repositório, envie o conteúdo desta pasta (com o `index.html` na raiz) e ligue o GitHub Pages em Settings > Pages.
5. **Teste:** abra o link em dois celulares, crie a sala em um e entre pelo QR Code no outro.

## Já tinha uma versão no ar?

1. Rode o `supabase.sql` novo inteiro no SQL Editor. Ele atualiza o banco sem apagar nada.
2. Troque os arquivos do GitHub pelos novos, **menos o seu `config.js`**, que já tem a sua chave.

## Regras da sala

- Entra só com nome ou apelido. O celular guarda um código secreto, que identifica a pessoa.
- Cada sala aceita até 30 pessoas.
- Quem cai volta para a mesma sala pelo mesmo celular.
- Líder fora por mais de 1 minuto: a liderança passa para quem entrou primeiro entre os conectados.
- Encerrar fecha a sala para todos. Sala parada por 2 horas também deixa de valer.
- Pessoa conectada que o líder tirar não volta para aquela sala. Quem já tinha caído pode voltar.

## Regras da rodada

- Uma viagem tem 7 paradas. A última é Jericó.
- A letra é sorteada na hora e só se repete depois que todas saíram. K, W, X e Y só entram com "Letras cabulosas".
- Cada viagem sorteia 4 categorias bíblicas e 4 da nossa cara.
- CHEGUEI só libera com as 8 respostas começando com a letra. Acento não conta.
- O lugar da placa não vale como "Cidade do sertão".
- Se alguém cair, o que já escreveu fica guardado.
- Os lugares ficam no começo do `supabase.sql`. Para trocar, mude lá e rode o arquivo de novo.

## Votação e pontos

- Depois de cada parada, a galera confere uma categoria por vez. Toda resposta começa valendo.
- Cada pessoa pode mudar seu voto para "Não vale". Ninguém vota na própria resposta.
- A resposta cai quando mais da metade de quem pode votar diz que não vale. Empate: vale.
- Só conta o voto de quem está conectado.
- Resposta única: 10 pontos. Repetida: 5. Em branco, com outra letra ou que caiu: 0. Em Jericó, tudo em dobro.

## Ranking

- Os pontos somam enquanto a sala existir, mesmo em várias viagens.
- Empate no total: fica na frente quem teve mais "Cheguei!".
- Encerrar mostra o pódio final por até 10 minutos para quem abrir o link. Depois a sala some.
