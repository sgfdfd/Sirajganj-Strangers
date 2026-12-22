(function () {
  "strict";

  const config = window.SIRAJGANJ_CONFIG || {};
  const useSupabase = Boolean(config.SUPABASE_URL && config.SUPABASE_ANON_KEY && !config.DEMO_MODE);

  const els = {
    findButton: document.getElementById("findButton"),
    findButtonText: document.getElementById("findButtonText"),
    leaveButton: document.getElementById("leaveButton"),
    messageInput: document.getElementById("messageInput"),
    sendButton: document.getElementById("sendButton"),
    messages: document.getElementById("messages"),
    welcomeState: document.getElementById("welcomeState"),
    strangerName: document.getElementById("strangerName"),
    strangerStatus: document.getElementById("strangerStatus"),
    strangerAvatar: document.getElementById("strangerAvatar"),
    typingRow: document.getElementById("typingRow"),
    emojiButton: document.getElementById("emojiButton"),
    emojiMenu: document.getElementById("emojiMenu"),
    themeButton: document.getElementById("themeButton"),
    toast: document.getElementById("toast"),
    statusTitle: document.getElementById("statusTitle"),
    onlineCount: document.getElementById("onlineCount")
  };

  let connected = false;
  let searching = false;
  let roomId = null;
  let peerToken = null;
  let searchToken = sessionStorage.getItem("sirajganj-session") || crypto.randomUUID();
  let supabase = null;
  let realtimeChannel = null;
  let typingTimer = null;
  let heartbeatTimer = null;
  let demoChannel = null;
  let onlineCounter = 1;

  sessionStorage.setItem("sirajganj-session", searchToken);

  function toast(text) {
    els.toast.textContent = text;
    els.toast.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => els.toast.classList.remove("show"), 2200);
  }

  function setStatus(title) {
    els.statusTitle.textContent = title;
  }

  function setConnected(value) {
    connected = value;
    els.leaveButton.disabled = !value;
    els.messageInput.disabled = !value;
    els.sendButton.disabled = !value;
    els.strangerAvatar.classList.toggle("connected", value);
    els.strangerStatus.classList.toggle("connected", value);
  }

  function addSystemMessage(text) {
    const node = document.createElement("div");
    node.className = "system-message";
    node.textContent = text;
    els.messages.appendChild(node);
    scrollBottom();
  }

  function addMessage(text, mine) {
    if (!text || !text.trim()) return;
    const row = document.createElement("div");
    row.className = `message-row ${mine ? "me" : ""}`;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = text.trim().slice(0, 1000);
    row.appendChild(bubble);
    els.messages.appendChild(row);
    scrollBottom();
  }

  function scrollBottom() {
    requestAnimationFrame(() => {
      els.messages.scrollTop = els.messages.scrollHeight;
    });
  }

  function clearMessages() {
    els.messages.querySelectorAll(".message-row, .system-message").forEach(node => node.remove());
  }

  function disconnectNotice() {
    setConnected(false);
    roomId = null;
    peerToken = null;
    els.strangerName.textContent = "Anonymous Stranger";
    els.strangerStatus.innerHTML = "<i></i> Waiting to connect";
    els.typingRow.textContent = "";
    addSystemMessage("Stranger left the chat");
  }

  async function findStranger() {
    if (connected) {
      await leaveChat();
    }
    searching = true;
    els.findButton.classList.add("searching");
    els.findButtonText.textContent = "Searching...";
    els.welcomeState.classList.remove("hidden");
    els.strangerStatus.innerHTML = "<i></i> Searching for a stranger";
    setStatus("Searching...");
    clearMessages();

    if (useSupabase) {
      await matchWithSupabase();
    } else {
      matchInDemo();
    }
  }

  function matchInDemo() {
    if (demoChannel) demoChannel.close();
    roomId = "demo-" + searchToken.slice(0, 8);
    demoChannel = new BroadcastChannel("sirajganj-strangers");

    demoChannel.onmessage = event => {
      const data = event.data;
      if (!data || data.token === searchToken) return;
      if (data.type === "presence" && !connected && !data.matching) {
        demoChannel.postMessage({ type: "match-request", token: searchToken, peer: data.token });
      }
      if (data.type === "presence" && !connected && data.matching) {
        demoChannel.postMessage({ type: "match-request", token: searchToken, peer: data.token });
      }
      if (data.type === "match-request" && data.peer === searchToken) {
        roomId = "pair-" + [searchToken, data.token].sort().join("-");
        peerToken = data.token;
        demoChannel.postMessage({ type: "match-ready", token: searchToken, peer: peerToken, room: roomId });
        connectToRoom("Demo Stranger");
      }
      if (data.type === "match-ready" && data.peer === searchToken) {
        peerToken = data.token;
        roomId = data.room;
        connectToRoom("Demo Stranger");
      }
      if (data.room !== roomId) return;
      if (data.type === "message") addMessage(data.text, false);
      if (data.type === "typing") showTyping(data.typing);
      if (data.type === "leave") disconnectNotice();
    };

    demoChannel.postMessage({ type: "presence", token: searchToken, matching: searching });
    const searchTimer = setInterval(() => {
      if (!searching) { clearInterval(searchTimer); return; }
      demoChannel.postMessage({ type: "presence", token: searchToken, matching: true });
    }, 1200);
    setTimeout(() => {
      if (searching && !connected) {
        onlineCounter = Math.max(1, onlineCounter);
        els.onlineCount.textContent = onlineCounter;
      }
    }, 300);
  }

  function connectToRoom(name) {
    searching = false;
    els.findButton.classList.remove("searching");
    els.findButtonText.textContent = "New stranger";
    els.welcomeState.classList.add("hidden");
    els.strangerName.textContent = name;
    els.strangerStatus.innerHTML = "<i></i> Online now";
    setStatus("Connected");
    setConnected(true);
    clearMessages();
    addSystemMessage("You are connected with a stranger");
  }

  async function matchWithSupabase() {
    if (!supabase) supabase = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);

    try {
      const { data, error } = await supabase.rpc("join_stranger_queue", { p_token: searchToken });
      if (error) throw error;
      if (!data) {
        searching = false;
        setStatus("Demo fallback");
        els.findButtonText.textContent = "New stranger";
        els.findButton.classList.remove("searching");
        toast("Could not join queue");
        return;
      }

      const result = typeof data === "string" ? JSON.parse(data) : data;
      if (result.status === "matched") {
        peerToken = result.peer_token;
        roomId = result.room_id;
        subscribeToRoom();
      } else {
        pollMatch();
      }
    } catch (error) {
      console.error(error);
      toast("Connection unavailable");
      searching = false;
      els.findButton.classList.remove("searching");
      els.findButtonText.textContent = "New stranger";
      setStatus("Ready to connect");
    }
  }

  async function pollMatch() {
    if (!searching) return;
    try {
      const { data, error } = await supabase.rpc("check_stranger_match", { p_token: searchToken });
      if (error) throw error;
      const result = typeof data === "string" ? JSON.parse(data) : data;
      if (result && result.status === "matched") {
        searching = false;
        peerToken = result.peer_token;
        roomId = result.room_id;
        subscribeToRoom();
        return;
      }
    } catch (error) {
      console.error(error);
    }
    setTimeout(pollMatch, 900);
  }

  function subscribeToRoom() {
    if (realtimeChannel) supabase.removeChannel(realtimeChannel);
    realtimeChannel = supabase.channel(`stranger:${roomId}`, {
      config: { broadcast: { self: false } }
    });

    realtimeChannel
      .on("broadcast", { event: "message" }, payload => addMessage(payload.payload.text, false))
      .on("broadcast", { event: "typing" }, payload => showTyping(payload.payload.typing))
      .on("broadcast", { event: "leave" }, () => {
        disconnectNotice();
        leaveSupabaseQueue(false);
      })
      .subscribe(status => {
        if (status === "SUBSCRIBED") {
          connectToRoom("Anonymous Stranger");
          startHeartbeat();
        }
      });
  }

  function startHeartbeat() {
    clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      supabase.rpc("heartbeat_stranger", { p_token: searchToken }).catch(() => {});
    }, 15000);
  }

  async function leaveSupabaseQueue(notify) {
    if (notify && realtimeChannel) {
      await realtimeChannel.send({ type: "broadcast", event: "leave", payload: { token: searchToken } });
    }
    clearInterval(heartbeatTimer);
    if (realtimeChannel) await supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;

    if (useSupabase) {
      await supabase.rpc("leave_stranger_queue", { p_token: searchToken });
    }
  }

  async function leaveChat() {
    if (useSupabase) {
      await leaveSupabaseQueue(true);
      disconnectNotice();
    } else if (demoChannel) {
      demoChannel.postMessage({ type: "leave", token: searchToken, room: roomId });
      disconnectNotice();
    } else {
      disconnectNotice();
    }
  }

  function sendMessage() {
    if (!connected) return;
    const text = els.messageInput.value;
    if (!text.trim()) return;
    addMessage(text, true);
    els.messageInput.value = "";

    if (useSupabase && realtimeChannel) {
      realtimeChannel.send({ type: "broadcast", event: "message", payload: { text: text.trim() } });
    } else if (demoChannel) {
      demoChannel.postMessage({ type: "message", token: searchToken, room: roomId, text: text.trim() });
    }

    if (typingTimer) clearTimeout(typingTimer);
    sendTyping(false);
  }

  function sendTyping(typing) {
    if (!connected) return;
    if (useSupabase && realtimeChannel) {
      realtimeChannel.send({ type: "broadcast", event: "typing", payload: { typing } });
    } else if (demoChannel) {
      demoChannel.postMessage({ type: "typing", token: searchToken, room: roomId, typing });
    }
  }

  function showTyping(typing) {
    els.typingRow.innerHTML = typing
      ? 'Stranger is typing <span class="typing-dots"><i></i><i></i><i></i></span>'
      : "";
  }

  els.findButton.addEventListener("click", findStranger);
  els.leaveButton.addEventListener("click", leaveChat);
  els.sendButton.addEventListener("click", sendMessage);
  els.messageInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });
  els.messageInput.addEventListener("input", () => {
    sendTyping(true);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => sendTyping(false), 700);
  });
  els.emojiButton.addEventListener("click", () => els.emojiMenu.classList.toggle("open"));
  els.emojiMenu.addEventListener("click", event => {
    if (event.target.tagName === "BUTTON") {
      els.messageInput.value += event.target.textContent;
      els.messageInput.focus();
      els.emojiMenu.classList.remove("open");
    }
  });
  els.themeButton.addEventListener("click", () => {
    document.body.classList.toggle("dark");
    localStorage.setItem("sirajganj-theme", document.body.classList.contains("dark") ? "dark" : "light");
  });
  document.getElementById("brandButton").addEventListener("click", () => {
    if (connected) leaveChat();
  });
  window.addEventListener("beforeunload", () => {
    if (useSupabase) supabase?.rpc("leave_stranger_queue", { p_token: searchToken });
  });

  if (localStorage.getItem("sirajganj-theme") === "dark") document.body.classList.add("dark");
  els.onlineCount.textContent = useSupabase ? "—" : "1";
})();
