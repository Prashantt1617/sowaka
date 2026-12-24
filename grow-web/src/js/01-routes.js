/* The page's screens, by route: what each is opened with and what it closes with.
 * A screen is opened with ctx.open(route, params) (params must be plain JSON: the app
 * carries them between two web views) and closes with ctx.close(result).
 * A sheet is opened with ctx.sheet(name, params) and closes with ctx.close(result).
 * Keep this list true: it is how one section opens another's screen.
 *
 * The tab ('')                       Received | Give | Goals
 *
 * Received (10-received.js)
 *   sheet received/months            {months, selected}                → index picked | null
 *   sheet received/how               {…}                               → null
 *   person                           {userId, name?}                   a report, for their manager → null
 *
 * Give (20-give.js)
 *   give/group                       {group, …}                        → null
 *   give/person                      {userId, group, …}                → null
 *   give/form                        {userId, group, …}                → {sent: true} | null
 *   speak                            {question, anonymous, seconds}    → {text, said, changes} | null
 *
 * Manage (40-manage.js)
 *   team                             {}                                a manager's people → null
 *   reviewers                        {userId, name?}                   pick a report's reviewers → {saved: true} | null
 *
 * Goals (30-goals.js)
 *   person/goals                     {userId, name?}                   a report's goals, for their manager → null
 *
 * The app's own screens: G.openNative('review', {userId}) is a manager's monthly review of a report.
 */
