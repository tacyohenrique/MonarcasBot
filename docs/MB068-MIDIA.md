# Recuperação seletiva de mídia (MB-068)

Rotas preservadas/reintroduzidas a partir do MonarcasBot anterior e dos comandos de mídia desenvolvidos por Erick, adaptadas para o roteador atual e as restrições de privacidade.

| Rota | Comportamento |
|---|---|
| `.tomp3`, `.toaudio` (`.mp3`, `.extrairaudio`) | Converte áudio/vídeo normal fornecido no chat para MP3, até 10 min. |
| `.fig audio`, `.ss [0:05]` | Gera figurinha visual e MP3 **separados**, usando vídeo normal fornecido; visual de até 8s, áudio de até 2 min. |
| `.sm` | Gera capa visual e MP3 **separados** a partir de áudio/vídeo normal fornecido, até 10 min. Pode usar foto normal fornecida no mesmo pedido como capa. |
| `.tts`, `.voz` | Narração local em português do texto informado (ou texto normal citado), até 1000 caracteres; requer eSpeak NG. |
| `.totext [limpo]` | Transcrição local de áudio/vídeo normal, até 10 min, com marcas de tempo por padrão; requer modelo já instalado. |
| `.yts`, `.ytm`, `.scs` | Link de pesquisa oficial no YouTube, YouTube Music ou SoundCloud. Não extrai áudio/vídeo, não consulta serviços, não baixa conteúdo. |

Somente arquivo normal autorizado, diretamente enviado ou citado no mesmo chat. O bot não mantém cache para recuperar mídia protegida, não busca mídias pelo histórico e rejeita visualização única, citações de outro chat e arquivos acima de 30 MB. A capa opcional aceita até 10 MB. Conversões usam FFmpeg local, formatos permitidos explícitos, caminhos temporários exclusivos e limpeza de arquivos; nenhum cookie ou serviço externo é necessário.

## Limitação da figurinha sonora nativa

O Baileys 7.0.0-rc14 fixado no projeto não possui os campos protobuf para áudio dentro de uma figurinha sonora. Um teste de serialização verifica que os campos são descartados. Por isso as rotas de som informam a limitação e enviam duas mensagens, sem fingir uma figurinha sonora nativa. Uma atualização futura do Baileys deve ser planejada separadamente, com verificação de compatibilidade de API, lockfile, segurança, regressões existentes e teste autorizado em um aparelho real antes de habilitar o formato nativo. Não há remendo de wire format nesta recuperação.

## Dependências locais opcionais

- Narração: eSpeak NG com voz genérica pt-BR (`espeak-ng` na máquina; caminho opcional `MONARCAS_ESPEAK_BIN`). Não há integração com Edge TTS, xAI ou outras APIs. Ausência do executável produz uma resposta clara.
- Transcrição: Python com `numpy` e `faster-whisper` já instalados, e um diretório de modelo licenciado já presente localmente. Configure `MONARCAS_TRANSCRIBE_MODEL` para o caminho absoluto desse modelo e, se necessário, `MONARCAS_TRANSCRIBE_PYTHON` para o executável Python do ambiente. O worker exige `local_files_only=True` e modo offline. Não baixa modelos no primeiro uso. Ausência de dependências/modelo não habilita serviços remotos.

`node --test test/media-recuperada.test.js` usa arquivos técnicos sintéticos, FFmpeg e Sharp reais, socket simulado e subprocessos locais opcionais simulados. A transcrição e a voz natural em um aparelho real dependem de instalação/validação posterior. Nenhum teste abre sessão WhatsApp, pesquisa online ou recupera música protegida.
