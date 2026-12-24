// The app's half of the bridge, played by the test bench (dev/harness.html):
// the same window.Sowaka the app gives the page, answered by the bench.
(function () {
  var M = window.__MOCK, host = null, waiting = [];
  function withHost(run) { if (host) run(host); else waiting.push(run); }
  window.addEventListener('mock-host', function () { host = window.__host; waiting.splice(0).forEach(function (run) { run(host); }); });
  function fail(e) { var error = new Error((e && e.message) || 'Something went wrong'); if (e && e.status) error.status = e.status; return error; }
  var speechTimer = null, said = '';
  var S = {
    native: true, platform: 'ios', mock: true,
    reduceMotion: M.reduceMotion, textScale: M.textScale, user: M.user, apiBase: M.apiBase,
    insets: M.insets, route: M.route, params: M.params, sheet: M.sheet, today: M.today,
    api: function (method, path, body) { return new Promise(function (resolve, reject) { withHost(function (h) { h.api(method, path, body).then(resolve, function (e) { reject(fail(e)); }); }); }); },
    open: function (route, params, options) { return new Promise(function (resolve) { withHost(function (h) { h.open(route, params || {}, !!(options && options.sheet)).then(resolve); }); }); },
    close: function (result) { withHost(function (h) { h.close(result); }); },
    guardBack: function (on) { withHost(function (h) { h.guardBack(!!on); }); },
    listenStart: function () {
      var words = String(M.speech || '').split(' '), i = 0;
      said = '';
      clearInterval(speechTimer);
      speechTimer = setInterval(function () {
        if (i < words.length) said = words.slice(0, ++i).join(' ');
        window.onSowakaGrow && window.onSowakaGrow({ kind: 'speech', words: said, level: .3 + .5 * Math.abs(Math.sin(i)), status: 'listening' });
      }, 220);
      return Promise.resolve({ ok: true });
    },
    listenStop: function () { clearInterval(speechTimer); return Promise.resolve({ words: said }); },
    listenCancel: function () { clearInterval(speechTimer); },
    ready: function () { withHost(function (h) { h.ready(); }); },
    statusBar: function () {}, sound: function () {}, haptic: function () {}, copy: function () {},
    toast: function (text) { withHost(function (h) { h.log('toast', text); }); },
    growVersion: 2,
    can: ['api', 'open', 'sheet', 'dialog', 'listen', 'sound', 'haptic', 'toast', 'copy', 'store', 'destination', 'url', 'files', 'go', 'native'],
    openDestination: function (data) { withHost(function (h) { h.log('openDestination', JSON.stringify(data || {})); }); window.__openedNative = (window.__openedNative || []).concat([{ name: 'destination', data: data || {} }]); },
    openUrl: function (url) { withHost(function (h) { h.log('openUrl', url); }); window.__openedNative = (window.__openedNative || []).concat([{ name: 'url', data: { url: url } }]); },
    useNative: function () { withHost(function (h) { h.log('useNative'); }); window.__askedNative = true; },
    store: {
      get: function (key) { var v = null; try { v = JSON.parse(sessionStorage.getItem('grow.' + key)); } catch (e) {} return Promise.resolve(v); },
      set: function (key, value) { try { if (value == null) sessionStorage.removeItem('grow.' + key); else sessionStorage.setItem('grow.' + key, JSON.stringify(value)); } catch (e) {} return Promise.resolve({ ok: true }); },
    },
    openNative: function (name, data) { withHost(function (h) { h.log('openNative', name, JSON.stringify(data || {})); }); window.__openedNative = (window.__openedNative || []).concat([{ name: name, data: data }]); },
  };
  window.Sowaka = S;
  // The app fires this once the bridge is in; the page's scripts are not read yet, so it waits a turn.
  document.addEventListener('DOMContentLoaded', function () { window.dispatchEvent(new CustomEvent('sowaka-ready')); });
})();
