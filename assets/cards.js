(() => {
  const key = 'derver.collectible.blue-study.v1';
  const stages = ['start', 'signed', 'claimed', 'queued'];
  let stage = 'start';
  try {
    const saved = localStorage.getItem(key);
    if (stages.includes(saved)) stage = saved;
  } catch { /* Private browsing can limit storage. */ }

  const get = id => document.getElementById(id);
  const heading = document.querySelector('h1');
  const form = get('address');
  const action = get('action');
  let screen;
  const copy = {
    start: ['Claim your card', 'Add Blue Study to your collection and request the printed edition.', 'Continue with demo account'],
    signed: ['Blue Study', 'Signed in as the demo collector.', 'Add to my collection'],
    claimed: ['My collection', 'Blue Study · Edition 01', 'Request printed card'],
    address: ['Mailing address', 'Use a fictional address for this demo.', 'Review address'],
    review: ['Confirm mailing', '', 'Confirm demo mailing'],
    queued: ['My collection', 'Blue Study · Edition 01\nMailing request received in this demo.', '']
  };

  function show(next, focus = true) {
    screen = next;
    const [title, message, label] = copy[next];
    heading.textContent = title;
    get('detail').textContent = next === 'review' ? Array.from(new FormData(form).values()).join('\n') : message;
    action.textContent = label;
    action.hidden = !label;
    form.hidden = next !== 'address';
    get('edit').hidden = next !== 'review';
    get('collection').hidden = !['claimed', 'queued'].includes(stage) || next === stage;
    if (focus) heading.focus();
  }
  function save(next) {
    stage = next;
    try { localStorage.setItem(key, next); } catch { /* Keep session usable in memory. */ }
    show(next);
  }
  action.addEventListener('click', () => {
    if (screen === 'start') save('signed');
    else if (screen === 'signed') save('claimed');
    else if (screen === 'claimed') show('address');
    else if (screen === 'address') form.requestSubmit();
    else if (screen === 'review') save('queued');
  });
  form.addEventListener('submit', event => { event.preventDefault(); show('review'); });
  get('edit').addEventListener('click', () => show('address'));
  get('collection').addEventListener('click', () => show(stage));
  show(stage, false);
})();
