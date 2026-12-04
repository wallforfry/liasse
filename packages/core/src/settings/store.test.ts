import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { settings as settingsTable } from '../db/schema/settings.ts';
import { syntheticSettings } from '../testing/synthetic-settings.ts';
import { createTestDatabase, type TestDatabase } from '../testing/test-database.ts';
import { waitUntil } from '../testing/async.ts';
import { backendPid, holdsBack } from '../testing/lock-waits.ts';
import { createSecretBox } from './secret-box.ts';
import {
  readConfidenceThreshold,
  readSettings,
  SETTINGS_CHANNEL,
  settingsOf,
  StoredSettingsError,
  writeSettings,
} from './store.ts';

const LLM_KEY = 'synthetic-llm-key-41f0';
const EMBEDDING_KEY = 'synthetic-embedding-key-41f0';
const HINDSIGHT_KEY = 'synthetic-hindsight-key-41f0';
const GOOGLE_SECRET = 'synthetic-google-client-secret-41f0';

const WITH_KEYS = syntheticSettings({
  llm: { provider: 'anthropic', api_key: LLM_KEY },
  embedding: { provider: 'openai', model: 'embedding-model', api_key: EMBEDDING_KEY },
  hindsight: { url: 'http://127.0.0.1:8888', api_key: HINDSIGHT_KEY },
  google: { client_id: 'client.synthetic', client_secret: GOOGLE_SECRET },
});

