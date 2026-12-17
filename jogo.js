// Corre, Idezin! | Etapas 1 a 4: salas, rodadas, votação e pódio
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const INTERVALO = { espera: 3000, rodada: 2000, recolhe: 1500, avaliacao: 2500, placar: 2500, podio: 3000 }; // de quanto em quanto tempo o celular confere a sala
  const RECOLHE = 4000;    // tempo para chegarem as respostas de todo mundo depois do CHEGUEI

  const ERROS = {
    NOME_VAZIO: 'Coloca um nome ou apelido.',
    NOME_LONGO: 'Esse nome é comprido demais. Use até 16 letras.',
    NOME_REPETIDO: 'Já tem alguém com esse nome na sala. Escolhe outro!',
    SALA_CHEIA: 'Essa sala já está cheia (30 pessoas).',
    SALA_ENCERRADA: 'Não achei essa sala. Confere o código ou cria uma nova.',
    REMOVIDO: 'O líder tirou você desta sala.',
    SO_O_LIDER: 'Só o líder da sala pode fazer isso.',
    FALTA_RESPOSTA: 'Tem resposta faltando ou com a letra errada.'
  };

  // ---------- Memória do celular ----------
  const reserva = {};
  const memoria = {
    ler(chave) { try { return localStorage.getItem('idezin.' + chave); } catch { return reserva[chave] ?? null; } },
    gravar(chave, valor) {
      reserva[chave] = valor;
      try { valor === null ? localStorage.removeItem('idezin.' + chave) : localStorage.setItem('idezin.' + chave, valor); } catch { /* sem memória: vale só nesta visita */ }
    }
  };

  function novoToken() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('');
  }

  let token = memoria.ler('token');
  if (!token) { token = novoToken(); memoria.gravar('token', token); }

  // ---------- Banco ----------
  let banco = null;

  // O relógio do celular pode estar errado: quem manda é a hora do banco.
  let diferenca = 0, melhorIda = Infinity;
  const agora = () => Date.now() + diferenca;

  async function chamar(funcao, dados) {
    const saiu = Date.now();
    const { data, error } = await banco.rpc(funcao, { p_token: token, ...dados });
    const ida = Date.now() - saiu;
    if (data && data.agora && ida <= melhorIda + 80) {
      melhorIda = Math.min(melhorIda, ida);
      diferenca = data.agora + ida / 2 - Date.now();
    }
    if (!error) return data;
    const codigo = Object.keys(ERROS).find((c) => (error.message || '').includes(c));
    const erro = new Error(ERROS[codigo] || 'Não consegui falar com o jogo. Confere a internet e tenta de novo.');
    erro.codigo = codigo || 'REDE';
    throw erro;
  }

  // ---------- Telas ----------
  let sala = null;         // código da sala em que este celular está
  let convite = null;      // código que veio pelo link, antes de entrar
  let canal = null, relogio = null, pedido = 0, conhecidos = null, ultimoEstado = '';

  let telaAtual = 'carregando';
  function mostrar(tela) {
    if (tela === telaAtual) return;
    telaAtual = tela;
    for (const t of document.querySelectorAll('.tela')) t.hidden = t.id !== 'tela-' + tela;
    window.scrollTo(0, 0);
  }

  let tempoFaixa = null;
  function faixa(texto, fica) {
    clearTimeout(tempoFaixa);
    $('faixa').textContent = texto || '';
    $('faixa').hidden = !texto;
    if (texto && !fica) tempoFaixa = setTimeout(() => { $('faixa').hidden = true; }, 3500);
  }

  function confirmar(titulo, texto, sim) {
    $('dialogo-titulo').textContent = titulo;
    $('dialogo-texto').textContent = texto;
    $('dialogo-sim').textContent = sim;
    const d = $('dialogo');
    d.returnValue = 'nao';
    d.showModal();
    return new Promise((ok) => d.addEventListener('close', () => ok(d.returnValue === 'sim'), { once: true }));
  }

  const endereco = (codigo) => location.origin + location.pathname + (codigo ? '?sala=' + codigo : '');

  function telaEntrada(codigo, total) {
    convite = codigo || null;
    history.replaceState(null, '', endereco(convite));
    $('entrada-aviso').textContent = convite
      ? `Sala ${convite}: ${total === 1 ? '1 pessoa já chegou' : total + ' pessoas já chegaram'}`
      : 'Cria uma sala e chama a galera!';
    $('botao-entrar').textContent = convite ? 'Bora!' : 'Criar sala';
    $('trocar-modo').hidden = !convite;
    $('form-codigo').hidden = !!convite;
    $('entrada-erro').textContent = $('codigo-erro').textContent = $('codigo').value = '';
    $('nome').value = $('nome').value || memoria.ler('nome') || '';
    mostrar('entrada');
  }

  function telaFim(motivo) {
    const textos = {
      encerrada: ['Essa viagem já acabou!', 'A sala foi encerrada. Bora começar outra?'],
      removido: ['Eita!', 'O líder tirou você desta sala. Você pode criar a sua.']
    }[motivo];
    largarSala();
    $('fim-titulo').textContent = textos[0];
    $('fim-texto').textContent = textos[1];
    mostrar('fim');
  }

  // ---------- Sala ----------
  function entrarNaSala(codigo) {
    sala = codigo;
    convite = null;
    conhecidos = null;
    ultimoEstado = '';
    memoria.gravar('sala', codigo);
    history.replaceState(null, '', endereco(codigo));
    $('sala-codigo').textContent = codigo;
    const qr = qrcode(0, 'M');
    qr.addData(endereco(codigo));
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });

    // O aviso instantâneo só diz "mudou"; os dados vêm sempre do banco.
    canal = banco.channel('sala-' + codigo)
      .on('broadcast', { event: 'mudou' }, () => setTimeout(atualizar, Math.random() * 250))
      .subscribe();
    manterTelaAcesa();
  }

  function largarSala() {
    clearTimeout(relogio);
    pararRodada();
    if (canal) banco.removeChannel(canal);
    canal = relogio = sala = null;
    pedido++;
    memoria.gravar('sala', null);
    history.replaceState(null, '', endereco());
    faixa('');
    if ($('dialogo').open) $('dialogo').close('nao');
    if (trava) { trava.release().catch(() => {}); trava = null; }
  }

  async function avisar() {
    if (canal) { try { await canal.send({ type: 'broadcast', event: 'mudou', payload: {} }); } catch { /* os outros veem na próxima conferida */ } }
  }

  let faseAtual = 'espera';
  async function atualizar() {
    if (!sala) return;
    const meu = ++pedido;
    clearTimeout(relogio);
    relogio = setTimeout(atualizar, INTERVALO[faseAtual]);
    let e;
    try { e = await chamar('estado_sala', { p_codigo: sala }); }
    catch { if (meu === pedido && sala) faixa('Sem conexão. Tentando voltar…', true); return; }
    if (meu !== pedido || !sala) return; // chegou atrasado: já existe resposta mais nova
    if ($('faixa').textContent.startsWith('Sem conexão')) faixa('');
    if (e.situacao === 'final') return podioFinal(e);
    if (e.situacao === 'encerrada' || e.situacao === 'removido') return telaFim(e.situacao);
    if (e.situacao === 'fora') { const c = sala; largarSala(); return telaEntrada(c, e.total); }
    desenhar(e);
  }

  function desenhar(e) {
    faseAtual = e.fase;
    if (e.fase === 'espera') { pararRodada(); desenharSala(e); }
    else desenharPartida(e);
  }

  function desenharSala(e) {
    const texto = JSON.stringify({ ...e, agora: 0 });
    if (texto !== ultimoEstado) {
      ultimoEstado = texto;
      const novos = conhecidos ? e.jogadores.filter((j) => !conhecidos.has(j.id)) : [];
      conhecidos = new Set(e.jogadores.map((j) => j.id));
      const n = e.jogadores.length;

      $('fala').textContent = novos.length ? `Eita, ${novos[novos.length - 1].nome} chegou!`
        : n < 3 ? 'A roça é grande, mas os cabra macho é bem pouquim!' : 'Agora sim! Bora que o sol tá baixando.';
      $('contagem').textContent = n === 1 ? 'Só você chegou até agora' : `${n} pessoas na sala`;

      $('jogadores').replaceChildren(...e.jogadores.map((j) => {
        const li = document.createElement('li');
        const por = (tag, classe, conteudo) => { const x = document.createElement(tag); x.className = classe; x.textContent = conteudo; li.append(x); return x; };
        if (!j.conectado) li.className = 'caiu';
        por('span', 'nome', j.nome + (j.id === e.eu ? ' (você)' : ''));
        if (!j.conectado) por('span', 'marca cinza', 'Caiu');
        if (j.lider) por('span', 'marca', 'Líder');
        else if (e.sou_lider) {
          const b = por('button', 'tirar', 'Tirar');
          b.type = 'button';
          b.setAttribute('aria-label', 'Tirar ' + j.nome + ' da sala');
          b.onclick = () => tirar(j);
        }
        return li;
      }));

      const lider = e.jogadores.find((j) => j.lider);
      $('acoes-lider').hidden = !e.sou_lider;
      $('espera-lider').textContent = e.sou_lider ? '' : `Esperando ${lider ? lider.nome : 'o líder'} começar…`;
    }
    mostrar('sala');
  }

  // ---------- Rodada ----------
  let partida = null;     // a parada em que estamos
  let tique = null, guardar = null, entregue = false;
  const ALFABETO = 'ABCDEFGHIJLMNOPQRSTUVZ';

  const normal = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const entradas = () => [...document.querySelectorAll('#campos input')];
  // Na tela os campos alternam as colunas; pro banco vão na ordem das categorias.
  const respostas = () => entradas().sort((a, b) => a.dataset.n - b.dataset.n).map((i) => i.value.trim());

  function pararRodada() {
    clearInterval(tique);
    clearTimeout(guardar);
    tique = guardar = partida = null;
    $('cortina').hidden = true;
    if ($('dialogo').open && telaAtual !== 'sala') $('dialogo').close('nao');
  }

  function desenharPartida(e) {
    const p = e.partida;
    if (!partida || partida.rodada !== p.rodada) montarRodada(p);
    const parouAgora = p.parou && !partida.parou;
    partida = p;
    if (parouAgora) pararDeEscrever();
    if (e.fase !== 'rodada' && e.fase !== 'recolhe') { // a rodada acabou: votação, placar ou pódio
      clearInterval(tique);
      tique = null;
      $('cortina').hidden = true;
      const texto = JSON.stringify({ ...e, agora: 0 });
      if (texto === ultimoEstado) return;
      ultimoEstado = texto;
      if (e.fase === 'avaliacao') desenharAvaliacao(e);
      else if (e.fase === 'placar') desenharPlacar(e);
      else { papeis(e, 'podio', 'continuar'); desenharPodio(p.ranking, e.eu, p.viagem, false); }
      return;
    }
    mostrar('rodada');
    if (!tique) tique = setInterval(bater, 100);
    bater();
  }

  function montarRodada(p) {
    clearTimeout(guardar);
    entregue = false;
    for (const l of document.querySelectorAll('#tela-rodada .letra')) l.textContent = '?';
    $('lugar').textContent = p.lugar;
    $('parada').textContent = p.parada === 7 ? 'Última parada' : `Parada ${p.parada} de 7`;
    const temCidade = p.categorias.includes(15) && p.parada < 7 && !p.lugar.startsWith('Estrada');
    $('regra-placa').hidden = !temCidade;
    $('regra-placa').textContent = `${p.lugar} tá na placa, então não vale como cidade!`;

    // 4 bíblicas na esquerda, 4 da nossa cara na direita
    const ordem = [0, 4, 1, 5, 2, 6, 3, 7];
    const caixas = ordem.map((n) => {
      const div = document.createElement('div'), rotulo = document.createElement('label'), campo = document.createElement('input');
      div.className = 'campo';
      rotulo.htmlFor = campo.id = 'resposta-' + n;
      rotulo.textContent = CATEGORIAS[p.categorias[n]];
      Object.assign(campo, { type: 'text', maxLength: 40, autocomplete: 'off', spellcheck: false, enterKeyHint: 'next', value: (p.minhas || [])[n] || '' });
      campo.setAttribute('autocapitalize', 'sentences');
      campo.dataset.n = n;
      div.append(rotulo, campo);
      return div;
    });
    $('campos').replaceChildren(...caixas);
    for (const i of entradas()) i.disabled = true;
    window.scrollTo(0, 0);
    conferir();
  }

  // 'vazio', 'certo', 'letra' (começa com outra letra), 'placa' (o lugar da placa) ou 'curto'
  function situacao(campo) {
    const t = normal(campo.value);
    if (!campo.value.trim()) return 'vazio';
    if (t[0] !== partida.letra.toLowerCase()) return 'letra';
    if (partida.categorias[campo.dataset.n] === 15 && t === normal(partida.lugar)) return 'placa';
    return t.length < 2 ? 'curto' : 'certo';
  }

  function conferir() {
    if (!partida) { $('cheguei').disabled = true; $('falta').textContent = ''; return; }
    const todos = entradas().map((c) => {
      const s = situacao(c);
      c.parentElement.classList.toggle('certo', s === 'certo');
      c.parentElement.classList.toggle('errado', s === 'letra' || s === 'placa');
      c.setAttribute('aria-invalid', s === 'letra' || s === 'placa');
      return s;
    });
    const falta = todos.filter((s) => s !== 'certo').length;
    $('cheguei').disabled = falta > 0;
    $('falta').textContent = todos.includes('placa') ? `${partida.lugar} não vale, tá na placa!`
      : todos.includes('letra') ? `Tem resposta que não começa com ${partida.letra}.`
        : falta === 0 ? 'Tudo pronto! Aperta antes que alguém chegue.'
          : falta === 1 ? 'Falta 1, avexe!' : `Faltam ${falta}, avexe!`;
  }

  function entregar() {
    if (partida) chamar('guardar_respostas', { p_codigo: sala, p_rodada: partida.rodada, p_respostas: respostas() }).catch(() => {});
  }

  function pararDeEscrever() {
    for (const i of entradas()) i.disabled = true;
    $('cheguei').disabled = true;
    clearTimeout(guardar);
    if (!entregue) { entregue = true; if (agora() < partida.parou + RECOLHE) entregar(); }
    if (document.activeElement) document.activeElement.blur();
  }

  function cortina(classe, cima, meio, baixo) {
    $('cortina').className = 'cortina ' + classe;
    $('cortina-cima').textContent = cima;
    $('cortina-meio').textContent = meio;
    $('cortina-baixo').textContent = baixo;
    $('cortina').hidden = false;
  }

  let pedindoFim = 0;
  function bater() {
    const p = partida, t = agora();
    if (!p) return;
    const relogioEm = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

    if (p.parou) { // alguém chegou ou o sol se pôs: espera as respostas de todos
      if (p.parou_por) cortina('', `${p.parou_por} gritou`, 'CHEGUEI!', 'Larga o celular! Juntando as respostas…');
      else cortina('tempo', 'Acabou o tempo', 'O sol se pôs!', 'Juntando as respostas…');
      if (t > p.parou + RECOLHE + 150 && Date.now() > pedindoFim) { pedindoFim = Date.now() + 1000; atualizar(); }
      return;
    }

    if (t < p.comeca) { // sorteio
      const falta = p.comeca - t;
      const girando = ALFABETO[Math.floor(t / 100) % ALFABETO.length];
      cortina('sorteio', `${p.parada === 7 ? 'Última parada' : 'Parada ' + p.parada + ' de 7'}: ${p.lugar}`, falta < 900 ? p.letra : girando,
        falta < 900 ? 'IDE!' : p.impacto ? 'Aqui já teve impacto da missão!' : 'Lá vem a letra…');
      $('relogio').textContent = relogioEm(p.termina - p.comeca);
      return;
    }

    if (!$('cortina').hidden || entradas()[0].disabled) { // valendo!
      $('cortina').hidden = true;
      for (const l of document.querySelectorAll('#tela-rodada .letra')) l.textContent = p.letra;
      if (t < p.termina) for (const i of entradas()) i.disabled = false;
      conferir();
    }
    const resta = p.termina - t;
    $('relogio').textContent = relogioEm(resta);
    $('relogio').classList.toggle('acabando', resta < 15000);
    $('cena-rodada').style.setProperty('--p', Math.min(1, Math.max(0, (t - p.comeca) / (p.termina - p.comeca))).toFixed(3));
    if (resta <= 0 && Date.now() > pedindoFim) {
      pedindoFim = Date.now() + 1000;
      for (const i of entradas()) i.disabled = true;
      $('cheguei').disabled = true;
      atualizar();
    }
  }

  $('campos').addEventListener('input', () => {
    conferir();
    clearTimeout(guardar);
    guardar = setTimeout(entregar, 1200); // se a pessoa cair, o que ela já escreveu está salvo
  });

  $('campos').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    const todos = entradas(), aqui = todos.indexOf(ev.target);
    const proximo = [...todos.slice(aqui + 1), ...todos.slice(0, aqui)].find((c) => situacao(c) !== 'certo');
    if (proximo) proximo.focus(); else ev.target.blur(); // o CHEGUEI é sempre no botão, de propósito
  });

  $('form-rodada').onsubmit = async (ev) => {
    ev.preventDefault();
    if (!partida || partida.parou || $('cheguei').disabled) return;
    $('cheguei').disabled = true;
    try {
      const valeu = await chamar('cheguei', { p_codigo: sala, p_rodada: partida.rodada, p_respostas: respostas() });
      if (valeu) { entregue = true; avisar(); }
    } catch (erro) { faixa(erro.message); conferir(); }
    atualizar();
  };

  // A letra pequena aparece na barra quando a placa sai da tela.
  new IntersectionObserver(([x]) => $('barra').classList.toggle('sem-cena', !x.isIntersecting)).observe($('cena-rodada').querySelector('.placa'));

  // ---------- Peças das listas ----------
  function peca(pai, tag, classe, texto) {
    const x = document.createElement(tag);
    if (classe) x.className = classe;
    if (texto !== undefined) x.textContent = texto;
    pai.append(x);
    return x;
  }

  const juntar = (nomes) => nomes.length < 2 ? nomes.join('') : nomes.slice(0, -1).join(', ') + ' e ' + nomes[nomes.length - 1];

  // Mostra os botões do líder, ou "Esperando Fulano…" para os outros.
  function papeis(e, tela, oQue) {
    const t = $('tela-' + tela), lider = e.jogadores.find((j) => j.lider);
    for (const b of t.querySelectorAll('.so-lider')) b.hidden = !e.sou_lider;
    t.querySelector('.espera').textContent = e.sou_lider ? '' : `Esperando ${lider ? lider.nome : 'o líder'} ${oQue}…`;
  }

  // ---------- Votação ----------
  function desenharAvaliacao(e) {
    const p = e.partida, cartas = p.cartas, validas = cartas.filter((c) => !c.motivo);
    $('av-letra').textContent = 'Letra ' + p.letra;
    $('av-passo').textContent = `Categoria ${p.categoria + 1} de 8`;
    $('av-categoria').textContent = CATEGORIAS[p.categorias[p.categoria]];

    const iguais = validas.find((c) => c.vale && c.autores.length > 1), caida = validas.find((c) => !c.vale);
    $('av-fala').textContent = !validas.length ? 'Oxe, dormiram no culto?'
      : caida ? `Essa não colou, ${juntar(caida.autores.slice(0, 2))}!`
        : iguais ? `Vixe! ${juntar(iguais.autores.slice(0, 2))} combinaram foi?`
          : validas.length > 1 ? 'Ninguém repetiu! Arretado!' : `Só ${validas[0].autores[0]} sabia essa!`;

    const porque = { branco: 'Deixou em branco', letra: `Não começa com ${p.letra}`, placa: 'Tá na placa, não vale' };
    $('cartas').replaceChildren(...cartas.slice().sort((a, b) => !!a.motivo - !!b.motivo).map((c) => {
      const li = document.createElement('li');
      if (!c.vale && c.motivo !== 'branco') li.className = 'caiu';
      peca(li, 'span', 'pontos', c.pontos);
      const meio = peca(li, 'div');
      peca(meio, 'strong', '', c.motivo === 'branco' ? 'Em branco' : c.resposta);
      peca(meio, 'small', '', juntar(c.autores) + (c.motivo && c.motivo !== 'branco' ? ': ' + porque[c.motivo].toLowerCase() : ''));
      if (c.contra) peca(meio, 'small', 'contra', `${c.contra} de ${c.eleitores} ${c.contra === 1 ? 'diz' : 'dizem'} que não vale`);
      if (c.motivo) return li;
      if (c.minha) { peca(li, 'span', 'sua', 'Sua'); return li; }
      const b = peca(li, 'button', '', c.votei ? 'Não vale' : 'Vale');
      b.type = 'button';
      b.setAttribute('aria-pressed', c.votei);
      b.setAttribute('aria-label', `${c.resposta}: seu voto é ${c.votei ? 'não vale' : 'vale'}. Toque para mudar.`);
      b.onclick = () => acao(b, async () => {
        await chamar('votar', { p_codigo: sala, p_rodada: p.rodada, p_categoria: p.categoria, p_chave: c.chave, p_contra: !c.votei });
        avisar();
        await atualizar();
      });
      return li;
    }));

    $('fechar-categoria').textContent = p.categoria < 7 ? 'Próxima categoria' : 'Ver o placar';
    $('fechar-categoria').onclick = (ev) => acao(ev.currentTarget, async () => {
      await chamar('fechar_categoria', { p_codigo: sala, p_rodada: p.rodada, p_categoria: p.categoria });
      avisar();
      await atualizar();
    });
    papeis(e, 'avaliacao', 'seguir');
    if (categoriaVista !== p.rodada + '/' + p.categoria) { categoriaVista = p.rodada + '/' + p.categoria; window.scrollTo(0, 0); }
    mostrar('avaliacao');
  }
  let categoriaVista = '';

  // ---------- Placar da parada ----------
  function desenharPlacar(e) {
    const p = e.partida, melhor = Math.max(...p.ranking.map((j) => j.parada));
    const craques = p.ranking.filter((j) => j.parada === melhor).map((j) => j.nome);
    $('placar-fala').textContent = melhor === 0 ? 'Vixe, ninguém pontuou!' : craques.length > 2 ? 'Eita, parada disputada!'
      : `Eita, ${juntar(craques)} ${craques.length > 1 ? 'fizeram' : 'fez'} ${melhor} nessa!`;
    $('placar-titulo').textContent = p.parada === 7 ? 'Jericó caiu! Pontos em dobro' : `Placar depois de ${p.lugar}`;
    $('placar').replaceChildren(...p.ranking.map((j) => linhaRanking(j, e.eu, true)));
    $('seguir').textContent = p.parada < 7 ? 'Próxima parada' : 'Ver o pódio';
    papeis(e, 'placar', 'seguir viagem');
    mostrar('placar');
  }

  function linhaRanking(j, eu, comParada) {
    const li = document.createElement('li');
    if (j.id === eu) li.className = 'eu';
    peca(li, 'span', 'pos', j.posicao + 'º');
    peca(li, 'span', 'nome', j.nome);
    if (comParada) peca(li, 'span', 'mais', '+' + j.parada);
    peca(li, 'span', 'total', j.total);
    return li;
  }

  // ---------- Pódio ----------
  function movimento(j) {
    if (!j.antes || j.antes === j.posicao) return '';
    const n = Math.abs(j.antes - j.posicao);
    return j.antes > j.posicao ? `Subiu ${n}` : `Caiu ${n}`;
  }

  function desenharPodio(ranking, eu, viagem, final) {
    const primeiros = ranking.filter((j) => j.posicao === 1), lider = ranking[0];
    $('podio-titulo').textContent = !lider || !lider.total ? 'Ninguém pontuou, oxe!'
      : primeiros.length > 1 ? (final ? `Deu empate: ${juntar(primeiros.map((j) => j.nome))}!` : 'Deu empate na frente!')
        : final ? `A coroa é de ${lider.nome}!`
          : lider.antes > 1 ? `${lider.nome} passou na frente!` : `${lider.nome} tá na frente!`;
    $('podio-aviso').textContent = final ? 'Viagem encerrada. Tira o print do pódio!' : viagem > 1 ? `Somando as ${viagem} viagens` : '';

    $('degraus').replaceChildren(...ranking.slice(0, 3).map((j, i) => {
      const li = document.createElement('li');
      li.className = 'd' + (i + 1);
      peca(li, 'b', '', j.posicao);
      li.append(j.nome);
      peca(li, 'span', '', j.total + ' pontos');
      if (movimento(j)) peca(li, 'span', '', movimento(j));
      return li;
    }));
    $('podio-resto').replaceChildren(...ranking.slice(3).map((j) => linhaRanking(j, eu, false)));

    const mais = Math.max(0, ...ranking.map((j) => j.chegueis)), ligeiros = ranking.filter((j) => j.chegueis === mais).map((j) => j.nome);
    $('ligeiro').textContent = mais && ligeiros.length < 3 ? `Ligeiro que só Asael: ${juntar(ligeiros)}, com ${mais} “Cheguei!”` : '';

    $('viagens').replaceChildren();
    if (viagem > 1) {
      const tabela = peca($('viagens'), 'table');
      peca(tabela, 'caption', '', 'Pontos em cada viagem');
      const topo = peca(peca(tabela, 'thead'), 'tr'), corpo = peca(tabela, 'tbody');
      peca(topo, 'th', '', 'Jogador');
      for (let v = 1; v <= viagem; v++) peca(topo, 'th', '', v + 'ª');
      peca(topo, 'th', '', 'Total');
      for (const j of ranking) {
        const tr = peca(corpo, 'tr');
        peca(tr, 'th', '', j.nome).scope = 'row';
        for (const pts of j.viagens) peca(tr, 'td', '', pts);
        peca(tr, 'td', '', j.total);
      }
    }
    $('podio-nova').hidden = !final;
    $('tela-podio').querySelector('.sair').hidden = final;
    mostrar('podio');
  }

  // Sala encerrada: este celular já sai dela, e o pódio fica na tela até a pessoa querer.
  function podioFinal(e) {
    largarSala();
    for (const b of $('tela-podio').querySelectorAll('.so-lider')) b.hidden = true;
    $('tela-podio').querySelector('.espera').textContent = '';
    desenharPodio(e.ranking, e.eu, e.viagem, true);
  }

  $('comecar').onclick = (ev) => acao(ev.target, async () => {
    const tempo = Number(document.querySelector('[name=tempo]:checked').value);
    await chamar('comecar_viagem', { p_codigo: sala, p_tempo: tempo, p_cabulosas: $('cabulosas').checked });
    avisar();
    await atualizar();
  });

  $('continuar').onclick = (ev) => acao(ev.target, async () => {
    await chamar('comecar_viagem', { p_codigo: sala, p_tempo: null, p_cabulosas: null });
    avisar();
    await atualizar();
  });

  $('voltar-sala').onclick = (ev) => acao(ev.target, async () => {
    await chamar('voltar_sala', { p_codigo: sala });
    avisar();
    await atualizar();
  });

  $('seguir').onclick = (ev) => acao(ev.target, async () => {
    if (!partida) return;
    await chamar('proxima_parada', { p_codigo: sala, p_rodada: partida.rodada });
    avisar();
    await atualizar();
  });

  // ---------- Ações ----------
  async function acao(botao, fazer) {
    botao.disabled = true;
    try { await fazer(); }
    catch (erro) { if (erro.codigo === 'SALA_ENCERRADA' && sala) telaFim('encerrada'); else faixa(erro.message); }
    finally { botao.disabled = false; }
  }

  async function tirar(j) {
    const aviso = j.conectado ? 'Essa pessoa não vai conseguir voltar pra esta sala.' : 'A pessoa caiu. Se quiser, ela pode entrar de novo.';
    if (!await confirmar(`Tirar ${j.nome}?`, aviso, 'Tirar')) return;
    try { await chamar('remover_jogador', { p_codigo: sala, p_jogador: j.id }); await avisar(); } catch (erro) { faixa(erro.message); }
    atualizar();
  }

  $('form-entrada').onsubmit = async (ev) => {
    ev.preventDefault();
    const nome = $('nome').value.trim().replace(/\s+/g, ' ');
    $('entrada-erro').textContent = '';
    if (!nome) { $('entrada-erro').textContent = ERROS.NOME_VAZIO; return; }
    $('botao-entrar').disabled = true;
    try {
      let codigo = convite;
      if (codigo) await chamar('entrar_sala', { p_codigo: codigo, p_nome: nome });
      else codigo = await chamar('criar_sala', { p_nome: nome });
      memoria.gravar('nome', nome);
      $('nome').blur();
      entrarNaSala(codigo);
      await atualizar();
      setTimeout(avisar, 800); // dá tempo do canal conectar
    } catch (erro) {
      if (erro.codigo === 'SALA_ENCERRADA') telaFim('encerrada');
      else if (erro.codigo === 'REMOVIDO') telaFim('removido');
      else $('entrada-erro').textContent = erro.message;
    } finally { $('botao-entrar').disabled = false; }
  };

  $('form-codigo').onsubmit = async (ev) => {
    ev.preventDefault();
    const codigo = $('codigo').value.trim();
    $('codigo-erro').textContent = '';
    try {
      const e = await chamar('estado_sala', { p_codigo: codigo });
      if (e.situacao === 'fora') { telaEntrada(codigo, e.total); $('nome').focus(); }
      else if (e.situacao === 'dentro') { entrarNaSala(codigo); desenhar(e); atualizar(); }
      else $('codigo-erro').textContent = e.situacao === 'removido' ? ERROS.REMOVIDO : ERROS.SALA_ENCERRADA;
    } catch (erro) { $('codigo-erro').textContent = erro.message; }
  };

  $('trocar-modo').onclick = () => telaEntrada();
  $('nova-sala').onclick = $('podio-nova').onclick = () => telaEntrada();

  $('compartilhar').onclick = async () => {
    const link = endereco(sala);
    if (navigator.share) {
      try { await navigator.share({ title: 'Corre, Idezin!', text: 'Bora jogar Corre, Idezin! Entra na minha sala:', url: link }); return; }
      catch (erro) { if (erro.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(link); faixa('Link copiado!'); }
    catch { faixa('Manda o código da sala: ' + sala); }
  };

  for (const b of document.querySelectorAll('.sair')) b.onclick = async (ev) => {
    if (!await confirmar('Sair da sala?', 'Os outros continuam jogando.', 'Sair')) return;
    acao(ev.target, async () => {
      await chamar('sair_sala', { p_codigo: sala });
      await avisar();
      largarSala();
      telaEntrada();
    });
  };

  for (const b of document.querySelectorAll('.encerrar')) b.onclick = async (ev) => {
    if (!await confirmar('Encerrar pra todo mundo?', 'Se já tem pontos, aparece o pódio final. Depois a sala fecha e começa tudo do zero.', 'Encerrar')) return;
    acao(ev.target, async () => {
      await chamar('encerrar_sala', { p_codigo: sala });
      await avisar();
      await atualizar(); // mostra o pódio final, ou a tela de fim se ninguém pontuou
    });
  };

  // Tela acesa: se o celular bloquear, a pessoa aparece como "Caiu".
  let trava = null;
  async function manterTelaAcesa() {
    try { const t = await navigator.wakeLock.request('screen'); if (sala) trava = t; else t.release(); } catch { /* nem todo celular permite */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && sala) { atualizar(); manterTelaAcesa(); }
  });
  window.addEventListener('online', atualizar);

  // ---------- Começo ----------
  async function iniciar() {
    const { SUPABASE_URL, SUPABASE_CHAVE } = window.CONFIG || {};
    if (!SUPABASE_URL || !SUPABASE_CHAVE) {
      document.querySelector('#tela-carregando p').textContent = 'Falta preencher o config.js com os dados do Supabase.';
      return;
    }
    banco = supabase.createClient(SUPABASE_URL, SUPABASE_CHAVE, { auth: { persistSession: false, autoRefreshToken: false } });

    const doLink = new URLSearchParams(location.search).get('sala');
    const codigo = /^\d{5}$/.test(doLink || '') ? doLink : memoria.ler('sala');
    if (!codigo) return telaEntrada();
    try {
      const e = await chamar('estado_sala', { p_codigo: codigo });
      if (e.situacao === 'dentro') { entrarNaSala(codigo); desenhar(e); atualizar(); }
      else if (e.situacao === 'fora') telaEntrada(codigo, e.total);
      else if (e.situacao === 'final') podioFinal(e);
      else telaFim(e.situacao);
    } catch {
      document.querySelector('#tela-carregando p').textContent = 'Sem conexão. Tentando de novo…';
      setTimeout(iniciar, 3000);
    }
  }
  iniciar();
})();
