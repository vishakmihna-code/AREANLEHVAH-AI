const $ = (selector) => document.querySelector(selector);

const messagesEl = $("#messages");
const welcome = $("#welcome");
const input = $("#messageInput");
const sendButton = $("#sendButton");

let mode = "chat";
let conversations = JSON.parse(localStorage.getItem("areanlehChats") || "[]");
let currentId = localStorage.getItem("areanlehCurrentChat") || null;
let attachedFile = null;
let imageMode = false;

let cloudSyncReady = false;
let cloudSyncTimer = null;
let cloudSyncBusy = false;
let cloudRevision = 0;
let cloudLoadedFor = null;

function saveChats() {
  const active = currentChat();
  if (active) active.updatedAt = new Date().toISOString();

  conversations = conversations.slice(0, 50);
  localStorage.setItem("areanlehChats", JSON.stringify(conversations));
  cloudRevision++;

  if (cloudSyncReady) {
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = setTimeout(syncCloudHistory, 1200);
  }
}

async function syncCloudHistory() {
  if (!cloudSyncReady || cloudSyncBusy) return;
  cloudSyncBusy = true;
  const revision = cloudRevision;

  try {
    const response = await fetch("/api/conversations/sync", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ conversations: conversations.slice(0, 50) })
    });
    if (!response.ok) {
      if (response.status === 401) cloudSyncReady = false;
      throw new Error("Cloud sync failed (" + response.status + ")");
    }
  } catch (error) {
    console.error("Cloud sync:", error.message);
  } finally {
    cloudSyncBusy = false;
    if (cloudSyncReady && cloudRevision !== revision) {
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = setTimeout(syncCloudHistory, 1200);
    }
  }
}

async function loadCloudHistory(userId) {
  const owner = localStorage.getItem("areanlehCloudOwner");

  if (owner && owner !== String(userId)) {
    conversations = [];
    currentId = null;
    localStorage.setItem("areanlehChats", "[]");
    localStorage.removeItem("areanlehCurrentChat");
  }

  const response = await fetch("/api/conversations", {
    credentials: "same-origin",
    headers: { "Accept": "application/json" }
  });
  if (!response.ok) throw new Error("Could not load cloud history.");

  const data = await response.json();
  const merged = new Map();

  for (const chat of conversations) merged.set(chat.id, chat);

  for (const remote of data.conversations || []) {
    const local = merged.get(remote.id);
    const remoteTime = Date.parse(remote.updatedAt || 0) || 0;
    const localTime = Date.parse(local?.updatedAt || 0) || 0;
    if (!local || remoteTime >= localTime) merged.set(remote.id, remote);
  }

  conversations = [...merged.values()]
    .sort((a, b) =>
      (Date.parse(b.updatedAt || 0) || 0) -
      (Date.parse(a.updatedAt || 0) || 0)
    ).slice(0, 50);

  localStorage.setItem("areanlehChats", JSON.stringify(conversations));
  localStorage.setItem("areanlehCloudOwner", String(userId));
  renderHistory();

  if (currentId && currentChat()) {
    loadChat(currentId);
  } else if (conversations.length) {
    currentId = conversations[0].id;
    localStorage.setItem("areanlehCurrentChat", currentId);
    loadChat(currentId);
  }

  cloudSyncReady = true;
  saveChats();
}

function currentChat() {
  return conversations.find(c => c.id === currentId);
}

function newChat() {
  $("#sidebar").classList.remove("open");

  currentId = crypto.randomUUID();
  localStorage.setItem("areanlehCurrentChat", currentId);

  conversations.unshift({
    id: currentId,
    title: "New chat",
    messages: []
  });

  messagesEl.innerHTML = "";
  welcome.style.display = "block";
  saveChats();
  renderHistory();
}

function renderHistory() {
  $("#history").innerHTML = "";

  conversations.forEach(chat => {
    const button = document.createElement("button");
    button.textContent = "◦ " + chat.title;
    button.onclick = () => loadChat(chat.id);
    $("#history").appendChild(button);
  });
}

function loadChat(id) {
  currentId = id;
  localStorage.setItem("areanlehCurrentChat", id);

  const chat = currentChat();
  if (!chat) return;

  messagesEl.innerHTML = "";
  welcome.style.display = chat.messages.length ? "none" : "block";

  chat.messages.forEach(m => addMessage(m.role, m.content, false));

  $("#sidebar").classList.remove("open");
}

