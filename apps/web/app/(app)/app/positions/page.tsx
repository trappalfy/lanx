import type { Metadata } from 'next';
import { PositionsView } from '@/components/app/PositionsView';

export const metadata: Metadata = { title: 'Positions' };

export default function Page() {
  return <PositionsView />;
}
