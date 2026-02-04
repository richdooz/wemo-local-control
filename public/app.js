/**
 * WeMo Local Control Server - Frontend Application
 * Vanilla JS, mobile-first, real-time device control
 */
(function() {
  'use strict';

  // Global error handler for debugging
  window.onerror = function(msg, url, line, col, error) {
    var errDiv = document.getElementById('js-error');
    if (!errDiv) {
      errDiv = document.createElement('div');
      errDiv.id = 'js-error';
      errDiv.style.cssText = 'position:fixed;top:0;left:0;right:0;background:red;color:white;padding:10px;z-index:9999;font-size:12px;';
      document.body.appendChild(errDiv);
    }
    errDiv.textContent = 'JS Error: ' + msg + ' at line ' + line;
    return false;
  };

  // Constants
  var STORAGE_KEY = 'wemo-devices';
  var MIN_TRANSITION = 300;
  var TAKING_LONGER = 5000;
  var HARD_TIMEOUT = 10000;
  var TOAST_SUCCESS = 2000;
  var TOAST_ERROR = 5000;
  var TOAST_INFO = 3000;
  var RECONNECT_BASE = 1000;
  var RECONNECT_MAX = 16000;
  var PING_INTERVAL = 30000;
  var MAX_TOASTS = 3;

  // State
  var ws = null;
  var reconnectAttempts = 0;
  var reconnectTimer = null;
  var pingTimer = null;
  var connected = false;
  var devices = {};
  var pending = {};

  // DOM
  var list = document.getElementById('device-list');
  var tpl = document.getElementById('device-template');
  var empty = document.getElementById('empty-state');
  var toasts = document.getElementById('toast-container');
  var discoverBtn = document.getElementById('refresh-btn');
  var banner = document.getElementById('connection-banner');

  // Utils
  function relTime(iso) {
    if (!iso) return 'Never';
    var d = Date.now() - new Date(iso).getTime();
    if (d < 0) return 'Just now';
    var s = Math.floor(d / 1000);
    if (s < 60) return s + 's ago';
    var m = Math.floor(s / 60);
    if (m < 60) return m + 'm ago';
    var h = Math.floor(m / 60);
    if (h < 24) return h + 'h ago';
    return Math.floor(h / 24) + 'd ago';
  }

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  function toMap(arr) {
    var m = {};
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].udn) m[arr[i].udn] = arr[i];
    }
    return m;
  }

  // Storage
  function loadCache() {
    try {
      var c = localStorage.getItem(STORAGE_KEY);
      if (c) {
        var p = JSON.parse(c);
        return Array.isArray(p) ? toMap(p) : p;
      }
    } catch (e) {}
    return {};
  }

  function saveCache() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(devices)); } catch (e) {}
  }

  // Toast
  function toast(msg, type) {
    type = type || 'info';
    var t = document.createElement('div');
    t.className = 'toast toast--' + type;
    t.innerHTML = '<span class="toast__message">' + esc(msg) + '</span><button class="toast__dismiss">&times;</button>';
    t.querySelector('.toast__dismiss').onclick = function() { removeToast(t); };
    toasts.appendChild(t);
    var all = toasts.querySelectorAll('.toast');
    if (all.length > MAX_TOASTS) removeToast(all[0]);
    var dur = type === 'success' ? TOAST_SUCCESS : type === 'error' ? TOAST_ERROR : TOAST_INFO;
    setTimeout(function() { removeToast(t); }, dur);
  }

  function removeToast(t) {
    if (!t || !t.parentNode) return;
    t.classList.add('fade-out');
    setTimeout(function() { if (t.parentNode) t.parentNode.removeChild(t); }, 200);
  }

  // Banner - type can be 'info', 'warning', or 'error'
  function showBanner(msg, type, countdown) {
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'connection-banner';
      banner.innerHTML = '<span class="banner__message"></span><span class="banner__countdown"></span>';
      document.body.insertBefore(banner, document.body.firstChild);
    }
    // Update banner type class
    banner.classList.remove('banner--info', 'banner--warning', 'banner--error');
    banner.classList.add('banner--' + (type || 'info'));
    var m = banner.querySelector('.banner__message');
    var c = banner.querySelector('.banner__countdown');
    if (m) m.textContent = msg;
    if (c) c.textContent = countdown !== undefined ? 'Reconnecting in ' + countdown + 's...' : '';
    banner.classList.remove('hidden');
  }

  function hideBanner() {
    if (banner) banner.classList.add('hidden');
  }

  function updateCountdown(s) {
    if (banner) {
      var c = banner.querySelector('.banner__countdown');
      if (c) c.textContent = 'Reconnecting in ' + s + 's...';
    }
  }

  // Server-Sent Events (SSE) - more reliable than WebSocket on iOS Safari
  var eventSource = null;
  var connectDebounce = null;

  function connect() {
    // Debounce rapid connect attempts
    if (connectDebounce) return;
    if (eventSource && eventSource.readyState !== 2) return; // Already connected or connecting
    connectDebounce = setTimeout(function() { connectDebounce = null; }, 100);

    console.log('[SSE] Connecting...');
    showBanner('Connecting...', 'info');

    try {
      eventSource = new EventSource('/events');
    } catch (e) {
      console.error('[SSE] Failed to create EventSource:', e);
      showBanner('Connection error: ' + e.message, 'error');
      schedule();
      return;
    }

    eventSource.onopen = onOpen;
    eventSource.onerror = onError;
    eventSource.onmessage = onMessage;
  }

  function onOpen() {
    console.log('[SSE] Connected!');
    connected = true;
    reconnectAttempts = 0;
    hideBanner();
    enableToggles();
  }

  function onError(e) {
    console.log('[SSE] Error or disconnected');
    connected = false;
    // EventSource auto-reconnects, but if we get repeated errors, fall back to polling
    reconnectAttempts++;
    if (reconnectAttempts >= 5) {
      console.log('[SSE] Too many failures, falling back to polling');
      if (eventSource) { eventSource.close(); eventSource = null; }
      showBanner('Using polling mode', 'warning');
      startPolling();
      return;
    }
    showBanner('Reconnecting...', 'info');
  }

  function onMessage(e) {
    var msg;
    try { msg = JSON.parse(e.data); } catch (err) { return; }
    switch (msg.type) {
      case 'sync': handleSync(msg); break;
      case 'state': handleState(msg); break;
      case 'status': handleStatus(msg); break;
      case 'discovered': handleDiscovered(msg); break;
    }
  }

  function handleSync(msg) {
    if (!msg.devices || !Array.isArray(msg.devices)) return;
    devices = toMap(msg.devices);
    saveCache();
    render();
  }

  function handleState(msg) {
    var d = devices[msg.udn];
    if (d) {
      d.state = msg.state;
      if (msg.timestamp) d.lastSeen = msg.timestamp;
      saveCache();
      updateCard(msg.udn);
    }
    complete(msg.udn, true, msg.state);
  }

  function handleStatus(msg) {
    var d = devices[msg.udn];
    if (d) {
      d.online = msg.online;
      if (msg.lastSeen) d.lastSeen = msg.lastSeen;
      saveCache();
      updateCard(msg.udn);
    }
  }

  function handleDiscovered(msg) {
    if (!msg.device || !msg.device.udn) return;
    var isNew = !devices[msg.device.udn];
    devices[msg.device.udn] = msg.device;
    saveCache();
    if (isNew) { toast('Discovered: ' + msg.device.name, 'info'); render(); }
    else updateCard(msg.device.udn);
  }

  // SSE doesn't need client-side ping - server sends keepalives

  // Polling fallback for when WebSocket doesn't work
  var pollTimer = null;
  var polling = false;

  function startPolling() {
    if (polling) return;
    polling = true;
    stopPolling();
    pollDevices();
    pollTimer = setInterval(pollDevices, 3000);
    enableToggles();
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    polling = false;
  }

  function pollDevices() {
    fetch('/api/devices')
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (data.devices) {
          devices = toMap(data.devices);
          saveCache();
          render();
        }
      })
      .catch(function(err) {
        console.error('[Poll] Error:', err);
      });
  }

  function schedule() {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    var delay = Math.min(RECONNECT_BASE * Math.pow(2, reconnectAttempts), RECONNECT_MAX);
    reconnectAttempts++;
    var rem = Math.ceil(delay / 1000);
    // Only show error after several failed attempts
    var type = reconnectAttempts >= 3 ? 'error' : 'info';
    showBanner('Connection lost', type, rem);
    var iv = setInterval(function() {
      rem--;
      if (rem > 0) updateCountdown(rem);
      else clearInterval(iv);
    }, 1000);
    reconnectTimer = setTimeout(function() {
      clearInterval(iv);
      showBanner('Reconnecting...', 'info');
      connect();
    }, delay);
  }

  // Render
  function render() {
    var cards = list.querySelectorAll('.device-card');
    for (var i = 0; i < cards.length; i++) cards[i].remove();
    var arr = Object.keys(devices).map(function(k) { return devices[k]; });
    if (empty) empty.classList.toggle('hidden', arr.length > 0);
    arr.sort(function(a, b) { return (a.name || '').localeCompare(b.name || ''); });
    for (var j = 0; j < arr.length; j++) list.appendChild(createCard(arr[j]));
  }

  function createCard(dev) {
    var clone = tpl.content.cloneNode(true);
    var card = clone.querySelector('.device-card');
    card.dataset.udn = dev.udn;
    fillCard(card, dev);
    card.addEventListener('click', function(e) {
      if (!e.target.closest('.toggle-btn')) toggle(dev.udn);
    });
    var btn = card.querySelector('.toggle-btn');
    if (btn) btn.addEventListener('click', function(e) { e.stopPropagation(); toggle(dev.udn); });
    return card;
  }

  function updateCard(udn) {
    var d = devices[udn];
    if (!d) return;
    var card = list.querySelector('[data-udn="' + CSS.escape(udn) + '"]');
    if (!card) { render(); return; }
    if (pending[udn]) return;
    fillCard(card, d);
  }

  function fillCard(card, dev) {
    var name = card.querySelector('.device-card__name');
    var ind = card.querySelector('.status-indicator');
    var txt = card.querySelector('.device-card__status-text');
    var resp = card.querySelector('.device-card__response-time');
    var btn = card.querySelector('.toggle-btn');
    var icon = card.querySelector('.toggle__icon');

    if (name) name.textContent = dev.name || 'Unknown Device';
    card.classList.toggle('device-card--offline', !dev.online);
    card.classList.toggle('device-card--loading', dev.state === null);

    if (ind) {
      ind.classList.remove('status-indicator--online', 'status-indicator--offline', 'status-indicator--connecting');
      ind.classList.add(dev.state === null ? 'status-indicator--connecting' : dev.online ? 'status-indicator--online' : 'status-indicator--offline');
    }

    if (txt) {
      txt.textContent = (dev.online ? 'Online' : 'Offline') + ' \xB7 ' + relTime(dev.lastSeen);
    }

    if (resp) {
      if (dev.lastResponseMs != null) { resp.textContent = dev.lastResponseMs + 'ms'; resp.classList.remove('hidden'); }
      else { resp.textContent = ''; resp.classList.add('hidden'); }
    }

    if (btn && !pending[dev.udn]) {
      btn.classList.remove('toggle--on', 'toggle--off', 'toggle--loading', 'toggle--transitioning', 'toggle--error');
      if (dev.state === null) { btn.classList.add('toggle--loading'); if (icon) icon.textContent = '...'; }
      else if (dev.state === 1) { btn.classList.add('toggle--on'); if (icon) icon.textContent = '\u2600'; }
      else { btn.classList.add('toggle--off'); if (icon) icon.textContent = '\u25CB'; }
      btn.classList.toggle('toggle--disabled', !connected);
    }
  }

  function disableToggles() {
    var btns = list.querySelectorAll('.toggle-btn');
    for (var i = 0; i < btns.length; i++) btns[i].classList.add('toggle--disabled');
  }

  function enableToggles() {
    var btns = list.querySelectorAll('.toggle-btn');
    for (var i = 0; i < btns.length; i++) btns[i].classList.remove('toggle--disabled');
  }

  // Control
  function toggle(udn) {
    var dev = devices[udn];
    if (!dev || (!connected && !polling) || pending[udn] || dev.state === null) {
      if (!connected && !polling) toast('Not connected to server', 'error');
      return;
    }
    var cur = dev.state;
    var tgt = cur === 1 ? 0 : 1;
    startTransition(udn, cur, tgt);
    if (polling) {
      // Use HTTP API in polling mode
      fetch('/api/devices/' + encodeURIComponent(udn) + '/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: tgt })
      })
        .then(function(r) { return r.json(); })
        .then(function(data) {
          complete(udn, data.success !== false, data.state !== undefined ? data.state : tgt);
          pollDevices();
        })
        .catch(function(err) {
          complete(udn, false, cur, err.message);
        });
    } else {
      sendCmd(udn, tgt);
    }
  }

  function startTransition(udn, cur, tgt) {
    var card = list.querySelector('[data-udn="' + CSS.escape(udn) + '"]');
    if (!card) return;
    var btn = card.querySelector('.toggle-btn');
    if (!btn) return;

    pending[udn] = { start: Date.now(), cur: cur, tgt: tgt, longer: null, hard: null };
    btn.classList.remove('toggle--on', 'toggle--off', 'toggle--loading', 'toggle--error');
    btn.classList.add('toggle--transitioning');
    var ci = cur === 1 ? '\u2600' : '\u25CB';
    var ti = tgt === 1 ? '\u2600' : '\u25CB';
    btn.innerHTML = '<div class="toggle__transition-content"><span class="toggle__icon--current">' + ci + '</span><span class="toggle__arrow">\u2192</span><span class="toggle__icon--target">' + ti + '</span></div>';

    pending[udn].longer = setTimeout(function() { toast('Taking longer than usual...', 'info'); }, TAKING_LONGER);
    pending[udn].hard = setTimeout(function() { complete(udn, false, cur, 'Command timed out'); }, HARD_TIMEOUT);
  }

  function complete(udn, ok, state, err) {
    var p = pending[udn];
    if (!p) return;
    if (p.longer) clearTimeout(p.longer);
    if (p.hard) clearTimeout(p.hard);
    var elapsed = Date.now() - p.start;
    var wait = Math.max(0, MIN_TRANSITION - elapsed);

    setTimeout(function() {
      delete pending[udn];
      var card = list.querySelector('[data-udn="' + CSS.escape(udn) + '"]');
      if (!card) return;
      var btn = card.querySelector('.toggle-btn');
      if (!btn) return;
      btn.classList.remove('toggle--transitioning', 'toggle--error');
      btn.innerHTML = '<span class="toggle__icon"></span>';
      if (ok) {
        if (devices[udn]) { devices[udn].state = state; saveCache(); }
        fillCard(card, devices[udn]);
        toast(devices[udn].name + ' turned ' + (state === 1 ? 'ON' : 'OFF'), 'success');
      } else {
        btn.classList.add('toggle--error');
        if (devices[udn]) devices[udn].state = p.cur;
        fillCard(card, devices[udn]);
        toast(err || 'Failed to control device', 'error');
        setTimeout(function() { btn.classList.remove('toggle--error'); }, 400);
      }
    }, wait);
  }

  function sendCmd(udn, state) {
    fetch('/api/devices/' + encodeURIComponent(udn) + '/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: state })
    }).then(function(r) { return r.json(); }).then(function(res) {
      if (res.success) {
        if (devices[udn] && res.responseMs != null) devices[udn].lastResponseMs = res.responseMs;
        complete(udn, true, res.state);
      } else {
        complete(udn, false, devices[udn] ? devices[udn].state : 0, res.error || 'Command failed');
      }
    }).catch(function() {
      complete(udn, false, devices[udn] ? devices[udn].state : 0, 'Network error');
    });
  }

  function discover() {
    if (!connected) { toast('Not connected to server', 'error'); return; }
    if (discoverBtn) { discoverBtn.disabled = true; discoverBtn.innerHTML = discoverBtn.innerHTML.replace('Refresh', 'Discovering...'); }
    fetch('/api/discover', { method: 'POST' }).then(function(r) { return r.json(); }).then(function(res) {
      if (res.success) toast('Discovery started', 'info');
      else toast(res.error || 'Discovery failed', 'error');
    }).catch(function() {
      toast('Failed to start discovery', 'error');
    }).finally(function() {
      if (discoverBtn) { discoverBtn.disabled = false; discoverBtn.innerHTML = discoverBtn.innerHTML.replace('Discovering...', 'Refresh'); }
    });
  }

  // Periodic update
  setInterval(function() {
    var els = list.querySelectorAll('.device-card__status-text');
    for (var i = 0; i < els.length; i++) {
      var card = els[i].closest('.device-card');
      if (card && card.dataset.udn) {
        var d = devices[card.dataset.udn];
        if (d && d.lastSeen) els[i].textContent = (d.online ? 'Online' : 'Offline') + ' \xB7 ' + relTime(d.lastSeen);
      }
    }
  }, 10000);

  // Handle visibility changes (iOS standalone mode, tab switching)
  function handleVisibilityChange() {
    if (!initComplete) return;
    if (document.visibilityState === 'visible') {
      console.log('[App] Page became visible, checking connection...');
      // If not connected, reconnect
      if (!eventSource || eventSource.readyState === 2) {
        console.log('[App] Reconnecting after visibility change');
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectAttempts = 0;  // Reset backoff
        connect();
      }
    } else {
      console.log('[App] Page hidden');
    }
  }

  // Handle page show (for iOS back/forward cache)
  // iOS Safari has broken WebSocket behavior after bfcache restore
  // The only reliable fix is to force a full page reload
  function handlePageShow(e) {
    if (e.persisted) {
      console.log('[App] Page restored from bfcache, forcing reload...');
      window.location.reload();
    }
  }

  // Init
  var initComplete = false;
  function init() {
    devices = loadCache();
    if (Object.keys(devices).length > 0) {
      for (var k in devices) devices[k].state = null;
      render();
    } else if (empty) {
      empty.classList.remove('hidden');
      empty.querySelector('p').textContent = 'Discovering devices...';
    }
    // Show connecting state initially
    showBanner('Connecting to server...', 'info');
    // Only connect if page is visible (avoid iOS prerender issues)
    if (document.visibilityState === 'visible') {
      setTimeout(connect, 300);
    } else {
      showBanner('Waiting for page to become visible...', 'info');
      document.addEventListener('visibilitychange', function onVisible() {
        if (document.visibilityState === 'visible') {
          document.removeEventListener('visibilitychange', onVisible);
          setTimeout(connect, 300);
        }
      });
    }
    if (discoverBtn) discoverBtn.addEventListener('click', discover);

    // Register pageshow handler immediately for bfcache reload
    window.addEventListener('pageshow', handlePageShow);

    // Delay registering visibility handler to avoid interference with initial connect
    setTimeout(function() {
      initComplete = true;
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }, 500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