function addMessage(role, content, save = true) {
  welcome.style.display = "none";

  const wrapper = document.createElement("div");
  wrapper.className = `message ${role}`;

  const bubble = document.createElement("div");
  bubble.className = "message-bubble";
  if (role === "assistant" && window.marked && window.DOMPurify) {
    const html = window.marked.parse(content, { gfm: true, breaks: true });
    bubble.innerHTML = window.DOMPurify.sanitize(html);

    bubble.querySelectorAll("a").forEach(a => {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    });

    bubble.querySelectorAll("pre").forEach(pre => {
      const code = pre.querySelector("code");
      if (!code) return;
      const copyCode = document.createElement("button");
      copyCode.className = "code-copy";
      copyCode.textContent = "Copy code";
      copyCode.onclick = async () => {
        await navigator.clipboard.writeText(code.innerText);
        copyCode.textContent = "Copied!";
        setTimeout(() => copyCode.textContent = "Copy code", 1500);
      };
      pre.appendChild(copyCode);
    });
  } else {
    bubble.textContent = content;
  }

  wrapper.appendChild(bubble);

  if (role === "assistant") {
    const actions = document.createElement("div");
    actions.className = "message-actions";

    const copy = document.createElement("button");
    copy.textContent = "Copy";
    copy.onclick = () => navigator.clipboard.writeText(content);

    actions.appendChild(copy);
    wrapper.appendChild(actions);
  }

  messagesEl.appendChild(wrapper);
  $("#chatArea").scrollTop = $("#chatArea").scrollHeight;

  if (save && currentChat()) {
    currentChat().messages.push({ role, content });
    saveChats();
  }
}

async function sendMessage(customText) {
  const text = (customText || input.value).trim();
  if (!text && !attachedFile) return;

  if (!currentId || !currentChat()) newChat();

  let displayText = text;
  let imageData = null;
  let mimeType = null;

  if (attachedFile) {
    const file = attachedFile;
    displayText += "\n[Attached file: " + file.name + "]";

    if (file.type.startsWith("image/")) {
      if (file.size > 10 * 1024 * 1024) {
        alert("Image must be smaller than 10 MB.");
        return;
      }

      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      imageData = dataUrl.split(",")[1];
      mimeType = file.type;

    } else if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      try {
        const formData = new FormData();
        formData.append("file", file);

        const uploadResponse = await fetch("/api/analyze-file", {
          method: "POST",
          body: formData
        });

        const uploadData = await uploadResponse.json();

        if (!uploadResponse.ok) {
          throw new Error(uploadData.error || "PDF reading failed.");
        }

        displayText += "\n\n[PDF CONTENT]\n" + uploadData.text;

        if (uploadData.truncated) {
          displayText += "\n[Note: PDF text was shortened to fit the processing limit.]";
        }
      } catch (error) {
        alert("Could not read PDF: " + error.message);
        return;
      }
    } else {
      alert("Only images and PDF files are supported.");
      return;
    }
  }

  if (imageMode && !imageData) {
    displayText = "[IMAGE CREATION REQUEST] " + displayText;
  }

  addMessage("user", displayText);
  input.value = "";

  if (currentChat().messages.length === 1) {
    currentChat().title = text.slice(0, 35) || "New chat";
    renderHistory();
  }

  const history = currentChat().messages.map(m => ({
    role: m.role,
    content: m.content
  }));

  const loading = document.createElement("div");
  loading.className = "message assistant";
  loading.innerHTML = '<div class="message-bubble">Thinking...</div>';
  messagesEl.appendChild(loading);

  sendButton.disabled = true;

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history, mode, imageData, mimeType })
    });

    const data = await response.json();
    loading.remove();

    if (!response.ok) throw new Error(data.error || "Request failed");

    addMessage("assistant", data.reply);
  } catch (error) {
    loading.remove();
    addMessage("assistant", "Sorry, something went wrong: " + error.message);
  } finally {
    sendButton.disabled = false;
    attachedFile = null;
    $("#fileInput").value = "";
    $("#documentInput").value = "";
    imageMode = false;
    $("#imageButton").classList.remove("active");
    input.placeholder = "Message AREANLEHVAH AI...";
  }
}

sendButton.addEventListener("click", () => sendMessage());

input.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

$("#newChat").onclick = newChat;

document.querySelectorAll(".mode").forEach(button => {
  button.onclick = () => {
    document.querySelector(".mode.active")?.classList.remove("active");
    button.classList.add("active");
    mode = button.dataset.mode;
    $("#sidebar").classList.remove("open");
  };
});

document.querySelectorAll(".suggestion").forEach(button => {
  button.onclick = () => sendMessage(button.dataset.prompt);
});

