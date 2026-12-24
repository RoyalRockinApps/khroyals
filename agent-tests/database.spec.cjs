const { describe, before, after, beforeEach, afterEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { SCHOOLS, schoolDir } = require('../schools/index.js');
const { schoolDatabase } = require('./support/database.cjs');
const { fixture } = require('./support/fixture.cjs');
const { readScheduleFile, rowsToLoad } = require('../src/schedule/scheduleFile.ts');
const { regression } = require('./support/check.cjs');

const arrive = 'select * from carline_announce(null,35.0,-85.0)';
const drill = "select * from critical_alert_send('weather','Test drill','Synthetic exercise')";
const report = "select safety_report('bullying','Fixture detail','Gym','Today','',false) as id";

for (const school of SCHOOLS) describe(school + ' / migrations and school settings', { concurrency: false }, () => {
  let ctx;
  before(async () => { ctx = await schoolDatabase(school); });
  after(async () => { if (ctx) await ctx.db.close(); });
  beforeEach(async () => { await ctx.db.exec('begin'); });
  afterEach(async () => { await ctx.db.exec('rollback'); });

  test('The school database and the built app agree on their name', async () => {
    const { value } = await ctx.one("select value from app.settings where key='app_name'");
    assert.equal(value, require(schoolDir(school) + '/app.json').expo.name);
  });

  test('An ordinary parent can read their own private contact record and no other family’s', async () => {
    await ctx.as('parent');
    const contacts = await ctx.rows('select id,email from profile_private where id in ($1,$2)', [ctx.ids.parent, ctx.ids.other]);
    assert.deepEqual(contacts, [{ id: ctx.ids.parent, email: 'parent@example.test' }]);
  });

  test('A pending account has no admin permissions and no family pickup links', async () => {
    await ctx.as('pending');
    const { access } = await ctx.one('select my_access() as access');
    assert.deepEqual(access.permissions, []);
    assert.deepEqual(await ctx.rows('select * from my_pickup_children()'), []);
  });

  test('Two families see separate pickup lists and repeated arrival keeps one place', async () => {
    await ctx.as('parent');
    const first = await ctx.one(arrive);
    assert.equal(first.student_id, ctx.ids.child);
    assert.equal((await ctx.one(arrive)).id, first.id);
    assert.equal((await ctx.one('select * from carline_today()')).status, 'waiting');
    await ctx.as('other');
    assert.deepEqual(await ctx.rows('select * from carline_today()'), []);
    const second = await ctx.one(arrive);
    assert.equal(second.student_id, ctx.ids.peer);
    await ctx.as('teacher');
    const waiting = await ctx.rows('select id from carline_today()');
    assert.deepEqual(waiting.map(r => r.id).sort(), [first.id, second.id].sort());
  });

  test('A missing location cannot create a check-in and a parent cannot confirm pickup', async () => {
    await ctx.as('parent');
    await ctx.denied('select * from carline_announce(null,null,null)', [], /Turn on location/);
    assert.deepEqual(await ctx.rows('select * from carline_today()'), []);
    const { id } = await ctx.one(arrive);
    await ctx.denied('select carline_confirm($1)', [id], /staff/);
    assert.equal((await ctx.one('select * from carline_today()')).status, 'waiting');
  });

  test('A staff correction reopens pickup and cancels the unsent family notice', async () => {
    await ctx.as('parent');
    const { id } = await ctx.one(arrive);
    await ctx.as('teacher');
    assert.equal((await ctx.one('select * from carline_confirm($1)', [id])).picked_up_by, ctx.ids.teacher);
    await ctx.denied('select carline_confirm($1)', [id], /isn.t waiting/);
    await ctx.reset();
    const email = 'select to_email,status from app.email_queue where pickup_id=$1';
    assert.deepEqual(await ctx.one(email, [id]), { to_email: 'parent@example.test', status: 'queued' });
    await ctx.as('teacher');
    assert.equal((await ctx.one('select * from carline_reopen($1)', [id])).status, 'waiting');
    await ctx.reset();
    assert.equal((await ctx.one(email, [id])).status, 'cancelled');
  });

  // Follow a schedule from a CSV through the app's RPC adapter and the actual SQL.
  async function scheduleImport(grade, activity) {
    const file = readScheduleFile('example.csv',
      'Student,Grade,Days,Time,What\nCasey Fixture,' + grade + ',MWF,9:00-10:00,' + activity);
    assert.deepEqual(file.missing, []);
    const { rows } = rowsToLoad(file);
    if (!rows.length) return { blocks: 0, students: 0, missed: [] };
    const api = fixture('src/api/studentSchedules.ts', {
      './session': {}, './client': { live: true, rpc: async (name, args) => {
        assert.equal(name, 'student_schedule_import');
        return (await ctx.one('select student_schedule_import($1::jsonb) as result',
          [JSON.stringify(args.p_rows)])).result;
      } },
    });
    return api.importSchedules(rows);
  }
  async function sameNameStudents() {
    await ctx.rows("update profiles set first_name='Casey', grade=case when id=$1 then 1 else 10 end where id in ($1,$2)",
      [ctx.ids.child, ctx.ids.peer]);
    await ctx.as('director', true);
    assert.equal((await scheduleImport('10', 'Existing')).blocks, 1);
  }
  test('The office must resolve duplicate student names and each family sees only its own schedule', async () => {
    await sameNameStudents();
    const ambiguous = await scheduleImport('', 'Unassigned');
    assert.equal(ambiguous.blocks, 0);
    assert.match(ambiguous.missed[0].reason, /More than one student/);
    assert.equal((await scheduleImport('1', 'Lab')).blocks, 1);
    await ctx.as('parent');
    const sql = 'select student_schedule($1) as schedule';
    const { schedule } = await ctx.one(sql, [ctx.ids.child]);
    assert.deepEqual(schedule.items.map(r => r.title), ['Lab']);
    await ctx.denied(sql, [ctx.ids.peer], /can.t see/);
    await ctx.as('other');
    const peer = await ctx.one(sql, [ctx.ids.peer]);
    assert.deepEqual(peer.schedule.items.map(r => r.title), ['Existing']);
  });

  test('[R16d] A grade 1.0 spreadsheet preserves the other student’s grade 10 schedule', async () => {
    await sameNameStudents();
    await scheduleImport('1.0', 'Lab');
    for (const grade of ['13', '1-2']) assert.equal((await scheduleImport(grade, 'Wrong')).blocks, 0);
    await ctx.reset();
    const own = async id => (await ctx.rows('select activity from student_schedule_blocks where student_id=$1', [id])).map(r => r.activity);
    assert.deepEqual([await own(ctx.ids.peer), await own(ctx.ids.child)], [['Existing'], ['Lab']]);
  });

  test('A teacher and an unverified director cannot issue an emergency alert', async () => {
    await ctx.as('teacher');
    await ctx.denied(drill, [], /permission/);
    await ctx.as('director');
    await ctx.denied(drill, [], /MFA_REQUIRED/);
    assert.deepEqual(await ctx.rows('select id from critical_alerts'), []);
  });

  test('Alert table visibility and inbox recipients agree for staff, parents and pupils', async () => {
    await ctx.as('director', true);
    const { id } = await ctx.one(drill);
    for (const [name, visible] of [['teacher', true], ['staff', true], ['parent', false], ['child', false]]) {
      await ctx.as(name);
      assert.equal((await ctx.rows('select id from critical_alerts where id=$1', [id])).length, Number(visible), name);
      const inbox = await ctx.rows('select data from my_notifications()');
      assert.equal(inbox.some(n => n.data.alertId === id), visible, name);
    }
  });

  test('Staff can update only their own response and an all-clear closes replies', async () => {
    await ctx.as('director', true);
    const { id } = await ctx.one(drill);
    const answer = "select critical_alert_respond($1,'safe')";
    await ctx.as('teacher');
    await ctx.rows(answer, [id]);
    await ctx.as('staff');
    await ctx.rows("select critical_alert_respond($1,'help','Fixture')", [id]);
    assert.deepEqual(await ctx.rows('select user_id,status from critical_alert_responses'),
      [{ user_id: ctx.ids.staff, status: 'help' }]);
    await ctx.as('director', true);
    await ctx.rows("select critical_alert_end($1,'End of test')", [id]);
    await ctx.as('teacher');
    await ctx.denied(answer, [id], /has ended/);
  });

  test('Anonymous safety reports hide student identity and omit details from notifications', async () => {
    await ctx.as('child');
    const { id } = await ctx.one(report);
    await ctx.as('teacher');
    await ctx.denied('select safety_reports_all()', [], /permission/);
    await ctx.as('director', true);
    const { reports } = await ctx.one('select safety_reports_all() as reports');
    const row = reports.find(r => r.id === id);
    assert.equal(row.reporter, null);
    assert.equal(row.named, false);
    assert.ok(!JSON.stringify(row).includes(ctx.ids.child));
    const notices = await ctx.rows('select title,body,data from my_notifications()');
    const notice = notices.find(n => n.data.safetyReportId === id);
    assert.ok(notice);
    assert.doesNotMatch(JSON.stringify(notice), /Fixture detail/);
    assert.ok(!JSON.stringify(notice).includes(ctx.ids.child));
  });

  test('Only students file reports and each student sees their own report history', async () => {
    await ctx.as('parent');
    await ctx.denied(report, [], /for students/);
    await ctx.as('child');
    const { id } = await ctx.one(report);
    const mine = 'select my_safety_reports() as list';
    assert.deepEqual((await ctx.one(mine)).list.map(r => r.id), [id]);
    await ctx.as('peer');
    assert.deepEqual((await ctx.one(mine)).list, []);
  });

  test('Authenticator reset requires verification and leaves an audit record and one notice', async () => {
    const args = [ctx.ids.teacher];
    await ctx.rows("insert into auth.mfa_factors (user_id,status) values ($1,'verified')", args);
    await ctx.rows('insert into auth.sessions (user_id) values ($1),($1)', args);
    await ctx.as('teacher');
    await ctx.rows("select mfa_reset_request('New device')");
    const reset = "select mfa_reset_do($1,'phone_call','Verified in fixture')";
    await ctx.as('director');
    await ctx.denied(reset, args, /MFA/);
    await ctx.as('director', true);
    await ctx.rows(reset, args);
    await ctx.reset();
    assert.deepEqual(await ctx.rows('select id from auth.mfa_factors where user_id=$1', args), []);
    assert.deepEqual(await ctx.rows('select id from auth.sessions where user_id=$1', args), []);
    const log = await ctx.one("select actor_id,detail from audit_log where action='mfa.reset' and target_id=$1", args);
    assert.equal(log.actor_id, ctx.ids.director);
    assert.equal(log.detail.method, 'phone_call');
    await ctx.one("select id from app.email_queue where to_email='teacher@example.test' and subject like '%authenticator was reset'");
  });

  test('The mail worker claims once and completed messages stay out of the queue', async () => {
    await ctx.as('director', true);
    await ctx.denied('select * from email_claim()', [], /permission denied/);
    await ctx.reset();
    const id = await enqueue();
    await ctx.db.exec('set local role service_role');
    assert.equal((await ctx.one('select * from email_claim()')).id, id);
    assert.deepEqual(await ctx.rows('select * from email_claim()'), []);
    await ctx.rows('select email_done($1)', [id]);
    assert.deepEqual(await ctx.rows('select * from email_claim()'), []);
    await ctx.reset();
    assert.equal((await ctx.one('select status from app.email_queue where id=$1', [id])).status, 'sent');
  });

  async function enqueue() {
    return (await ctx.one(`insert into app.email_queue (to_email,subject,body)
      values ('fixture@example.test','Exercise','Synthetic email') returning id`)).id;
  }
  for (const [suffix, status] of [['a', 'sending'], ['b', 'failed']]) {
    regression('R11' + suffix, 'Reclaim overdue ' + status + ' email after interruption or a temporary error',
      'reclaimed', status, async () => {
        const id = await enqueue();
        assert.equal((await ctx.one('select * from email_claim(50)')).id, id);
        if (status === 'failed') await ctx.rows("select email_done($1,'503 temporary outage')", [id]);
        await ctx.rows(`update app.email_queue set send_after=now()-interval '2 days',
          created_at=now()-interval '2 days' where id=$1`, [id]);
        const claimed = await ctx.rows('select * from email_claim(50)');
        if (claimed.length) {
          assert.deepEqual(claimed.map(r => r.id), [id]);
          return 'reclaimed';
        }
        return (await ctx.one('select status from app.email_queue where id=$1', [id])).status;
      });
  }
});