describe('the settings store', () => {
  let database: TestDatabase;
  const secrets = createSecretBox('synthetic-auth-secret-0123456789abcdef');
  const deps = () => ({ db: database.db, secrets });

  beforeAll(async () => {
    database = await createTestDatabase();
  });

  afterEach(async () => {
    await database.db.delete(settingsTable);
  });

  afterAll(async () => {
    await database.dispose();
  });

  it('holds nothing before the first save', async () => {
    expect(await readSettings(deps())).toBeUndefined();
  });

  it('reads back what it wrote, keys decrypted', async () => {
    const written = await writeSettings(deps(), { expectedVersion: 0, settings: WITH_KEYS });
    expect(written?.version).toBe(1);
    const read = await readSettings(deps());
    expect(read === undefined ? undefined : settingsOf(read)).toEqual(WITH_KEYS);
    expect(read?.version).toBe(1);
    expect(read?.updatedAt).toBeInstanceOf(Date);
  });

  it('stores no key in clear, in any column', async () => {
    await writeSettings(deps(), { expectedVersion: 0, settings: WITH_KEYS });
    const rows = await database.db.$client`SELECT row_to_json(settings)::text AS row FROM settings`;
    const stored = rows.map(({ row }) => String(row)).join('\n');
    expect(stored).toContain('anthropic');
    [LLM_KEY, EMBEDDING_KEY, HINDSIGHT_KEY, GOOGLE_SECRET].forEach((key) => {
      expect(stored).not.toContain(key);
    });
  });

  it('writes a version once: a save that read an older one changes nothing', async () => {
    await writeSettings(deps(), { expectedVersion: 0, settings: WITH_KEYS });
    const changed = syntheticSettings({ llm: { text_model: 'other-text-model' } });
    expect(await writeSettings(deps(), { expectedVersion: 0, settings: changed })).toBeUndefined();
    const second = await writeSettings(deps(), { expectedVersion: 1, settings: changed });
    expect(second?.version).toBe(2);
    expect(
      await writeSettings(deps(), { expectedVersion: 1, settings: WITH_KEYS }),
    ).toBeUndefined();
    expect((await readSettings(deps()))?.document.llm.text_model).toBe('other-text-model');
  });

  it('lets one of two concurrent saves of a version win', async () => {
    await writeSettings(deps(), { expectedVersion: 0, settings: WITH_KEYS });
    const results = await Promise.all(
      ['first', 'second'].map((model) =>
        writeSettings(deps(), {
          expectedVersion: 1,
          settings: syntheticSettings({ llm: { text_model: model } }),
        }),
      ),
    );
    expect(results.filter((result) => result !== undefined)).toHaveLength(1);
    expect((await readSettings(deps()))?.version).toBe(2);
  });

  it('reports a key sealed under another AUTH_SECRET as unreadable, and keeps the others', async () => {
    await writeSettings(deps(), { expectedVersion: 0, settings: WITH_KEYS });
    const other = createSecretBox('another-synthetic-auth-secret-0123456789');
    await database.db.update(settingsTable).set({
      secrets: {
        llm: other.seal('llm', LLM_KEY),
        embedding: secrets.seal('embedding', EMBEDDING_KEY),
      },
    });
    const read = await readSettings(deps());
    expect(read?.keys).toEqual({
      llm: { state: 'unreadable' },
      embedding: { state: 'set', value: EMBEDDING_KEY },
      hindsight: { state: 'unset' },
      google: { state: 'unset' },
    });
    expect(read === undefined ? 'none' : settingsOf(read)).toBeUndefined();
  });

  it('notifies the version it wrote, once its transaction commits', async () => {
    const versions: string[] = [];
    const subscription = await database.db.$client.listen(SETTINGS_CHANNEL, (payload) => {
      versions.push(payload);
    });
    try {
      await writeSettings(deps(), { expectedVersion: 0, settings: WITH_KEYS });
      await waitUntil(() => versions.length === 1);
      expect(versions).toEqual(['1']);
    } finally {
      await subscription.unlisten();
    }
  });

  const withThreshold = (confidence_threshold: number) =>
    syntheticSettings({ pipeline: { confidence_threshold } });

  it('reads the saved confidence threshold, or the fallback while none was saved', async () => {
    expect(await readConfidenceThreshold(database.db, 0.7)).toBe(0.7);
    await writeSettings(deps(), { expectedVersion: 0, settings: withThreshold(0.4) });
    expect(await readConfidenceThreshold(database.db, 0.7)).toBe(0.4);
  });

  const storedWithThreshold = (confidence_threshold: unknown) => {
    const settings = syntheticSettings();
    return { ...settings, pipeline: { ...settings.pipeline, confidence_threshold } };
  };

  it('refuses a stored threshold it cannot read, as it refuses the settings', async () => {
    await database.db
      .insert(settingsTable)
      .values({ version: 1, document: storedWithThreshold('high') });
    await expect(readConfidenceThreshold(database.db, 0.7)).rejects.toBeInstanceOf(
      StoredSettingsError,
    );
  });

  it('refuses a stored null threshold rather than falling back', async () => {
    await database.db
      .insert(settingsTable)
      .values({ version: 1, document: storedWithThreshold(null) });
    await expect(readSettings(deps())).rejects.toBeInstanceOf(StoredSettingsError);
    await expect(readConfidenceThreshold(database.db, 0.7)).rejects.toBeInstanceOf(
      StoredSettingsError,
    );
  });

  it('holds a save back until the transaction that read the threshold ends', async () => {
    await writeSettings(deps(), { expectedVersion: 0, settings: withThreshold(0.5) });
    const saves: Promise<unknown>[] = [];
    await database.db.transaction(async (tx) => {
      expect(await readConfidenceThreshold(tx, 0.7)).toBe(0.5);
      const reader = await backendPid(tx);
      saves.push(writeSettings(deps(), { expectedVersion: 1, settings: withThreshold(0.4) }));
      await waitUntil(() => holdsBack(database.db, reader));
    });
    expect(await Promise.all(saves)).toMatchObject([{ version: 2 }]);
  });

  it('reads the threshold of a save in progress once it commits', async () => {
    await writeSettings(deps(), { expectedVersion: 0, settings: withThreshold(0.5) });
    const reads: Promise<number>[] = [];
    await database.db.transaction(async (tx) => {
      await writeSettings(
        { db: tx, secrets },
        { expectedVersion: 1, settings: withThreshold(0.4) },
      );
      const saver = await backendPid(tx);
      reads.push(readConfidenceThreshold(database.db, 0.7));
      await waitUntil(() => holdsBack(database.db, saver));
    });
    expect(await Promise.all(reads)).toEqual([0.4]);
  });

  it('refuses a row it cannot read as settings, without quoting it', async () => {
    await database.db.insert(settingsTable).values({ version: 1, document: { llm: 'broken' } });
    await expect(readSettings(deps())).rejects.toBeInstanceOf(StoredSettingsError);
  });
});
