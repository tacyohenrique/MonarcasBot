const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const sharp = require('sharp');
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;
const { criarComandosMedia, rota, linkBusca } = require('../src/comandos/media-recuperada');
const jid = 'grupo-fixture@g.us';
const actual = promisify(execFile);

function fixture(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mb-media-fixture-'));
    t.after(() => rmSync(dir,{recursive:true,force:true}));
    const wav = path.join(dir,'tom.wav'), video = path.join(dir,'video.mp4');
    // Sinal técnico sintético, não música. Não usa mídia de terceiros.
    execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','sine=frequency=440:duration=0.5','-ar','16000','-ac','1',wav]);
    execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc=size=64x64:rate=6',
        '-f','lavfi','-i','sine=frequency=440:duration=1','-t','1','-pix_fmt','yuv420p','-c:v','libx264','-c:a','aac',video]);
    return {dir,wav:readFileSync(wav),video:readFileSync(video)};
}

function msg(command, type = 'audioMessage', conteudo = {}, extras = {}) {
    return { key: { remoteJid: jid, id: 'pedido-ficticio' }, message: {
        extendedTextMessage: { text: '.' + command, contextInfo: {
            stanzaId:'midia-ficticia', participant:'fixture@lid', quotedMessage: { [type]: { seconds:1, ...conteudo } }, ...extras
        } }
    } };
}

function harness(t, { bytes, run, modelo, python, espeak } = {}) {
    const mensagens=[], downloads=[], temporarios=[];
    const sock={sendMessage:async (destino,c)=>{assert.equal(destino,jid);mensagens.push(c);}};
    const handler=criarComandosMedia({
        baixar: async (m,tipo,opts) => {
            downloads.push(m); assert.equal(tipo,'stream'); assert.ok(opts.options.signal);
            const data=typeof bytes==='function'?bytes(m):bytes;
            assert.ok(Buffer.isBuffer(data));
            return (async function*(){yield data.subarray(0,10);yield data.subarray(10);})();
        },
        rodar: async (bin,args,opts) => {
            if(bin===ffmpeg) {
                assert.ok(args.includes('-protocol_whitelist')); assert.ok(args.includes('-format_whitelist'));
                temporarios.push(path.dirname(args.at(-1)));
                return actual(bin,args,opts);
            }
            assert.ok(run,'Binário não previsto: '+bin);
            assert.equal(opts.env.HF_HUB_OFFLINE,'1');
            return run(bin,args,opts);
        }, modelo, python, espeak
    });
    const executar=(command,m,args=[])=>handler(sock,jid,m,command,args);
    const limpos=()=>assert.ok(temporarios.every(p=>!existsSync(p)));
    t.after(limpos);
    return {executar,mensagens,downloads,limpos};
}

