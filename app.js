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
    welcomeTitle: document.getElementById("welcomeTitle"),
    welcomeHint: document.getElementById("welcomeHint"),
    strangerName: document.getElementById("strangerName"),
    strangerStatus: document.getElementById("strangerStatus"),
    strangerAvatar: document.getElementById("strangerAvatar"),
    typingRow: document.getElementById("typingRow"),
    emojiButton: document.getElementById("emojiButton"),
    emojiMenu: document.getElementById("emojiMenu"),
    themeButton: document.getElementById("themeButton"),
    toast: document.getElementById("toast"),
    statusTitle: document.getElementById("statusTitle"),
    onlineCount: document.getElementById("onlineCount"),
    mobileOnlineCount: document.getElementById("mobileOnlineCount"),
    chatForm: document.getElementById("chatForm")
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
  let roomConnectTimer = null;
  const outgoingMessageStatuses = new Map();
  const pendingSeenReceipts = new Set();
  let demoChannel = null;
  let presenceChannel = null;
  let demoPresence = new Map();
  let onlineCounter = 1;
  let presenceTimer = null;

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

  function setSearchAnimation(active) {
    els.welcomeState.classList.toggle("searching", active);
    els.welcomeState.setAttribute("aria-busy", String(active));
    els.welcomeTitle.textContent = active ? "খুঁজছি..." : "কাকে দেখব আজ?";
    els.welcomeHint.innerHTML = active
      ? "আপনার জন্য একজন সঙ্গী খোঁজা হচ্ছে"
      : "নতুন কারও সঙ্গে কথা বলতে<br/>নিচের বাটনে চাপ দিন";
  }

  function setOnlineCount(count) {
    const safeCount = Math.max(1, Number(count) || 1);
    els.onlineCount.textContent = safeCount.toLocaleString();
    els.mobileOnlineCount.textContent = safeCount.toLocaleString();
  }

  function startSupabasePresence() {
    if (!supabase) supabase = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
    if (presenceChannel) return;

    presenceChannel = supabase.channel("sirajganj-online", {
      config: { presence: { key: searchToken } }
    });
    document.addEventListener("visibilitychange", flushSeenReceipts);
    window.addEventListener("focus", flushSeenReceipts);

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        setOnlineCount(Object.keys(presenceChannel.presenceState()).length);
      })
      .on("presence", { event: "join" }, () => {
        setOnlineCount(Object.keys(presenceChannel.presenceState()).length);
      })
      .on("presence", { event: "leave" }, () => {
        setOnlineCount(Object.keys(presenceChannel.presenceState()).length);
      })
      .subscribe(async status => {
        if (status === "SUBSCRIBED") {
          await presenceChannel.track({ token: searchToken, active_at: Date.now() });
        }
      });
  }

  function startDemoPresence() {
    if (!demoChannel) demoChannel = new BroadcastChannel("sirajganj-strangers");
    const broadcastPresence = () => {
      demoChannel.postMessage({ type: "presence", token: searchToken, matching: searching });
      demoPresence.set(searchToken, Date.now());
      setOnlineCount(demoPresence.size);
    };
    broadcastPresence();
    clearInterval(presenceTimer);
    presenceTimer = setInterval(broadcastPresence, 3000);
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

  function addMessage(text, mine, messageId, status) {
    if (!text || !text.trim()) return;
    const row = document.createElement("div");
    row.className = `message-row ${mine ? "me" : ""}`;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    const messageText = document.createElement("span");
    messageText.className = "message-text";
    messageText.textContent = text.trim().slice(0, 1000);
    bubble.appendChild(messageText);

    if (mine && messageId) {
      const messageStatus = document.createElement("span");
      messageStatus.className = "message-status";
      messageStatus.textContent = status || "Sending";
      messageStatus.dataset.status = messageStatus.textContent;
      bubble.appendChild(messageStatus);
      outgoingMessageStatuses.set(messageId, messageStatus);
    }

    row.appendChild(bubble);
    els.messages.appendChild(row);
    scrollBottom();
  }

  function updateOutgoingMessageStatus(messageId, status) {
    const statusNode = outgoingMessageStatuses.get(messageId);
    if (!statusNode) return;
    if (statusNode.dataset.status === "Seen" && status !== "Seen") return;
    statusNode.textContent = status;
    statusNode.dataset.status = status;
  }

  function receiveMessage(payload) {
    if (!payload || typeof payload.text !== "string") return;
    addMessage(payload.text, false);
    if (!payload.messageId) return;

    if (document.visibilityState === "visible" && document.hasFocus()) {
      sendSeenReceipt(payload.messageId);
    } else {
      pendingSeenReceipts.add(payload.messageId);
    }
  }

  async function sendSeenReceipt(messageId) {
    if (!useSupabase && demoChannel && connected) {
      demoChannel.postMessage({
        type: "seen",
        token: searchToken,
        room: roomId,
        messageId
      });
      pendingSeenReceipts.delete(messageId);
      return;
    }

    const channel = realtimeChannel;
    if (!connected || !channel) {
      pendingSeenReceipts.add(messageId);
      return;
    }

    try {
      const result = await channel.send({
        type: "broadcast",
        event: "seen",
        payload: { messageId }
      });
      if (result === "ok") {
        pendingSeenReceipts.delete(messageId);
      } else {
        pendingSeenReceipts.add(messageId);
        console.warn("Could not send message read receipt:", result);
      }
    } catch (error) {
      pendingSeenReceipts.add(messageId);
      console.error("Could not send message read receipt:", error);
    }
  }

  function flushSeenReceipts() {
    if (document.visibilityState !== "visible" || !document.hasFocus()) return;
    pendingSeenReceipts.forEach(sendSeenReceipt);
  }

  function scrollBottom() {
    requestAnimationFrame(() => {
      els.messages.scrollTop = els.messages.scrollHeight;
    });
  }

  function clearMessages() {
    els.messages.querySelectorAll(".message-row, .system-message").forEach(node => node.remove());
    outgoingMessageStatuses.clear();
    pendingSeenReceipts.clear();
  }

  function disconnectNotice() {
    setConnected(false);
    setSearchAnimation(false);
    roomId = null;
    peerToken = null;
    els.strangerName.textContent = "Anonymous Stranger";
    els.strangerStatus.innerHTML = "<i></i> Waiting to connect";
    els.typingRow.textContent = "";
    addSystemMessage("Stranger left the chat");
  }

  async function findStranger() {
    if (searching) return;
    if (connected) {
      await leaveChat();
    }
    searching = true;
    els.findButton.classList.add("searching");
    els.findButtonText.textContent = "Searching...";
    els.welcomeState.classList.remove("hidden");
    setSearchAnimation(true);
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
      if (data.type === "presence") {
        demoPresence.set(data.token, Date.now());
        demoPresence.forEach((time, token) => {
          if (Date.now() - time > 8000) demoPresence.delete(token);
        });
        setOnlineCount(demoPresence.size + 1);
      }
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
      if (data.type === "message") receiveMessage(data);
      if (data.type === "seen") updateOutgoingMessageStatus(data.messageId, "Seen");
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
    setSearchAnimation(false);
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
    startHeartbeat();

    try {
      const { data, error } = await supabase.rpc("join_stranger_queue", { p_token: searchToken });
      if (error) throw error;
      if (!data) {
        searching = false;
        clearInterval(heartbeatTimer);
        setSearchAnimation(false);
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
      clearInterval(heartbeatTimer);
      setSearchAnimation(false);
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
    const channel = supabase.channel(`stranger:${roomId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: searchToken }
      }
    });
    realtimeChannel = channel;

    const confirmPeerPresence = () => {
      if (realtimeChannel !== channel || connected) return;
      if (Object.keys(channel.presenceState()).length < 2) return;
      clearTimeout(roomConnectTimer);
      connectToRoom("Anonymous Stranger");
      startHeartbeat();
    };

    channel
      .on("broadcast", { event: "message" }, payload => receiveMessage(payload.payload))
      .on("broadcast", { event: "seen" }, payload => {
        updateOutgoingMessageStatus(payload.payload.messageId, "Seen");
      })
      .on("broadcast", { event: "typing" }, payload => showTyping(payload.payload.typing))
      .on("broadcast", { event: "leave" }, () => {
        disconnectNotice();
        leaveSupabaseQueue(false);
      })
      .on("presence", { event: "sync" }, confirmPeerPresence)
      .on("presence", { event: "join" }, confirmPeerPresence)
      .subscribe(status => {
        if (realtimeChannel !== channel) return;
        if (status === "SUBSCRIBED") {
          channel.track({ token: searchToken, active_at: Date.now() })
            .then(confirmPeerPresence)
            .catch(error => {
              console.error("Could not announce chat presence:", error);
              failRoomConnection(channel);
            });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          failRoomConnection(channel);
        }
      });

    clearTimeout(roomConnectTimer);
    roomConnectTimer = setTimeout(() => failRoomConnection(channel), 15000);
  }

  async function failRoomConnection(channel) {
    if (realtimeChannel !== channel) return;
    clearTimeout(roomConnectTimer);
    roomConnectTimer = null;
    realtimeChannel = null;
    searching = false;
    clearInterval(heartbeatTimer);
    await supabase.removeChannel(channel);
    await supabase.rpc("leave_stranger_queue", { p_token: searchToken });
    roomId = null;
    peerToken = null;
    setConnected(false);
    setSearchAnimation(false);
    els.findButton.classList.remove("searching");
    els.findButtonText.textContent = "New stranger";
    els.strangerName.textContent = "Anonymous Stranger";
    els.strangerStatus.innerHTML = "<i></i> Stranger unavailable — try again";
    setStatus("Could not connect");
    addSystemMessage("Stranger is unavailable. Tap New stranger to try again.");
    toast("Could not connect. Please try again.");
  }

  function startHeartbeat() {
    clearInterval(heartbeatTimer);
    const heartbeat = async () => {
      try {
        const { error } = await supabase.rpc("heartbeat_stranger", { p_token: searchToken });
        if (error) throw error;
      } catch (error) {
        console.error("Could not refresh matchmaking heartbeat:", error);
      }
    };
    heartbeat();
    heartbeatTimer = setInterval(heartbeat, 15000);
  }

  async function leaveSupabaseQueue(notify) {
    clearTimeout(roomConnectTimer);
    roomConnectTimer = null;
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

  async function sendMessage() {
    if (!connected) return;
    const text = els.messageInput.value;
    if (!text.trim()) return;
    const messageId = crypto.randomUUID();
    const trimmedText = text.trim().slice(0, 1000);
    addMessage(trimmedText, true, messageId, "Sending");
    els.messageInput.value = "";
    els.sendButton.disabled = true;

    try {
      if (useSupabase && realtimeChannel) {
        const result = await realtimeChannel.send({
          type: "broadcast",
          event: "message",
          payload: { messageId, text: trimmedText }
        });
        if (result !== "ok") throw new Error(`Realtime send returned ${result}`);
      } else if (demoChannel) {
        demoChannel.postMessage({
          type: "message",
          token: searchToken,
          room: roomId,
          messageId,
          text: trimmedText
        });
      } else {
        throw new Error("Chat channel is unavailable");
      }
      updateOutgoingMessageStatus(messageId, "Sent");
    } catch (error) {
      console.error("Could not send message:", error);
      updateOutgoingMessageStatus(messageId, "Failed");
        toast("Message could not be sent");
    }

    if (typingTimer) clearTimeout(typingTimer);
    sendTyping(false);
    requestAnimationFrame(() => {
      els.sendButton.disabled = !connected;
    });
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
    els.typingRow.replaceChildren();
    els.typingRow.classList.toggle("visible", Boolean(typing));
    if (!typing) return;

    const label = document.createElement("span");
    label.className = "typing-label";
    label.textContent = "Typing";

    const dots = document.createElement("span");
    dots.className = "typing-dots";
    dots.setAttribute("aria-hidden", "true");
    for (let index = 0; index < 3; index += 1) {
      dots.appendChild(document.createElement("i"));
    }

    els.typingRow.append(label, dots);
  }

  els.findButton.addEventListener("click", findStranger);
  els.leaveButton.addEventListener("click", leaveChat);
  els.chatForm.addEventListener("submit", event => {
    event.preventDefault();
    sendMessage();
  });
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
    if (useSupabase) {
      presenceChannel?.untrack();
      supabase?.rpc("leave_stranger_queue", { p_token: searchToken });
    }
  });

  if (localStorage.getItem("sirajganj-theme") === "dark") document.body.classList.add("dark");
  if (useSupabase) {
    startSupabasePresence();
  } else {
    startDemoPresence();
  }
})();
