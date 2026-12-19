const { PGlite } = require('@electric-sql/pglite');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');

// Every school starts from a blank in-memory Postgres instance. No seed, school
// accounts, provider credentials, network or persistent directory are needed.
async function schoolDatabase(school) {
  const db = new PGlite();
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (...args) => {
    const result = await rows(...args);
    assert.equal(result.length, 1, 'Expected one row from ' + args[0]);
    return result[0];
  };
  const ids = {};
  const root = join(__dirname, '../../supabase');
  const apply = file => db.exec(readFileSync(join(root, file), 'utf8'));
  try {
    await apply('tests/supabase_stubs.sql');
    for (const dir of ['migrations', 'schools/' + school]) {
      for (const file of readdirSync(join(root, dir)).filter(f => f.endsWith('.sql')).sort()) {
        await apply(join(dir, file));
      }
    }
    const roles = { director: 'admin', teacher: 'teacher', staff: 'staff', parent: 'parent',
      other: 'parent', child: 'student', peer: 'student', pending: null };
    for (const [name, role] of Object.entries(roles)) {
      const { id } = await one('insert into auth.users (email) values ($1) returning id', [name + '@example.test']);
      ids[name] = id;
      await one(`update profiles set first_name=$2, last_name='Fixture', school_role=$3,
        admin_tier=$4, grade=$5 where id=$1 returning id`,
        [id, name, role, name === 'director' ? 'director' : null, role === 'student' ? 3 : null]);
    }
    await rows('insert into guardians values ($1,$2),($3,$4)', [ids.parent, ids.child, ids.other, ids.peer]);
    await db.exec(`update app.settings set value=app.school_today()::text where key='carline_open_on';
      update app.settings set value='35.0' where key='carline_latitude';
      update app.settings set value='-85.0' where key='carline_longitude';`);
  } catch (error) {
    await db.close();
    throw error;
  }

  async function reset() {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub','',true), set_config('request.jwt.claims','',true);`);
  }
  async function as(name, verified = false) {
    assert.ok(Object.hasOwn(ids, name), 'Unknown synthetic account');
    await reset();
    await rows(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`,
      [ids[name], JSON.stringify({ sub: ids[name], aal: verified ? 'aal2' : 'aal1' })]);
    await db.exec('set local role authenticated');
  }
  async function denied(sql, args, reason) {
    await db.exec('savepoint expected_denial');
    try {
      await assert.rejects(rows(sql, args), reason);
    } finally {
      await db.exec('rollback to expected_denial; release savepoint expected_denial');
    }
  }
  return { db, ids, as, reset, one, rows, denied };
}
module.exports = { schoolDatabase };
