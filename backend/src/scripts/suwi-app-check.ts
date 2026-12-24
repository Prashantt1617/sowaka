/**
 * Scratch-database check of Suwi in the app's switch (24 Dec 2026): the app shows Suwi only where the
 * company's `features.suwiApp` or the person's own `users.suwiApp` is on, never without dashboard access,
 * and a question sent as the app (`client: 'app'`) is refused where it is off.
 * Drops and recreates its own database and refuses any other. Run with
 * MONGODB_URI=<a local mongod> npm run suwi-app:check
 */
import type { NextFunction, Request, Response } from 'express';
import { companies, connectDb, getDb, users } from '../config/db';
import { suwiAppFor, suwiAppOn } from '../services/suwi-app';

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  → ${JSON.stringify(got)}`}`);
  if (!ok) failed += 1;
}

(async () => {
  // --- the rule on its own
  const on = { features: { suwiApp: true } };
  const off = { features: { suwiApp: false } };
  check('company on + dashboard access: shown', suwiAppFor({}, on, true) === true);
  check('company on, no dashboard access: not shown', suwiAppFor({}, on, false) === false);
  check('company off, person on + dashboard access: shown', suwiAppFor({ suwiApp: true }, off, true) === true);
  check('person on, no dashboard access: not shown', suwiAppFor({ suwiApp: true }, off, false) === false);
  check('neither on: not shown', suwiAppFor({}, off, true) === false);
  check('a company with no switches at all: not shown', suwiAppFor({}, {}, true) === false && suwiAppFor({}, null, true) === false);
  check('only true counts, not "yes" or 1', suwiAppFor({ suwiApp: 1 as never }, { features: { suwiApp: 'yes' as never } }, true) === false);

  // --- read from a scratch database
  await connectDb();
  const db = getDb();
  if (db.databaseName !== 'suwi_app_scratch') throw new Error(`refusing to run against ${db.databaseName}`);
  await db.dropDatabase();
  await connectDb();
  await companies().insertMany([
    { id: 'sowaka', name: 'Sowaka Test', features: { suwiApp: true } },
    { id: 'quiet', name: 'Quiet Co', features: {} },
  ] as never);
  await users().insertMany([
    { userId: 'a', name: 'Employee A', email: 'a@sowaka.test', org: 'sowaka', dashboardAccess: true },
    { userId: 'b', name: 'Employee B', email: 'b@quiet.test', org: 'quiet', dashboardAccess: true },
    { userId: 'c', name: 'Employee C', email: 'c@quiet.test', org: 'quiet', dashboardAccess: true, suwiApp: true },
  ] as never);
  const row = async (id: string) => (await users().findOne({ userId: id }))!;
  check('someone at a company that has it on', (await suwiAppOn(await row('a'))) === true);
  check('someone at a company that does not', (await suwiAppOn(await row('b'))) === false);
  check('the one person given it there', (await suwiAppOn(await row('c'))) === true);
  await companies().updateOne({ id: 'sowaka' }, { $set: { 'features.suwiApp': false } });
  check('switched off for the company: off on the next question', (await suwiAppOn(await row('a'))) === false);
  check('someone with no company', (await suwiAppOn({})) === false);

  // --- the ask route refuses the app where it is off (the dashboard's own questions carry no client)
  const { suwiRouter } = await import('../suwi/routes');
  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: (req: Request, res: Response, next: NextFunction) => unknown }[] } };
  const ask = (suwiRouter.stack as unknown as Layer[]).find((l) => l.route?.path === '/ask' && l.route.methods.post)?.route?.stack.at(-1)?.handle;
  check('the ask route is there', typeof ask === 'function');
  if (ask) {
    let status = 0;
    let body: { message?: string } = {};
    const res = { status(code: number) { status = code; return this; }, json(b: { message?: string }) { body = b; return this; } } as unknown as Response;
    const req = { body: { question: 'Who is on leave today?', client: 'app' }, auth: { userId: 'b', user: await row('b') }, header: () => undefined } as unknown as Request;
    await ask(req, res, () => undefined);
    check('asked from the app where it is off: 403', status === 403, status);
    check('with a sentence the app can show', /not switched on in the app/.test(body.message ?? ''), body);
  }

  await db.dropDatabase();
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
