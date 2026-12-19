const $ = s => document.querySelector(s);
const messagesEl = $('#messages'), welcome = $('#welcome'), promptEl = $('#prompt'), form = $('#chatForm');

let mode = 'chat', busy = false;
let conversations = JSON.parse(localStorage.getItem('arean_chats') || '[]');
let current = [], currentTitle = 'New chat';

const modeNames = {
  chat:'AI Chat', learn:'Learning Assistant', code:'Coding Assistant',
  math:'Math Solver', write:'Writing Assistant'
};

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  }[c]));
}

function formatText(s) {
  return escapeHtml(s)
    .replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

function addMessage(role, text) {
  const row = document.createElement('div');
  row.className = `message ${role}`;
  const avatar = role === 'assistant' ? '<div class="msg-avatar">✦</div>' : '';
  row.innerHTML = `${avatar}<div class="bubble">${formatText(text)}</div>`;

  if (role === 'assistant') {
    const copy = document.createElement('button');
    copy.textContent = 'Copy';
    copy.className = 'copy-answer';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast('Answer copied!');
      } catch {
        toast('Copy not supported by this browser.');
      }
    };
    row.appendChild(copy);
  }

  messagesEl.appendChild(row);
  row.scrollIntoView({block:'end', behavior:'smooth'});
  return row;
}

function saveAll() {
  localStorage.setItem('arean_chats', JSON.stringify(conversations));
}

function renderHistory() {
  const el = $('#history');
  el.innerHTML = '';

  if (!conversations.length) {
    el.innerHTML = '<div class="empty-history">Your conversations appear here.</div>';
    return;
  }

  conversations.slice().reverse().forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'history-item';
    b.textContent = c.title;
    b.onclick = () => loadConversation(conversations.length - 1 - i);
    el.appendChild(b);
  });
}

function saveConversation() {
  if (!current.length) return;

  const item = {
    id: current.id,
    title: currentTitle,
    messages: current
  };

  const index = conversations.findIndex(c => c.id === current.id);
  if (index >= 0) conversations[index] = item;
  else conversations.push(item);

  if (conversations.length > 50) conversations.shift();
  saveAll();
  renderHistory();
}

function loadConversation(i) {
  const c = conversations[i];
  if (!c) return;

  current = c.messages;
  current.id = c.id;
  currentTitle = c.title;
  messagesEl.innerHTML = '';
  welcome.style.display = 'none';

  current.forEach(m => addMessage(m.role, m.content));
  $('#sidebar').classList.remove('open');
}

function setMode(next) {
  mode = next;
  document.querySelectorAll('.mode').forEach(b =>
    b.classList.toggle('active', b.dataset.mode === mode)
  );

  $('#topMode').textContent = modeNames[mode];
  $('#welcomeText').textContent = ({
    chat:'I’m AREANLEHVAH AI. What would you like to explore today?',
    learn:'Let’s learn something new, one clear step at a time.',
    code:'Share code or an error. I’ll help you understand and fix it.',
    math:'Share a maths problem and we’ll work through it step by step.',
    write:'Let’s write, improve, or translate something together.'
  })[mode];

  $('#sidebar').classList.remove('open');
}

document.querySelectorAll('.mode').forEach(b =>
  b.addEventListener('click', () => setMode(b.dataset.mode))
);

document.querySelectorAll('.suggestions button').forEach(b => {
  b.addEventListener('click', () => {
    promptEl.value = b.dataset.prompt;
    promptEl.focus();
    promptEl.dispatchEvent(new Event('input'));
  });
});

$('#newChat').onclick = () => {
  saveConversation();
  current = [];
  current.id = crypto.randomUUID();
  currentTitle = 'New chat';
  messagesEl.innerHTML = '';
  welcome.style.display = 'block';
  promptEl.value = '';
  setMode('chat');
};

$('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');
$('#themeBtn').onclick = () => document.body.classList.toggle('light');

$('#settingsBtn').onclick = async () => {
  $('#settingsDialog').showModal();
  try {
    const r = await fetch('/api/status');
    const s = await r.json();
    $('#apiStatus').textContent = s.configured
      ? `Connected · configured model: ${s.model}`
      : 'Not connected · Check your server configuration.';
  } catch {
    $('#apiStatus').textContent = 'Could not check server status.';
  }
};

// Voice input
const voiceBtn = document.createElement('button');
voiceBtn.type = 'button';
voiceBtn.className = 'voice-btn';
voiceBtn.textContent = '🎙';
voiceBtn.title = 'Voice input';
$('#composer')?.appendChild(voiceBtn);

if (!$('#composer')) {
  $('.composer-bottom').prepend(voiceBtn);
}

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

voiceBtn.onclick = () => {
  if (!SpeechRecognition) {
    toast('Voice input is not supported in this browser.');
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = 'en-IN';
  recognition.interimResults = false;

  voiceBtn.textContent = '🔴';
  recognition.onresult = e => {
    promptEl.value += (promptEl.value ? ' ' : '') + e.results[0][0].transcript;
    promptEl.dispatchEvent(new Event('input'));
  };
  recognition.onerror = () => toast('Voice input could not start.');
  recognition.onend = () => voiceBtn.textContent = '🎙';
  recognition.start();
};

promptEl.addEventListener('input', () => {
  promptEl.style.height = 'auto';
  promptEl.style.height = Math.min(promptEl.scrollHeight, 160) + 'px';
});

form.addEventListener('submit', async e => {
  e.preventDefault();

  const text = promptEl.value.trim();
  if (!text || busy) return;

  if (!current.id) current.id = crypto.randomUUID();
  if (!current.length) currentTitle = text.slice(0, 38);

  welcome.style.display = 'none';
  promptEl.value = '';
  promptEl.style.height = 'auto';

  current.push({role:'user', content:text});
  addMessage('user', text);
  saveConversation();

  busy = true;
  $('#sendBtn').disabled = true;

  const typing = document.createElement('div');
  typing.className = 'typing';
  typing.textContent = 'AREANLEHVAH AI is thinking…';
  messagesEl.appendChild(typing);

  try {
    const response = await fetch('/api/chat', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        messages:current.map(m => ({role:m.role, content:m.content})),
        mode
      })
    });

    const data = await response.json();
    typing.remove();

    if (!response.ok) throw new Error(data.error || 'Something went wrong.');

    current.push({role:'assistant', content:data.reply});
    addMessage('assistant', data.reply);
    saveConversation();
  } catch (err) {
    typing.remove();
    addMessage('assistant', `I couldn’t complete that request. ${err.message}`);
    toast(err.message);
  } finally {
    busy = false;
    $('#sendBtn').disabled = false;
    promptEl.focus();
  }
});

current.id = crypto.randomUUID();
renderHistory();