$("#mobileMenu").onclick = () => {
  $("#sidebar").classList.toggle("open");
};

const savedTheme = localStorage.getItem("areanlevah-theme");
if (savedTheme === "light") document.body.classList.add("light");

$("#themeToggle").onclick = () => {
  const isLight = document.body.classList.toggle("light");
  localStorage.setItem("areanlevah-theme", isLight ? "light" : "dark");
  $("#themeToggle").textContent = isLight ? "☀️" : "◐";
};

$("#themeToggle").textContent =
  document.body.classList.contains("light") ? "☀️" : "◐";

$("#settingsButton").onclick = async () => {
  $("#settingsDialog").classList.add("open");
  $("#apiStatus").textContent = "Checking connection...";

  try {
    const response = await fetch("/api/status");
    const data = await response.json();

    $("#apiStatus").textContent =
      data.configured ? `Connected • ${data.model}` : "API key missing";
  } catch {
    $("#apiStatus").textContent = "Server unavailable";
  }
};

$("#closeSettings").onclick = () => {
  $("#settingsDialog").classList.remove("open");
};

// Account management
async function refreshAccount() {
  const info = $("#accountInfo");
  const forms = $("#authForms");
  const logout = $("#logoutButton");

  try {
    const response = await fetch("/api/auth/me", {
      credentials: "same-origin",
      headers: { "Accept": "application/json" }
    });
    const data = await response.json();

    if (!response.ok) throw new Error(data.error || "Could not check account.");

    if (data.user) {
      info.textContent = "Logged in as " +
        (data.user.username || data.user.email) +
        " • " + (data.user.plan || "free").toUpperCase() + " plan";
      forms.style.display = "none";
      logout.style.display = "block";

      if (cloudLoadedFor !== String(data.user.id)) {
        cloudSyncReady = false;
        try {
          await loadCloudHistory(data.user.id);
          cloudLoadedFor = String(data.user.id);
        } catch (error) {
          authMessage("Cloud history: " + error.message, true);
        }
      }
    } else {
      cloudSyncReady = false;
      cloudLoadedFor = null;
      info.textContent = "You are using Guest mode.";
      forms.style.display = "block";
      logout.style.display = "none";
    }
  } catch {
    info.textContent = "Could not check account. Please try again.";
  }
}

function authMessage(message, isError = false) {
  const el = $("#authMessage");
  el.textContent = message;
  el.style.color = isError ? "#ff7777" : "var(--muted)";
}

$("#settingsButton").addEventListener("click", refreshAccount);

$("#showLogin").onclick = () => {
  $("#loginForm").style.display = "block";
  $("#signupForm").style.display = "none";
  authMessage("");
};

$("#showSignup").onclick = () => {
  $("#loginForm").style.display = "none";
  $("#signupForm").style.display = "block";
  authMessage("");
};

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#loginForm button[type='submit']");
  button.disabled = true;
  authMessage("Signing in...");

  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        email: $("#loginEmail").value,
        password: $("#loginPassword").value
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Login failed.");

    $("#loginPassword").value = "";
    authMessage("Login successful.");
    await refreshAccount();
  } catch (error) {
    authMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#signupForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#signupForm button[type='submit']");
  button.disabled = true;
  authMessage("Creating your account...");

  try {
    const response = await fetch("/api/auth/register", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        username: $("#signupUsername").value,
        email: $("#signupEmail").value,
        password: $("#signupPassword").value
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Signup failed.");

    $("#signupPassword").value = "";
    authMessage("Account created successfully.");
    await refreshAccount();
  } catch (error) {
    authMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#logoutButton").onclick = async () => {
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Accept": "application/json" }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Logout failed.");
    cloudSyncReady = false;
    cloudLoadedFor = null;
    clearTimeout(cloudSyncTimer);
    authMessage("Logged out.");
    await refreshAccount();
  } catch (error) {
    authMessage(error.message, true);
  }
};

$("#imageButton").onclick = () => {
  imageMode = !imageMode;
  $("#imageButton").classList.toggle("active", imageMode);

  input.placeholder = imageMode
    ? "Describe the image you want to create..."
    : "Message AREANLEHVAH AI...";
};

const attachmentMenu = $("#attachmentMenu");

$("#attachButton").onclick = event => {
  event.stopPropagation();
  attachmentMenu.classList.toggle("show");
};

$("#photosOption").onclick = () => {
  attachmentMenu.classList.remove("show");
  $("#fileInput").click();
};

$("#documentsOption").onclick = () => {
  attachmentMenu.classList.remove("show");
  $("#documentInput").click();
};

