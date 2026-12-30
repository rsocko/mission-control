import { NextResponse } from 'next/server';
import logger from '@/lib/logger';
import { getCorePersistenceRepositoriesForBackend } from '@/lib/persistence/runtime';
import { owlActionTypePreferencesSchema } from '@/lib/connectors/document-intelligence/action-type-preferences';

const KEY = 'owl.actionTypePreferences';

export async function GET() {
  try {
    const { settings } = await getCorePersistenceRepositoriesForBackend();
    const value = await settings.get(KEY);
    const parsed = owlActionTypePreferencesSchema.safeParse(value ?? []);
    if (!parsed.success) throw new Error('Stored OWL action type settings are invalid');
    return NextResponse.json(parsed.data);
  } catch (error) {
    logger.error({ err: error }, 'Failed to load OWL action type settings');
    return NextResponse.json({ error: 'Failed to load OWL action type settings' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = owlActionTypePreferencesSchema.safeParse(value);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid OWL action type settings' }, { status: 400 });
  try {
    const { settings } = await getCorePersistenceRepositoriesForBackend();
    await settings.set(KEY, parsed.data);
    return NextResponse.json(parsed.data);
  } catch (error) {
    logger.error({ err: error }, 'Failed to save OWL action type settings');
    return NextResponse.json({ error: 'Failed to save OWL action type settings' }, { status: 500 });
  }
}
