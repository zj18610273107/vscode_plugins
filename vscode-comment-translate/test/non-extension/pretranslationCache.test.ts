jest.mock('vscode', () => ({
    ...jest.requireActual('jest-mock-vscode').createVSCodeMock(jest),
    env: { language: 'en' },
}));
jest.mock('fs', () => ({
    existsSync: jest.fn(() => false),
    promises: { mkdir: jest.fn(), writeFile: jest.fn() },
}));
jest.mock('../../src/configuration', () => ({
    getConfig: jest.fn((_: string, fallback: unknown) => fallback),
    onConfigChange: jest.fn(),
}));
jest.mock('../../src/translate/translateExtension', () => ({
    TranslateExtensionProvider: class { init() { } },
}));
jest.mock('../../src/translate/GoogleTranslate', () => ({}));
jest.mock('../../src/translate/BingTranslate', () => ({}));
jest.mock('../../src/translate/CopilotTranslate', () => ({}));
jest.mock('../../src/translate/TranSmartTranslate', () => ({}));
jest.mock('../../src/lang', () => ({}));

import { promises as fs } from 'fs';
import { ExtensionContext } from 'vscode';
import { autoMutualTranslate, cachedTranslate, finishPretranslationCache, initTranslate } from '../../src/translate/manager';

const workspaceState = { keys: jest.fn(() => []), get: jest.fn(), update: jest.fn().mockResolvedValue(undefined) };
const context = { workspaceState } as unknown as ExtensionContext;
const options = { to: 'zh-CN' };
const CACHE_INTERVAL_MS = 30 * 60 * 1000;

beforeEach(() => {
    jest.useFakeTimers();
    workspaceState.update.mockClear();
});
afterEach(async () => {
    await finishPretranslationCache();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

test('a manual hover cache miss does not wait for the background queue', async () => {
    const manager = initTranslate(context);
    const request = jest.spyOn(manager, 'translate').mockResolvedValue('悬停译文');
    let release: () => void = () => { throw new Error('No background request was queued'); };
    const schedule = jest.fn((run: () => Promise<string>) => new Promise<string>(resolve => {
        release = () => resolve(run());
    }));
    const text = 'A comment waiting for the background queue';

    const background = autoMutualTranslate(text, options, true, schedule);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();

    await expect(autoMutualTranslate(text, options, true)).resolves.toBe('悬停译文');
    expect(request).toHaveBeenCalledTimes(1);
    release();
    await expect(background).resolves.toBe('悬停译文');
    expect(request).toHaveBeenCalledTimes(1);
});

test('successful pretranslation is visible to hover, but a failed request is not cached', async () => {
    const manager = initTranslate(context);
    const request = jest.spyOn(manager, 'translate')
        .mockResolvedValueOnce('预译译文')
        .mockResolvedValueOnce('')
        .mockResolvedValueOnce('重试译文');
    const schedule = (run: () => Promise<string>) => run();

    await autoMutualTranslate('A pretranslated comment', options, true, schedule);
    await expect(cachedTranslate('A pretranslated comment', options, true)).resolves.toBe('预译译文');
    expect(request).toHaveBeenCalledTimes(1);

    await expect(autoMutualTranslate('A failed pretranslation', options, true, schedule)).resolves.toBe('');
    await expect(autoMutualTranslate('A failed pretranslation', options, true)).resolves.toBe('重试译文');
    expect(request).toHaveBeenCalledTimes(3);
});

test('background cache results are batched into one write after thirty minutes, then stay idle', async () => {
    const manager = initTranslate(context);
    jest.spyOn(manager, 'translate').mockResolvedValue('预译译文');
    const writeFile = fs.writeFile as jest.Mock;
    writeFile.mockClear();
    const schedule = (run: () => Promise<string>) => run();

    await autoMutualTranslate('First result in the background batch', options, true, schedule);
    await autoMutualTranslate('Second result in the background batch', options, true, schedule);
    await jest.advanceTimersByTimeAsync(CACHE_INTERVAL_MS - 1);
    expect(writeFile).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(writeFile).toHaveBeenCalledTimes(1);
    const [, data] = writeFile.mock.calls[0];
    expect(data).toContain('First result in the background batch');
    expect(data).toContain('Second result in the background batch');
    await jest.advanceTimersByTimeAsync(CACHE_INTERVAL_MS);
    expect(writeFile).toHaveBeenCalledTimes(1);
});

test('foreground writes leave background results pending until shutdown, which writes once', async () => {
    const manager = initTranslate(context);
    manager.registry('test', class {
        maxLen = 1000;
        async translate() { return '译文'; }
        link() { return ''; }
    });
    manager.setSource('test');
    const writeFile = fs.writeFile as jest.Mock;
    writeFile.mockClear();
    const schedule = (run: () => Promise<string>) => run();
    const background = 'Pending background result before shutdown';
    const foreground = 'Interactive result before shutdown';

    await autoMutualTranslate(background, options, true, schedule);
    expect(workspaceState.update).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    await cachedTranslate(foreground, options, true);
    await jest.advanceTimersByTimeAsync(0);
    expect(workspaceState.update).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile.mock.calls[0][1]).toContain(foreground);
    expect(writeFile.mock.calls[0][1]).not.toContain(background);

    await finishPretranslationCache();
    expect(writeFile).toHaveBeenCalledTimes(2);
    expect(writeFile.mock.calls[1][1]).toContain(background);
    await finishPretranslationCache();
    await jest.advanceTimersByTimeAsync(CACHE_INTERVAL_MS);
    expect(writeFile).toHaveBeenCalledTimes(2);
});

test('slow disk writes coalesce later batches into one pending write', async () => {
    const manager = initTranslate(context);
    jest.spyOn(manager, 'translate').mockResolvedValue('预译译文');
    const writeFile = fs.writeFile as jest.Mock;
    let completeWrite!: () => void;
    writeFile.mockClear().mockImplementationOnce(() => new Promise<void>(resolve => { completeWrite = resolve; }));
    const schedule = (run: () => Promise<string>) => run();

    await autoMutualTranslate('Result in the active write', options, true, schedule);
    await jest.advanceTimersByTimeAsync(CACHE_INTERVAL_MS);
    await autoMutualTranslate('Result waiting for a slow disk', options, true, schedule);
    await jest.advanceTimersByTimeAsync(CACHE_INTERVAL_MS);
    await autoMutualTranslate('Another result waiting for a slow disk', options, true, schedule);
    await jest.advanceTimersByTimeAsync(CACHE_INTERVAL_MS);
    expect(writeFile).toHaveBeenCalledTimes(1);

    completeWrite();
    await finishPretranslationCache();
    expect(writeFile).toHaveBeenCalledTimes(2);
    const [, data] = writeFile.mock.calls[1];
    expect(data).toContain('Result waiting for a slow disk');
    expect(data).toContain('Another result waiting for a slow disk');
});
