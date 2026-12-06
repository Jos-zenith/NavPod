import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DriverDisplay } from '@/components/navigation/driver-display';
import { uuidParam } from '@/lib/http/api';
import { getDb } from '@/lib/database/db';
import { getDevice } from '@/lib/database/repositories';
import { runtimeSummary } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Driver display' };

export default async function DisplayPage({ params }: { params: Promise<{ deviceId: string }> }) {
  const { deviceId } = await params;
  if (!uuidParam.safeParse(deviceId).success) notFound();
  const device = await getDevice(await getDb(), deviceId.toLowerCase());
  if (!device) notFound();
  return <DriverDisplay deviceId={device.id} demoMode={runtimeSummary().demoMode} />;
}
