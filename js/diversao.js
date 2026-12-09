import { node } from './vitrine.js';

const tokens = ['Batata', 'Açaí', 'Cacau', 'Limão', 'Coco', 'Milho'];
const memoryStart = document.querySelector('#memory-start');
const board = document.querySelector('#memory-board');
const memoryStatus = document.querySelector('#memory-status');
let hideCards;

memoryStart.addEventListener('click', () => {
  clearTimeout(hideCards);
  const cards = [...tokens, ...tokens];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  let first, pairs = 0, moves = 0, busy = false;
  memoryStart.textContent = 'Recomeçar';
  memoryStatus.textContent = 'Escolha a primeira carta.';
  board.replaceChildren();
  cards.forEach((value, index) => {
    const label = 'Carta ' + (index + 1);
    const card = node('button', '?');
    card.type = 'button';
    card.setAttribute('aria-label', label + ', virada para baixo');
    const turnOver = () => {
      card.textContent = '?';
      card.setAttribute('aria-label', label + ', virada para baixo');
    };
    card.addEventListener('click', () => {
      if (busy || first?.card === card) return;
      card.textContent = value;
      card.setAttribute('aria-label', label + ', ' + value);
      if (!first) { first = { card, value, turnOver }; return; }
      moves++;
      if (first.value === value) {
        first.card.disabled = card.disabled = true;
        first = null;
        pairs++;
        memoryStatus.textContent = pairs === tokens.length
          ? 'Você encontrou todos os pares em ' + moves + ' jogadas!'
          : 'Par encontrado. ' + pairs + ' de ' + tokens.length + ' pares.';
        const next = board.querySelector('button:not(:disabled)') || memoryStart;
        next.focus();
        return;
      }
      busy = true;
      memoryStatus.textContent = 'As cartas são diferentes. Tente outro par.';
      hideCards = setTimeout(() => {
        first.turnOver();
        turnOver();
        first = null;
        busy = false;
      }, 850);
    });
    board.append(card);
  });
  board.firstElementChild.focus();
});

const questions = [
  { question: 'Em qual região brasileira o açaí é tradicional?', options: ['Norte', 'Sul', 'Sudeste'], answer: 0 },
  { question: 'Qual ingrediente dá nome à batata recheada?', options: ['Milho', 'Batata', 'Mandioca'], answer: 1 },
  { question: 'Onde você acompanha o status da sua compra neste site?', options: ['Diversão', 'Cardápio', 'Pedidos'], answer: 2 },
];
const quizStart = document.querySelector('#quiz-start');
const quizQuestion = document.querySelector('#quiz-question');
const quizStatus = document.querySelector('#quiz-status');
quizStart.addEventListener('click', () => {
  let index = 0, points = 0;
  quizStatus.textContent = '';
  quizStart.textContent = 'Recomeçar';
  function nextQuestion() {
    quizQuestion.replaceChildren();
    const current = questions[index];
    if (!current) {
      quizStatus.textContent = 'Você acertou ' + points + ' de ' + questions.length + ' perguntas.';
      quizStart.focus();
      return;
    }
    quizQuestion.append(node('p', current.question));
    const options = node('div', '', 'quiz-options');
    current.options.forEach((label, option) => {
      const choice = node('button', label);
      choice.type = 'button';
      choice.addEventListener('click', () => {
        const correct = option === current.answer;
        if (correct) points++;
        quizStatus.textContent = correct ? 'Resposta certa!' : 'Resposta correta: ' + current.options[current.answer] + '.';
        options.querySelectorAll('button').forEach(button => { button.disabled = true; });
        const next = node('button', index + 1 === questions.length ? 'Ver resultado' : 'Próxima pergunta', 'vitrine-button');
        next.type = 'button';
        next.addEventListener('click', () => { index++; nextQuestion(); });
        quizQuestion.append(next);
        next.focus();
      });
      options.append(choice);
    });
    quizQuestion.append(options);
    options.firstElementChild.focus();
  }
  nextQuestion();
});
