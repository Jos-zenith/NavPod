import type { Metadata } from 'next';
import { DeviceConsole } from '@/components/devices/device-console';
import { OperatorShell } from '@/components/ui/operator-shell';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Device console' };

export default function DevicesPage() {
  return (
    <OperatorShell
      title="Device console"
      subtitle="Display units and their peripheral controller. In v0.1 the peripheral is a mock running inside the display host; v0.2 replaces it with an ESP32 over BLE."
    >
      <DeviceConsole />
    </OperatorShell>
  );
}
