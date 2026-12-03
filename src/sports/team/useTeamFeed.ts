/**
 * An activity's bulletin board and parent chat for its page, kept live: the board for the team, the chat for its
 * parents and leaders. What's new in the chat is the server's read mark (useChatStatus in src/comms/ChatMute.tsx), so
 * it matches the notifications on every phone.
 */
import { useCallback, useEffect, useState } from 'react';
import { sportBulletins, sportChat, subscribeTeam, type SportBulletin, type SportChatMessage } from '../../api/connect';

export function useTeamFeed(sportId: string, onTeam: boolean, inChat: boolean) {
  const [bulletins, setBulletins] = useState<SportBulletin[]>([]);
  const [chat, setChat] = useState<SportChatMessage[]>([]);

  const reload = useCallback(async () => {
    const [b, c] = await Promise.all([
      onTeam ? sportBulletins(sportId).catch(() => []) : Promise.resolve([]),
      inChat ? sportChat(sportId).catch(() => []) : Promise.resolve([]),
    ]);
    setBulletins(b);
    setChat(c);
  }, [sportId, onTeam, inChat]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => (onTeam || inChat ? subscribeTeam(sportId, reload) : undefined), [sportId, onTeam, inChat, reload]);

  return { bulletins, chat, reload };
}
