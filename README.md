# MonarcasBot

**Português** · [English](README.en.md) · [Repositório](https://github.com/tacyohenrique/MonarcasBot) · [Versão](package.json)

Bot de RPG para WhatsApp com criação de personagens, missões, duelos, dungeons, raids e economia virtual. Também inclui figurinhas, efeitos de imagem e áudio, sorteios e dados.

## Executar

**Requisitos:** Node.js 22.13 ou mais recente, npm, acesso à internet e uma conta de WhatsApp autorizada para o bot.

1. Na raiz do repositório, copie `.env.example` para `.env` e configure as variáveis abaixo.
2. Instale as dependências e inicie o bot:

```sh
npm ci
npm start
```

3. No WhatsApp da conta autorizada, abra **Aparelhos conectados** e escaneie o QR Code exibido no terminal. Depois do pareamento, envie `.menu` para conhecer os comandos.

O comando `npm run dev` inicia o bot com reinício automático ao editar código (Nodemon).

### Configuração

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `NUMERO_DONO` | Sim | JID completo da conta proprietária, incluindo o sufixo do WhatsApp. Não use apenas o número. |
| `LID_DONO` | Não | JID @lid da mesma conta, previamente verificado e configurado explicitamente. Não é inferido pelo número. |
| `MONARCAS_API_BASE_URL` | Não | Origem HTTPS da API; padrão `https://monarcas-api.vercel.app`. |
| `CLASSE_SECRETA_HABILITADA` | Não | Padrão false; mesmo true não concede a classe até o requisito ser aprovado e implementado. |
| `LOG_LEVEL` | Não | Use `debug` para habilitar mensagens adicionais de diagnóstico. O exemplo utiliza `info`. |

O bot usa o prefixo `.` nos comandos. As configurações técnicas em [src/config.js](src/config.js) incluem o limite de três solicitações por usuário em cinco segundos, o intervalo de 30 minutos para mudanças climáticas e o caminho dos dados do RPG.

Mantenha apenas uma instância ativa por sessão. Se a sessão for substituída (status 440) ou desconectada manualmente, a reconexão automática é interrompida. Não compartilhe o QR Code, o arquivo `.env` nem os arquivos de sessão.

## Arquitetura

- [index.js](index.js): conexão Baileys com o WhatsApp, leitura de mensagens, prefixo, permissões, limite de solicitações e encaminhamento dos comandos.
- [src/comandos/](src/comandos/): módulos por categoria, incluindo os subcomandos de exploração do mundo.
- [src/engine/](src/engine/): regras do RPG, cálculo de atributos e combates, persistência e respostas.
- [src/dados/](src/dados/): constantes do jogo, banco SQLite local e configurações de permissões.
- **Mídia:** Sharp e FFmpeg processam imagens, vídeos e áudios comuns. O bot ignora mensagens de visualização única e referências a elas.
- **Privacidade do perfil:** `.perfil` entrega a ficha completa somente no privado do próprio jogador. O cartão usa um emblema fictício renderizado no bot: nenhuma foto pessoal, nome ou atributo da ficha vai para a API. Para compartilhar somente apelido, classe e nível com participantes atuais de um grupo, use `.perfil compartilhar` nesse grupo. `.perfil revogar` no grupo revoga só ali; no privado, revoga em todos. Se o WhatsApp não confirmar o vínculo dos dois identificadores do jogador, a ficha continua privada. Dados já recebidos não podem ser recolhidos.
- **Imagens de combate:** batalhas, masmorras e torre solicitam cenas genéricas à [Monarcas API](https://github.com/tacyohenrique/monarcas-api) por classe, monstro e cenário de catálogo. O bot desenha localmente nomes e barras de HP/MP sobre a cena; esses dados nunca entram na URL da imagem. Com a API ausente ou incompatível, continuam os retornos em texto.

### Dados locais

| Caminho | Finalidade |
| --- | --- |
| `auth_info/` | Credenciais da sessão Baileys. |
| `src/dados/players.sqlite` | Personagens, progresso e estado do RPG (transações SQLite). |
| `src/dados/players.json` | Origem legada, mantida privada e intacta após migração. |
| `src/dados/backups/` | Cópias privadas consistentes, uma por data UTC (7 dias). |
| `src/dados/permissoes.json` | Manutenção, listas de acesso e bloqueios. |
| `tmp/` | Arquivos temporários do processamento de mídia. |

Esses arquivos, junto com `.env`, são ignorados pelo Git. Mantenha cópias privadas dos dados do RPG; não os publique no repositório.

### Migração JSON → SQLite (sem perder dados)

Pare o bot e mantenha uma cópia privada do JSON original. Se houver `players.json` sem SQLite, o bot se recusa a iniciar para evitar criar um RPG vazio. Na raiz:

```sh
npm run db:migrate -- src/dados/players.json src/dados/players.sqlite
npm run db:verify -- src/dados/players.sqlite
```

O migrador conserva cada registro e todos os campos, inclusive estado global, guildas e inventários. Não altera a origem, não sobrescreve um destino existente e não exibe dados dos jogadores. A rotina de gravação usa transações SQLite por registros alterados; conflitos na mesma ficha são rejeitados.

### Backup diário e restauração

A primeira cópia é feita antes da conexão; o processo verifica a necessidade de backup a cada hora, com uma cópia consistente por data UTC e retenção de sete dias (incluindo hoje), sem inventar cópias para dias em que ficou desligado. Para uma cópia manual:

```sh
npm run db:backup -- src/dados/players.sqlite src/dados/backups
```

Para recuperar, **pare o bot**, preserve o banco atual e eventuais arquivos auxiliares em uma pasta privada e escolha a data desejada no diretório de backups. Substitua AAAA-MM-DD pela data:

```sh
npm run db:restore -- src/dados/backups/players-AAAA-MM-DD.sqlite src/dados/players-restored.sqlite
npm run db:verify -- src/dados/players-restored.sqlite
```

O destino de restauração deve ser novo. Depois de verificar, guarde o banco antigo (e seus arquivos auxiliares, se existirem) fora do caminho ativo, renomeie a cópia verificada para `src/dados/players.sqlite` e só então reinicie. Não restaure sobre um banco em uso. Guarde backups, migrações e dados reais fora do Git; o diretório padrão de backups é privado.

## Catálogo de comandos

Os comandos abaixo mantêm a grafia usada pelo bot. Inicie com `.classe` para criar um personagem e use `.ajuda` para consultar as regras. Alguns comandos exigem um personagem ativo, o contexto de combate ou uma mensagem respondida.

| Categoria | Comandos | Função |
| --- | --- | --- |
| Geral | `.menu`, `.ajuda`, `.help`, `.tutorial`, `.ping`, `.perfil`, `.gift`, `.resgatar` | Guia, status, códigos de presente e recompensas. |
| Social | `.classe`, `.setnick`, `.ranking`, `.guilda` | Criar personagem, trocar nome, consultar ranking e gerenciar guildas. |
| Personagem | `.pet`, `.equipar`, `.upar`, `.treinar`, `.skills`, `.rebirth` | Companheiros, equipamentos, atributos, habilidades e renascimento. |
| Aventura e combate | `.explorar`, `.atacar`, `.skill`, `.fugir`, `.curar`, `.pocoes`, `.usar` | Explorar, lutar, fugir, curar e usar consumíveis. |
| Mundo | `.inv`, `.mochila`, `.dungeon`, `.viajar`, `.torre`, `.clima`, `.raid`, `.abrir`, `.quests`, `.pvp`, `.duelo`, `.duelar` | Inventário, regiões, missões, masmorras, chefes e duelos entre jogadores. |
| Economia | `.loja`, `.banco`, `.depositar`, `.sacar`, `.pix`, `.doar`, `.apostar`, `.vender` | Compra, venda, banco, transferências e apostas em ouro **virtual** do RPG, sem dinheiro real. |
| Trabalho e criação | `.minerar`, `.forjar`, `.lenhar`, `.pescar`, `.coletar`, `.alquimia` | Coletar recursos, forjar equipamentos e produzir poções. |
| Imagens e vídeos | `.fig`, `.toimg`, `.tovid`, `.togif`, `.blur`, `.cinza`, `.inverter`, `.espelhar`, `.girar`, `.quote` | Figurinhas, conversões e efeitos. Para criar uma citação, responda a uma mensagem enviada pela sua conta neste chat: a arte é gerada localmente, sem foto ou nome. |
| Áudio | `.grave`, `.agudo`, `.rapido`, `.lento`, `.bass`, `.eco`, `.reverse`, `.chipmunk`, `.demonio` | Efeitos aplicados a um áudio respondido. |
| Utilidades | `.dado`, `.roll`, `.d20`, `.sorteio`, `.moeda`, `.escolher` | Dados, sorteio de números, cara ou coroa e seleção aleatória de opções. |
| Administração (dono) | `.terremoto`, `.matar`, `.reviver`, `.gm`, `.admin`, `.dar`, `.gold`, `.xp`, `.reiniciar`, `.manutencao`, `.dormir`, `.banir`, `.desbanir`, `.whitelist`, `.blockgroup`, `.unblockgroup` | Ferramentas de administração do RPG, manutenção e controle de acesso. |

Exemplos:

- `.dado` ou `.roll`: dado de seis lados. `.dado 20`, `.roll 20` e `.d20` usam 20 lados. São aceitos inteiros de 2 a 1000.
- `.pvp apelido` desafia um jogador e `.pvp aceitar` aceita um convite. `.duelar` é um fluxo distinto que usa o participante da mensagem respondida.
- Responda uma imagem comum com `.fig` ou um áudio comum com `.grave`.

## Testes e CI

Com Node.js 22.13+, execute na raiz:

```sh
npm ci
npm test
npm run audit
```

Os testes Node.js usam socket simulado e dados fictícios em arquivos temporários, incluindo SQLite, migração de 50 fichas, rollback de transação, backup e restauração. Cobrem utilidades como dados, além de regressões de RPG envolvendo economia, poções, raids, dungeons, PvP e respostas. Os testes de mídia exercitam imagens sintéticas com Sharp real; WhatsApp, FFmpeg e chamadas externas são simulados. Não é necessário configurar a conta, gerar uma sessão ou iniciar o WhatsApp para executá-los.

O [workflow de CI](.github/workflows/ci.yml) usa Node.js 22 para conferir a sintaxe de `index.js` e dos módulos em `src/` e `scripts/`, instalar dependências pelo arquivo de lock, auditar produção com `npm audit --omit=dev` (falha se houver alertas) e rodar `npm test` em pushes e PRs para `main`. A mesma auditoria pode ser executada separadamente com `npm run audit`.

A fila aceita mensagens novas e temporárias com prefixo de comando, ignora histórico e mídia de visualização única, mantém a ordem e deduplica IDs recentes entre reconexões no mesmo processo. Sobrecarga recebe aviso de nova tentativa. O RPG usa transações SQLite dos jogadores e backup diário, limites de raid/PvP, progresso de masmorra preservado e respostas textuais quando a API de imagens falha.

A suíte com socket simulado não homologa o pareamento, a entrega de mensagens, as permissões, a reconexão nem o processamento de mídia em conversas reais do WhatsApp. Valide integrações reais somente em uma conta e um grupo de teste autorizados.

[Trello público](https://trello.com/b/vBWJFeCv)
