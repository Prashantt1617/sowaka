/* Runs a Design Component page (the .dc.html a design canvas exports) outside the canvas.
   The markup sits in <template id="dc-template">; this walks it on every render and hands
   Preact the result, so {{holes}}, <sc-for> and <sc-if> behave as they do in the design. */
(function () {
  'use strict';
  var P = window.preact, h = P.h, Fragment = P.Fragment;
  /* A second markup for phones may ride along; the one that fits the screen is drawn. */
  var desk = document.getElementById('dc-template').content;
  var mobEl = document.getElementById('dc-template-mobile');
  var mq = mobEl && window.matchMedia ? window.matchMedia('(max-width: ' + mobEl.getAttribute('data-max-width') + 'px)') : null;
  function tpl() { return mq && mq.matches ? mobEl.content : desk; }
  var WHOLE = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/;
  var PART = /\{\{\s*([^{}]+?)\s*\}\}/g;
  /* boolean attributes: present with no value means ON (Preact would otherwise set the property to "" = off) */
  var BOOL = { required: 1, disabled: 1, selected: 1, multiple: 1, readonly: 1, open: 1, hidden: 1, autofocus: 1,
    controls: 1, playsinline: 1, autoplay: 1, muted: 1, loop: 1, novalidate: 1, inert: 1, reversed: 1, default: 1, allowfullscreen: 1 };
  var ids = new WeakMap(), nextId = 1;
  function idOf(node) { var i = ids.get(node); if (!i) { i = nextId++; ids.set(node, i); } return i; }

  /* A hole is a dotted lookup into renderVals() (plus loop variables), never an expression. */
  function get(expr, scope) {
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    if (expr !== '' && !isNaN(expr)) return Number(expr);
    var parts = expr.split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function fill(str, scope) {
    return str.replace(PART, function (_, e) { var v = get(e, scope); return v == null || v === true || v === false ? '' : String(v); });
  }
  function holeOf(raw) { var m = WHOLE.exec(raw || ''); return m ? m[1] : ''; }

  function propsOf(el, scope) {
    var props = { key: idOf(el) }, tag = el.localName, list = el.attributes;
    for (var i = 0; i < list.length; i++) {
      var name = list[i].name, raw = list[i].value, lower = name.toLowerCase();
      if (lower.indexOf('hint-') === 0) continue;
      var m = WHOLE.exec(raw);
      var val = m ? get(m[1], scope) : (raw.indexOf('{{') >= 0 ? fill(raw, scope) : raw);
      if (lower.slice(0, 2) === 'on') {
        if (typeof val !== 'function') continue;
        var ev = lower.slice(2);
        /* the design's onChange means "as the value changes", which in the DOM is the input event */
        if (ev === 'change' && (tag === 'input' || tag === 'textarea')) ev = 'input';
        props['on' + ev.charAt(0).toUpperCase() + ev.slice(1)] = val;
        continue;
      }
      /* a ticked box in the markup is a starting state: the visitor's own change must survive re-renders */
      if (lower === 'checked' && !m) { props.defaultChecked = true; continue; }
      if (BOOL[lower] && raw === '') { props[name] = true; continue; }
      if (lower.indexOf('aria-') === 0 && typeof val === 'boolean') val = String(val);
      props[name] = val;
    }
    return props;
  }

  function walk(nodes, scope) {
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType === 3) {
        var t = n.nodeValue;
        if (!/\S/.test(t)) { out.push(' '); continue; }
        out.push(t.indexOf('{{') >= 0 ? fill(t, scope) : t);
      } else if (n.nodeType === 1) {
        var tag = n.localName;
        if (tag === 'sc-if') {
          if (get(holeOf(n.getAttribute('value')), scope)) out.push(h(Fragment, { key: idOf(n) }, walk(n.childNodes, scope)));
        } else if (tag === 'sc-for') {
          var list = get(holeOf(n.getAttribute('list')), scope) || [], as = n.getAttribute('as') || 'item';
          for (var j = 0; j < list.length; j++) {
            var inner = Object.create(scope); inner[as] = list[j];
            out.push(h(Fragment, { key: idOf(n) + ':' + j }, walk(n.childNodes, inner)));
          }
        } else {
          var kids = walk(n.childNodes, scope);
          out.push(h(tag, propsOf(n, scope), kids.length ? kids : undefined));
        }
      }
    }
    return out;
  }

  class DCLogic extends P.Component {
    render() { return h(Fragment, null, walk(tpl().childNodes, this.renderVals ? this.renderVals() : {})); }
  }
  window.DCLogic = DCLogic;
  window.dcMount = function (C) {
    var root = document.getElementById('root');
    root.textContent = '';
    var inst = null;
    P.render(h(C, { ref: function (r) { inst = r; } }), root);
    /* crossing the phone line redraws with the other markup; the component and its state stay */
    if (mq) {
      /* typed answers live in the inputs, not in state, so they are carried across by name */
      var redraw = function () {
        if (!inst) return;
        var kept = [];
        root.querySelectorAll('form [name]').forEach(function (el) {
          if (el.type === 'radio' || el.type === 'checkbox') kept.push([el.name, el.value, el.checked, true]);
          else kept.push([el.name, el.value, false, false]);
        });
        inst.forceUpdate(function () {
          kept.forEach(function (k) {
            root.querySelectorAll('form [name="' + k[0] + '"]').forEach(function (el) {
              if (k[3]) { if (el.value === k[1]) el.checked = k[2]; }
              else el.value = k[1];
            });
          });
        });
      };
      if (mq.addEventListener) mq.addEventListener('change', redraw); else if (mq.addListener) mq.addListener(redraw);
    }
  };
})();
