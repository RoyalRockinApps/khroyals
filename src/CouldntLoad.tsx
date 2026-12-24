/**
 * Something that couldn't be read, said plainly: never "there's nothing here" (a parent told they have no children, say)
 * when the answer just didn't come. Try again asks at once, and it asks by itself every 10 seconds for as long as it's up.
 */
import { useEffect, useRef } from 'react';
import { errorText } from './api/connect';
import { Button, Card, H, P } from './ui';

export const AGAIN_MS = 10_000;

export function CouldntLoad({ what, error, onRetry }: { what: string; error: unknown; onRetry: () => void }) {
  const again = useRef(onRetry);
  again.current = onRetry;
  useEffect(() => {
    const t = setInterval(() => again.current(), AGAIN_MS);
    return () => clearInterval(t);
  }, []);
  return (
    <Card>
      <H>Couldn’t load {what}</H>
      <P muted>{errorText(error)}</P>
      <Button label="Try again" onPress={onRetry} />
    </Card>
  );
}
