/** The office's marks on children the signed-in staff member is releasing now: a note per child id. The database has the last word. */
import { useCallback, useEffect, useState } from 'react';
import { pickupFlags } from '../api/connect';

export function useFlags(changed?: unknown) {
  const [flags, setFlags] = useState<Record<string, string>>({});
  const load = useCallback(() => pickupFlags().then((f) => setFlags(Object.fromEntries(f.map((x) => [x.studentId, x.note]))), () => {}), []);
  useEffect(() => { load(); }, [load, changed]);
  return [flags, load] as const;
}