test('aliases recuperados sem capturar comandos existentes; links de busca fixos e sem fetch', async t=>{
    for(const [a,b] of Object.entries({tomp3:'tomp3',toaudio:'tomp3',mp3:'tomp3',ss:'ss',sm:'sm',
        voz:'tts',tts:'tts',totext:'totext',transcrever:'totext',yts:'busca',ytm:'busca',scs:'busca'})) assert.equal(rota(a,[]),b);
    assert.equal(rota('fig',['áudio']),'ss');
    for(const cmd of ['fig','grave','menu','dado','tovid']) assert.equal(rota(cmd,[]),undefined);
    assert.equal(linkBusca('ytm','a&b'),'https://music.youtube.com/search?q=a%26b');
    const h=harness(t);
    for(const c of ['yts','ytm','scs']) {
        await h.executar(c,{key:{remoteJid:jid},message:{conversation:'.'+c}},['tema','&','x']);
        assert.match(h.mensagens.at(-1).text,/https:\/\/(www\.youtube\.com|music\.youtube\.com|soundcloud\.com)\//);
        assert.match(h.mensagens.at(-1).text,/Não baixo/);
    }
    assert.equal(h.downloads.length,0);
});

test('tomp3/toaudio converte áudio e vídeo normais reais via FFmpeg',async t=>{
    const f=fixture(t);
    for(const [cmd,tipo,bytes] of [['tomp3','audioMessage',f.wav],['toaudio','videoMessage',f.video]]) {
        const h=harness(t,{bytes});
        assert.equal(await h.executar(cmd,msg(cmd,tipo)),true);
        assert.equal(h.downloads[0].key.id,'midia-ficticia');
        const audio=h.mensagens.find(m=>m.audio);
        assert.equal(audio.mimetype,'audio/mpeg');assert.equal(audio.ptt,false);
        assert.equal(audio.audio.subarray(0,3).toString(),'ID3');
        h.limpos();
    }
});

test('fig audio/ss gera WebP e áudio separado sem fingir figurinha sonora nativa',async t=>{
    const f=fixture(t);
    for(const [cmd,args] of [['fig',['audio']],['ss',[]]]) {
        const h=harness(t,{bytes:f.video});
        await h.executar(cmd,msg(cmd,'videoMessage'),args);
        assert.match(h.mensagens.find(m=>m.text).text,/nativa não é suportada/);
        const imagem=h.mensagens.find(m=>m.sticker).sticker;
        const meta=await sharp(imagem).metadata();
        assert.equal(meta.format,'webp');assert.ok(imagem.length<=1024*1024);
        assert.equal(h.mensagens.find(m=>m.audio).audio.subarray(0,3).toString(),'ID3');
        h.limpos();
    }
});

test('sm usa somente áudio fornecido e capa própria, nunca baixa por nome/link',async t=>{
    const f=fixture(t);
    const h=harness(t,{bytes:f.wav});
    await h.executar('sm',msg('sm'));
    assert.equal(h.downloads.length,1);
    assert.equal((await sharp(h.mensagens.find(m=>m.sticker).sticker).metadata()).format,'webp');
    assert.ok(h.mensagens.some(m=>m.audio));
    const sem=harness(t);
    await sem.executar('sm',{key:{remoteJid:jid},message:{conversation:'.sm link'}},['https://example.org/musica']);
    assert.equal(sem.downloads.length,0);
    assert.match(sem.mensagens[0].text,/Não aceito links/);
});

test('view-once, citação de outro chat, tamanho e documento não audiovisual recusados sem download',async t=>{
    const h=harness(t);
    for(const m of [
        msg('tomp3','audioMessage',{viewOnce:true}),
        msg('tomp3','videoMessage',{}, {remoteJid:'outro@g.us'}),
        msg('tomp3','documentMessage',{mimetype:'application/pdf'}),
        msg('tomp3','audioMessage',{fileLength:31*1024*1024}),
        {key:{remoteJid:jid},message:{viewOnceMessageV2:{message:{videoMessage:{}}}}},
        {key:{remoteJid:jid},message:{extendedTextMessage:{text:'.tomp3',contextInfo:{stanzaId:'1',quotedMessage:{viewOnceMessage:{message:{audioMessage:{}}}}}}}}
    ]) await h.executar('tomp3',m);
    assert.equal(h.downloads.length,0);
    assert.ok(h.mensagens.every(m=>!m.audio&&!m.sticker));
    const grande=harness(t,{bytes:Buffer.alloc(30*1024*1024+1)});
    await grande.executar('tomp3',msg('tomp3'));
    assert.equal(grande.downloads.length,1);
    assert.match(grande.mensagens.at(-1).text,/limite/);
});

test('tts/voz usa texto em arquivo temporário e somente eSpeak local (mock); saída MP3 real',async t=>{
    const f=fixture(t);let pasta;
    const h=harness(t,{espeak:()=>'/espeak-fixture',run:async(bin,args)=>{
        assert.equal(bin,'/espeak-fixture');
        assert.equal(args[0],'-v');assert.equal(args[1],'pt-br');
        pasta=path.dirname(args[3]);assert.equal(readFileSync(args[3],'utf8'),'Teste sintético');
        writeFileSync(args[5],f.wav);return{stdout:''};
    }});
    await h.executar('voz',{key:{remoteJid:jid,id:'pedido'},message:{conversation:'.voz Teste sintético'}},['Teste','sintético']);
    assert.equal(h.downloads.length,0);
    assert.ok(h.mensagens.some(m=>m.audio));
    assert.equal(existsSync(pasta),false);
});

test('totext depende de modelo local, envia WAV 16 kHz ao worker offline (mock) e limpa arquivo',async t=>{
    const f=fixture(t);
    const sem=harness(t,{modelo:()=>undefined});
    await sem.executar('totext',msg('totext'));
    assert.match(sem.mensagens[0].text,/modelo local/); assert.equal(sem.downloads.length,0);
    const modelo=path.join(f.dir,'modelo-fixture');mkdirSync(modelo);let pasta;
    const h=harness(t,{bytes:f.wav,modelo:()=>modelo,python:()=>'/python-fixture',run:async(bin,args,opts)=>{
        assert.equal(bin,'/python-fixture');assert.ok(args[0].endsWith('transcrever.py'));
        assert.equal(args[2],modelo);assert.equal(opts.env.TRANSFORMERS_OFFLINE,'1');
        pasta=path.dirname(args[1]);assert.equal(readFileSync(args[1]).subarray(0,4).toString(),'RIFF');
        return {stdout:JSON.stringify([{start:1,text:'fala de teste'}])};
    }});
    await h.executar('totext',msg('totext'));
    assert.match(h.mensagens.at(-1).text,/\[00:01\] fala de teste/);
    assert.equal(existsSync(pasta),false);
});

test('falha real de conversão nunca produz arquivo falso e limpa scratch',async t=>{
    const h=harness(t,{bytes:Buffer.from('não é mídia')});
    await h.executar('tomp3',msg('tomp3'));
    assert.equal(h.mensagens.some(m=>m.audio),false);
    assert.match(h.mensagens.at(-1).text,/Não consegui converter/);h.limpos();
});

test('versão Baileys travada no lock não serializa figurinha sonora nativa', async () => {
    const {proto} = await import('@whiskeysockets/baileys');
    const stickerMessage={mimetype:'image/webp',premium:0,audioMessage:{mimetype:'audio/ogg; codecs=opus'}};
    const roundTrip=m=>proto.Message.decode(proto.Message.encode(proto.Message.fromObject(m)).finish());
    assert.equal(Boolean(roundTrip({audioStickerMessage:{message:{stickerMessage}}}).audioStickerMessage),false,
        'Rever fallback de áudio após atualização compatível do Baileys');
    assert.equal(Boolean(roundTrip({stickerMessage}).stickerMessage?.audioMessage),false);
});
