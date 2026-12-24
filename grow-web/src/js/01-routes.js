/* The page's screens, by route: what each is opened with and what it closes with.
 * A screen is opened with ctx.open(route, params) (params must be plain JSON: the app
 * carries them between two web views) and closes with ctx.close(result).
 * A sheet is opened with ctx.sheet(name, params) and closes with ctx.close(result).
 * Keep this list true: it is how one section opens another's screen.
 *
 * The tab ('')                       Received | Give | Goals
 *
 * Received (10-received.js)
 *   sheet received/months            {months: [{period, overall}], selected}   → index picked | null. months: oldest first, period
 *                                                                      '2026-11', overall a number or null; selected: the index on show.
 *   sheet received/how               {groups, off, needed, shares, overall, subjectFirst}   "See how it adds up" → null. groups and off:
 *                                                                      group keys as GET /grow/received sent them; needed: {key: replies
 *                                                                      needed} for the month; shares: the month's [{key, share, score}];
 *                                                                      overall: the month's number or null; subjectFirst: the first name
 *                                                                      of the person looked at, or null for your own.
 *   person                           {userId, name?, initials?, photoUrl?, role?}   a report, for their manager → null. The name,
 *                                                                      initials, photo and role head the page until
 *                                                                      GET /grow/people/:userId answers. Opens reviewers and
 *                                                                      person/goals with {userId, name}, and the app's own review page
 *                                                                      with G.openNative('review', {userId}).
 *
 * Give (20-give.js)
 *   give/group                       {group, people, named, minReplies, period}   one group's people → null.
 *                                                                      group: 'team' | 'stakeholders' | 'collaborators'; people: that
 *                                                                      group's list exactly as GET /grow/give sent it; named: the group's
 *                                                                      *Named flag; minReplies: view.minReplies; period: the open
 *                                                                      window's period ('2026-12') or null.
 *   give/person                      {userId, group, name?, initials?, photoUrl?, role?}   one person: what you gave them, month by month
 *                                                                      → null. group: 'manager' | 'team' | 'stakeholders' |
 *                                                                      'collaborators'. The name, initials, photo and role head the page
 *                                                                      until GET /grow/give/:userId?group= answers.
 *   give/form                        {userId, group, name?, initials?, photoUrl?, role?, page?}   the feedback form → {sent: true} once
 *                                                                      anything was sent from it (also when the person went on to the
 *                                                                      next one from the "sent" page) | null. The self-review is
 *                                                                      {userId: '', group: 'self'}. page: the answer of
 *                                                                      GET /grow/give/:userId?group= if the opener already has it
 *                                                                      (the form then asks for nothing).
 *   speak                            {question, anonymous, seconds, said?, initial?, startEditing?}   record, then check Suwi's version
 *                                                                      → {text, said, changes} | null (cancelled, or nothing was said).
 *                                                                      seconds: the limit, or null for none. With said (the raw words)
 *                                                                      it skips the recorder and opens on the check page; initial
 *                                                                      {text, changes, refined} is a version already made, so
 *                                                                      POST /grow/refine is not asked again; startEditing opens it in edit.
 *   G.give.dictation(onChange)       plain dictation into a text box (GrowDictation): not a screen. Give itself does not use it.
 *
 * Manage (40-manage.js)
 *   team                             {people?, period?, named?, minReplies?}   a manager's people → null. Give hands over its own team list
 *                                                                      (view.team, the open window's period or null, view.teamNamed,
 *                                                                      view.minReplies): it stands in until the scores come, and its
 *                                                                      peers ('team') follow the reports ('review'). Opened with {},
 *                                                                      the screen asks GET /grow/give for the same itself.
 *   reviewers                        {userId, name?}                   pick a report's reviewers → {saved: true} | null. "Picks saved"
 *                                                                      is already said (the app's toast) by the time it closes.
 *   sheet reviewers/pick             {group, subject, picked}          the reviewers screen's own: tick people for one group
 *                                                                      → the people picked [{userId, name, initials, photoUrl, role}] | null
 *
 * Goals (30-goals.js)
 *   person/goals                     {userId, name?, initials?, photoUrl?, role?, bare?}
 *                                                                      a report's goals, for their manager (or HR, who only looks):
 *                                                                      the app's person screen with Goals on → {tab: 'feedback'} when
 *                                                                      its Feedback tab is tapped (the opener shows the person's
 *                                                                      feedback), otherwise null (left by back: in the app that
 *                                                                      leaves the person altogether). userId is all it needs: name,
 *                                                                      initials, photoUrl and role stand in for the bar until
 *                                                                      GET /grow/people/:id answers. bare: true draws the goals
 *                                                                      alone (no bar, no tabs, no to-do card), as HR's page has them.
 *                                                                      It opens reviewers {userId, name} and goals/suggest itself.
 *   goals/write                      {view, idea?}                     write or edit this quarter's goal. view: the answer of
 *                                                                      GET /grow/goals as it came; idea: {title, from} | null
 *                                                                      → the answer of POST /grow/goals (the same shape as view) | null
 *   goals/look-back                  {quarter, goal, managerFirst, today}
 *                                                                      the person's own look-back. quarter: view.current or
 *                                                                      view.lookBackDue as it came (with its goal); goal: that
 *                                                                      quarter's goal as it came; managerFirst: the manager's first
 *                                                                      name; today: view.today ('YYYY-MM-DD' or '')
 *                                                                      → the answer of POST /grow/goals/:id/look-back (as view) | null
 *   goals/suggest                    {userId, name, goal}              a manager's note on a report's goal. goal: the goal from
 *                                                                      GET /grow/people/:id/goals as it came
 *                                                                      → the answer of POST /grow/people/:id/goals/:goalId/suggest | null
 *   sheet goals/note                 {title, hint, action?, help?, minLength?, speak?}
 *                                                                      a few words, typed or spoken. action: the button's words
 *                                                                      ('Save note'); help: a line under the title; minLength: 1;
 *                                                                      speak: true starts listening as it opens → the text, trimmed | null
 *
 * One page for a person (90-person.js): `person` is Feedback and Goals together, as in the app. Feedback's
 *   Goals tab (and its "Review" to-do) shows `person/goals` in place, Goals' Feedback tab shows Feedback
 *   again, and back from either leaves the person. `person/goals` opened on its own is still its own screen.
 *
 * The app's own screens: G.openNative('review', {userId}) is a manager's monthly review of a report.
 */