document.addEventListener("click", event => {
  if (!attachmentMenu.contains(event.target) && event.target !== $("#attachButton")) {
    attachmentMenu.classList.remove("show");
  }
});

function handleAttachment(event) {
  const file = event.target.files[0] || null;

  if (event.target.id === "documentInput" && file &&
      !(/\.pdf$/i.test(file.name) || file.type === "application/pdf")) {
    alert("Only PDF files are supported.");
    event.target.value = "";
    attachedFile = null;
    return;
  }

  attachedFile = file;
  if (attachedFile) input.placeholder = "Attached: " + attachedFile.name;
}

$("#fileInput").onchange = handleAttachment;
$("#documentInput").onchange = handleAttachment;

const SpeechRecognition =
  window.SpeechRecognition || window.webkitSpeechRecognition;

if (SpeechRecognition) {
  const recognition = new SpeechRecognition();
  recognition.lang = "en-IN";
  recognition.interimResults = false;

  $("#voiceButton").onclick = () => recognition.start();

  recognition.onresult = event => {
    input.value += event.results[0][0].transcript;
  };
} else {
  $("#voiceButton").onclick = () =>
    alert("Voice input is not supported in this browser.");
}

renderHistory();

if (currentId && conversations.some(c => c.id === currentId)) {
  loadChat(currentId);
} else if (conversations.length) {
  loadChat(conversations[0].id);
} else {
  newChat();
}

document.querySelector("#brandHome").onclick = () => {
  if (currentId && currentChat()) {
    loadChat(currentId);
  } else {
    newChat();
  }
};

document.querySelector("#brandHome").onkeydown = e => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    document.querySelector("#brandHome").click();
  }
};

$("#mobileMenu").onclick = () => {
  const isOpen = $("#sidebar").classList.toggle("open");
  document.body.classList.toggle("sidebar-open", isOpen);
};

document.addEventListener("click", (e) => {
  const sidebar = $("#sidebar");
  if (
    sidebar.classList.contains("open") &&
    !sidebar.contains(e.target) &&
    !$("#mobileMenu").contains(e.target)
  ) {
    sidebar.classList.remove("open");
    document.body.classList.remove("sidebar-open");
  }
});


const personalities = [
 {name:"Friend",emoji:"💙",tags:["Supportive","Positive","Caring"],description:"Your friendly companion, always ready to listen and help."},
 {name:"Mentor",emoji:"🧠",tags:["Wise","Patient","Helpful"],description:"Learn new things with clear guidance and practical advice."},
 {name:"Creative",emoji:"🎨",tags:["Imaginative","Original","Inspiring"],description:"Explore fresh ideas and turn imagination into reality."},
 {name:"Commander",emoji:"🔥",tags:["Direct","Focused","Strategic"],description:"Stay focused, take action and achieve your goals."}
];

let selectedPersonality = 0;

function showPersonality(index) {
 selectedPersonality = (index + 4) % 4;
 const p = personalities[selectedPersonality];
 $("#personalityEmoji").textContent = p.emoji;
 $("#personalityName").textContent = p.name;
 $("#personalityDescription").textContent = p.description;
 $("#personalityTags").innerHTML = p.tags.map(t=>`<span>${t}</span>`).join("");
 document.querySelectorAll(".dot").forEach((d,i)=>d.classList.toggle("active",i===selectedPersonality));
}

document.querySelectorAll(".dot").forEach(d=>{
 d.addEventListener("click",()=>showPersonality(Number(d.dataset.index)));
});

let touchStartX = 0;
const personalityCard = document.querySelector(".personality-card");
personalityCard.addEventListener("touchstart",e=>touchStartX=e.changedTouches[0].screenX,{passive:true});
personalityCard.addEventListener("touchend",e=>{
 const diff=e.changedTouches[0].screenX-touchStartX;
 if(Math.abs(diff)>45) showPersonality(selectedPersonality+(diff<0?1:-1));
},{passive:true});

$("#getStarted").onclick = ()=>{
 localStorage.setItem("areanlehPersonality",personalities[selectedPersonality].name);
 $("#personalityScreen").style.display="none";
 $("#chatApp").style.display="flex";
};

if(false){
 $("#personalityScreen").style.display="flex";
 $("#chatApp").style.display="none";
} else {
 $("#personalityScreen").style.display="none";
 $("#chatApp").style.display="flex";
}

showPersonality(Number(localStorage.getItem("areanlehPersonalityIndex")||0));

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js")
      .then(() => console.log("AREANLEHVAH AI PWA ready"))
      .catch(err => console.error("PWA registration failed:", err));
  });
}
