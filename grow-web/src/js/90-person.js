/* A manager's view of one of their people: Feedback | Goals on one page, as the app's person screen
 * (person_screen.dart) has them. Feedback is the Received part's `person` screen and Goals is the Goals
 * part's `person/goals`; each draws the whole page with the other's tab in its bar. Here the two are
 * put together, so a tap on the other tab changes the page in place instead of opening a second screen:
 *   - Feedback asking to open `person/goals` shows Goals here;
 *   - Goals closing with {tab: 'feedback'} shows Feedback here again (which reads what's to do again);
 *   - anything else either does (back, another screen) is the page's own.
 * `person/goals` opened by itself (from somewhere else) stays a screen of its own.
 */
(function () {
  'use strict';
  var feedback = G.screenOf('person'), goals = G.screenOf('person/goals');
  if (!feedback || !goals) return;

  G.screen('person', function (ctx) {
    var on = 'feedback', made = {}, back = null;

    function part(which, params) {
      var own = {};
      for (var k in ctx) own[k] = ctx[k];
      own.params = params;
      own.render = function () { ctx.render(); };
      if (which === 'feedback') {
        own.open = function (route, p, options) {
          if (route !== 'person/goals') return ctx.open(route, p, options);
          return new Promise(function (resolve) { back = resolve; show('goals', p); });
        };
      } else {
        own.close = function (result) {
          if (result && result.tab === 'feedback') { show('feedback'); return; }
          ctx.close(null);
        };
      }
      return own;
    }

    function show(which, params) {
      if (which === on) return;
      var was = made[on];
      on = which;
      if (which === 'goals' && !made.goals) {
        var p = {};
        for (var k in ctx.params) p[k] = ctx.params[k];
        for (var j in params || {}) p[j] = params[j];
        made.goals = goals(part('goals', p));
      }
      if (was && was.hidden) was.hidden();
      ctx.render();
      if (which === 'feedback' && back) { var done = back; back = null; done(null); }
      else if (which === 'goals' && made.goals.refresh && made.goals.__shown) made.goals.refresh();
      if (made.goals) made.goals.__shown = true;
    }

    made.feedback = feedback(part('feedback', ctx.params || {}));
    return {
      view: function () {
        var el = made[on].view();
        // Two different pages: the redraw swaps one for the other rather than turning one into the other.
        if (el && el.setAttribute) el.setAttribute('data-key', 'person-' + on);
        return el;
      },
      back: function () { var m = made[on]; if (m.back) m.back(); else ctx.close(null); },
      refresh: function (e) { var m = made[on]; if (m.refresh) m.refresh(e); },
      visible: function (e) { var m = made[on]; if (m.visible) m.visible(e); },
      hidden: function (e) { var m = made[on]; if (m.hidden) m.hidden(e); },
    };
  });
})();
