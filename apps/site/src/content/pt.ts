import type { Content } from "./types";

// Portuguese (Brazil), the way a colleague would say it.
export const content: Content = {
  meta: {
    title: "Recordem: notas de reunião sem bot",
    description: "O Recordem grava suas chamadas no Mac e escreve o resumo, os combinados e a transcrição com nomes. Nenhum bot entra. Código aberto, grátis para uma pessoa.",
    ogAlt: "Você conversa. O Recordem anota. Ao lado, as notas de uma reunião.",
    ogLine: "Sem bot na chamada. Código aberto. Grátis para uma pessoa.",
    jsonLd: "Gravador de reuniões para macOS: grava chamadas sem bot, transcreve no próprio Mac e escreve o resumo e os combinados. Código aberto, com API, linha de comando, servidor MCP e SDKs.",
    offer: "Grátis para uma pessoa e para quem usa o próprio servidor",
  },
  skip: "Ir para o conteúdo",
  home: "Recordem, início",
  nav: { label: "Principal", developers: "Desenvolvedores", pricing: "Preços" },
  openApp: "Abrir o app",

  headline: ["Você conversa.", "O Recordem anota."],
  lede: "O Recordem grava suas reuniões no Mac, sem bot na chamada. No fim você recebe o resumo, os combinados e a transcrição com o nome de quem falou. Dá pra buscar tudo depois, e seus agentes também conseguem.",
  seeMeeting: "Ver uma reunião",
  fine: "Grátis para uma pessoa. Código aberto. Apple Silicon, macOS 14.4 ou mais novo.",

  record: {
    title: "Na lista de participantes, só gente.",
    text: "Começou uma chamada no Google Meet, no Zoom ou no Webex, um cartão pergunta se você quer gravar. O Recordem escuta direto do seu Mac, sem colocar bot na sala, e para sozinho quando a chamada termina.",
    screen: "Uma chamada com quatro pessoas e o cartão do Recordem perguntando se quer gravar",
    clock: "13:15",
  },
  notes: {
    title: "Desligou, é só ler as notas.",
    text: "Elas trazem o que ficou decidido, quem faz o quê e os assuntos da conversa, na língua em que vocês falaram. Um cartão avisa quando estão prontas.",
    share: "Dá pra mandar por link, e quem recebe lê sem criar conta.",
    screen: "As notas de uma reunião: resumo, combinados e assuntos",
    example: {
      title: "Semanal de produto",
      when: "Quarta-feira, 16 de dezembro, 30 min",
      summary: "A configuração inicial cai de cinco passos para três. A Carla testa com dois clientes antes de liberar pra todo mundo.",
      actions: [
        { who: "Ana", what: "redesenhar o segundo passo até sexta" },
        { who: "Carla", what: "marcar com os dois clientes na semana que vem" },
      ],
      topics: [
        { title: "Configuração em três passos", points: ["A escolha da língua vai para os Ajustes", "O vídeo sai"] },
        { title: "Suporte no fim do ano", points: ["Bruno cobre o dia 24, Ana o dia 31"] },
      ],
    },
  },
  voices: {
    title: "Quem falou o quê, e em que minuto.",
    text: "A transcrição é feita no seu Mac, com nome e minuto. Clique na faixa e ouça aquele trecho de novo. Se o Recordem não souber de quem é uma voz, você mesmo dá o nome.",
    screen: "Uma faixa para cada pessoa da chamada, e o que cada uma disse",
  },
  agents: {
    title: "Pergunte ao seu agente o que ficou combinado.",
    text: "Conecte o Claude, o ChatGPT ou o Codex uma vez. Daí em diante eles buscam nas suas reuniões e respondem com o que foi dito. Se preferir, busque você mesmo, no navegador.",
    connect: "Conectar um agente",
    screen: "Um agente respondendo a uma pergunta com o que foi dito numa reunião",
    question: "O que a gente prometeu pros clientes do piloto?",
    searched: "O Recordem buscou nas suas reuniões",
    answer: "Que a exportação sai na terça na web e na quarta no app. A Carla vai avisar os clientes na terça à tarde.",
  },
  dictation: "O app do Mac também faz ditado: segure um atalho, fale, e o texto aparece onde está o cursor.",

  sample: {
    title: "Leia uma reunião inteira.",
    text: "Clique num nome pra ver só o que aquela pessoa disse. Clique num horário ou numa faixa pra ir até aquele momento.",
    madeUp: "As pessoas e a reunião são inventadas, e esta página não tem som. No Recordem, o mesmo clique toca a gravação.",
    goTo: "Ir para {time}",
    transcript: "Transcrição",
    meeting: {
      title: "Revisão do lançamento",
      when: "Quinta-feira, 17 de dezembro, 3 min",
      summary: "A exportação sai na terça na web e na quarta no app, porque ainda falta um teste.",
      actions: [
        { who: "Bruno", what: "escrever as notas da versão hoje à noite" },
        { who: "Carla", what: "avisar os clientes do piloto na terça à tarde" },
        { who: "Ana", what: "avisar até o meio-dia se algo atrasar" },
      ],
      topics: [
        { title: "Datas de lançamento", points: ["Web na terça, app na quarta", "O teste com arquivos muito grandes ainda não rodou no app"] },
        { title: "Clientes do piloto", points: ["Não precisam fazer nada", "Sem prometer horário"] },
        { title: "Notas da versão", points: ["Dizer quais são os formatos: PDF e CSV por enquanto"] },
      ],
    },
    lines: [
      "Bom, tá todo mundo aqui. Hoje é um assunto só: quando a exportação sai.",
      "Então a exportação sai na terça?",
      "Na terça na web. Na quarta no app, porque falta um teste.",
      "É o dos arquivos muito grandes. Na web passou hoje de manhã, com o maior relatório que a gente tem.",
      "E no app?",
      "Lá ainda não rodou. Preciso de mais um dia.",
      "Os clientes do piloto precisam fazer alguma coisa do lado deles?",
      "Não. Aparece um botão do lado do relatório e pronto.",
      "Que bom, porque dois deles me perguntaram disso semana passada.",
      "E o que a gente fala pra eles, terça ou quarta?",
      "Os dois. Web na terça, app na quarta. Só não vamos prometer horário.",
      "Eu aviso os clientes do piloto na terça à tarde.",
      "À tarde é melhor mesmo. A gente liga de manhã e acompanha umas duas horas antes.",
      "E quem escreve as notas da versão?",
      "Eu escrevo as notas da versão hoje à noite.",
      "Coloca os formatos de arquivo também. Sempre perguntam.",
      "Coloco. Por enquanto é PDF e CSV.",
      "Se algo atrasar, eu aviso até o meio-dia.",
      "Meio-dia de terça?",
      "De terça, isso. Se eu não falar nada, é porque saiu.",
      "Então eu espero dar meio-dia pra escrever pra eles.",
      "Fechou, então. Valeu, gente.",
      "Valeu. Até amanhã.",
    ],
  },

  build: {
    title: "Use suas reuniões no que você constrói.",
    text: "O app web, a linha de comando e o servidor MCP usam a mesma API, toda documentada. É essa que o seu código usa também.",
    samples: "Exemplos de código",
    parts: {
      api: "REST, com todas as rotas num arquivo OpenAPI",
      sdk: "TypeScript, um método tipado por rota",
      desktop: "Grave chamadas de dentro do seu app de Mac",
      cli: "Busque e leia reuniões no terminal",
      mcp: "Para qualquer agente que fale MCP",
      webhooks: "Seu backend fica sabendo quando uma gravação chega",
    },
    tabs: {
      backend: { label: "Seu backend", note: "Crie gravações com uma chave de API e receba a resposta por webhook." },
      desktop: { label: "Seu app de computador", note: "Grave as chamadas dos seus usuários com Electron ou Node. Sua chave de API não sai do backend." },
      agent: { label: "Seu agente", note: "Busque o que foi dito e decidido, de qualquer agente." },
    },
  },
  host: {
    title: "Rode no seu servidor",
    text: "Precisa de Postgres e Redis. O modelo que escreve as notas é você quem escolhe, local ou hospedado.",
    server: "Servidor",
    serverLicense: "AGPL-3.0",
    packages: "Gravador e SDKs",
    packagesLicense: "MIT, pode ir dentro do seu produto",
  },

  pricing: {
    title: "Grátis para uma pessoa.",
    text: "Use sozinho sem pagar nada, ou rode tudo no seu servidor.",
    solo: { name: "Individual", price: "R$ 0", text: "Para uma pessoa, pelo tempo que quiser.", points: ["O gravador para Mac", "O app web, com busca e notas", "A linha de comando e o servidor MCP"] },
    own: { name: "No seu servidor", price: "R$ 0", text: "Tudo, na sua própria máquina.", points: ["O servidor inteiro, de código aberto", "Gravações e transcrições ficam com você", "Notas escritas pelo modelo que você escolher"], button: "Ver no GitHub" },
  },

  foot: { label: "Rodapé", line: "Notas de reunião sem bot.", docs: "Documentação", license: "Licença" },
  suggest: { text: "O Recordem também está em português.", go: "Ver em português" },
};
