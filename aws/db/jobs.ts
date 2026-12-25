/**
 * The database's scheduled jobs. On Supabase the migrations schedule them with pg_cron; on AWS, EventBridge Scheduler
 * starts the scheduler Lambda every minute, which runs the jobs due in each school's database (cron times are UTC, as
 * pg_cron's are) and then sends what they left in the outbox. tests/aws-db.test.ts checks this list against the
 * migrations, so a migration that adds, changes or drops a job must change it here too.
 */
export type Job = { name: string; schedule: string; command: string };

export const JOBS: Job[] = [
  { name: 'refresh-grades', schedule: '15 6 * * *', command: 'select app.refresh_grades()' },
  { name: 'send-email', schedule: '* * * * *', command: 'select app.kick_email()' },
  { name: 'retry-push', schedule: '* * * * *', command: 'select app.retry_push()' },
  { name: 'announce-sport-signups', schedule: '0 12 * * *', command: 'select app.announce_sport_signups()' },
  { name: 'close-volunteer-days', schedule: '10 7 * * *', command: 'select app.close_volunteer_days()' },
  { name: 'purge-alert-locations', schedule: '30 7 * * *', command: 'select app.purge_alert_locations()' },
  { name: 'purge-app-usage', schedule: '45 7 * * *', command: 'select app.purge_app_usage()' },
  { name: 'grade-albums', schedule: '20 6 * * *', command: 'select app.make_grade_albums()' },
  { name: 'grade-chats', schedule: '25 6 * * *', command: 'select app.roll_grade_chats()' },
  { name: 'remove-files', schedule: '*/10 * * * *', command: 'select app.kick_remove_files()' },
  { name: 'find-unused-files', schedule: '50 7 * * *', command: 'select app.find_unused_files()' },
  { name: 'settle-tickets', schedule: '*/5 * * * *', command: 'select app.kick_tickets()' },
  { name: 'send-announcements', schedule: '* * * * *', command: 'select app.send_due_announcements()' },
  { name: 'volunteer-reminders', schedule: '*/5 * * * *', command: 'select app.volunteer_check_in_reminders()' },
  { name: 'student-alerts', schedule: '20 * * * *', command: "select app.kick_student_records('sweep')" },
  { name: 'student-roster-sync', schedule: '40 8 * * *', command: "select app.kick_student_records('sync')" },
];

/** Whether a five-field cron schedule (minute hour day month weekday, UTC) is due at this minute. */
export function isDue(schedule: string, at: Date): boolean {
  const [minute, hour, day, month, weekday] = schedule.trim().split(/\s+/);
  const matches = (field: string, value: number, low: number, high: number) => field.split(',').some((part) => {
    const [range, stepText] = part.split('/');
    const step = stepText ? Number(stepText) : 1;
    const [from, to] = range === '*' ? [low, high] : range.includes('-') ? range.split('-').map(Number) : [Number(range), stepText ? high : Number(range)];
    return value >= from && value <= to && (value - from) % step === 0;
  });
  const dayOk = matches(day, at.getUTCDate(), 1, 31);
  const weekdayOk = matches(weekday, at.getUTCDay(), 0, 6) || (weekday === '7' && at.getUTCDay() === 0);
  // Like cron: when both day and weekday are restricted, either one matching is enough.
  const dayMatch = day !== '*' && weekday !== '*' ? dayOk || weekdayOk : dayOk && weekdayOk;
  return matches(minute, at.getUTCMinutes(), 0, 59) && matches(hour, at.getUTCHours(), 0, 23) && matches(month, at.getUTCMonth() + 1, 1, 12) && dayMatch;
}
