import { Archive, CalendarPlus, CheckCircle2, CreditCard, FileCheck2, FileText, FolderOpen, PenLine } from 'lucide-react';
import type { OwlActionTypePreference } from '@/lib/connectors/document-intelligence/action-type-preferences';

export const ACTION_ICONS: Record<OwlActionTypePreference['icon'], typeof FileText> = {
  file: FileText, payment: CreditCard, response: PenLine, folder: FolderOpen,
  archive: Archive, sign: FileCheck2, calendar: CalendarPlus, check: CheckCircle2,
};

export const ACTION_COLORS: Record<OwlActionTypePreference['color'], string> = {
  slate: 'text-slate-400', green: 'text-green-400', blue: 'text-blue-400',
  amber: 'text-amber-400', purple: 'text-purple-400', cyan: 'text-cyan-400',
  orange: 'text-orange-400',
};
