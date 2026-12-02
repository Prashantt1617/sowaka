// Shifts › Offices — Hands-free punch: people who turn it on in the app are punched in as their
// phone reaches an office and out when it leaves (backend hands-free-punch.service.ts). Not the
// shift setting "Present by default (Auto Punch)", which needs no punch at all.
import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { Card } from '../ui';
import { cardNote, cardTitle } from '../ds';
import { SettingRow } from './FaceId';
import { getHandsFreePunch, setHandsFreePunch, type HandsFreePunchDTO } from '../../services/hrms';

export function HandsFreePunchCard() {
  const { flash } = useStore();
  const [data, setData] = useState<HandsFreePunchDTO | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { getHandsFreePunch().then(setData).catch(() => setData(null)); }, []);

  const toggle = async () => {
    if (!data) return;
    setSaving(true);
    try {
      const next = await setHandsFreePunch(!data.enabled);
      setData(next);
      flash(next.enabled ? 'Hands-free punch is on. People turn it on from the app.' : 'Hands-free punch is off');
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Could not change hands-free punch');
    } finally {
      setSaving(false);
    }
  };

  const people = data?.people;
  return (
    <Card padded style={{ marginBottom: 20 }}>
      <h3 style={cardTitle}>Hands-free punch</h3>
      <p style={{ ...cardNote, margin: '4px 0 16px' }}>
        The phone punches people in when they reach an office here, and out when they leave. Each person chooses it in the app
        and allows location “all the time”; the phone only tells Sowaka when it crosses an office’s edge, never where it is otherwise.
        Only geotagged shifts, on working days, within the shift’s hours (from 90 minutes before it starts).
      </p>
      <SettingRow
        title="Let people punch hands-free"
        note={data?.faceCheckAtPunch
          ? 'Your company checks faces at punch, so arriving sends a “tap to punch in” notification instead of punching. Leaving still punches out.'
          : 'Leaving during the shift punches out at the time they left, only if they are not back by the shift’s end; after the shift, 15 minutes after they leave. Every hands-free punch is marked in the punch log.'}
        on={data?.enabled === true}
        disabled={saving || !data}
        onToggle={() => void toggle()}
      />
      {data?.enabled && people && (
        <p style={{ ...cardNote, marginTop: 12 }}>
          {people.on === 0
            ? 'Nobody has turned it on in the app yet. It needs the app update with hands-free punch.'
            : `${people.on} of ${people.total} people have it on: ${people.always} fully hands-free, ${people.whileUsing} only when they open the app at the office.`}
        </p>
      )}
    </Card>
  );
}
