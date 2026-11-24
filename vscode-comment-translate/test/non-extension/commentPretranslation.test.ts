jest.mock('vscode', () => ({
    Disposable: class {
        constructor(private readonly callback: () => void) { }
        dispose() { this.callback(); }
        static from(...items: { dispose(): void }[]) {
            return { dispose: () => items.forEach(item => item.dispose()) };
        }
    },
    RelativePattern: class {
        constructor(public readonly base: unknown, public readonly pattern: string) { }
    },
    TabInputText: class {
        constructor(public readonly uri: unknown) { }
    },
    FileType: { File: 1 },
    languages: { match: jest.fn() },
    workspace: {
        isTrusted: true,
        textDocuments: [],
        fs: { stat: jest.fn() },
        getWorkspaceFolder: jest.fn(),
        getConfiguration: jest.fn(),
        findFiles: jest.fn(),
        openTextDocument: jest.fn(),
        onDidOpenTextDocument: jest.fn(() => ({ dispose: jest.fn() })),
        onDidCloseTextDocument: jest.fn(() => ({ dispose: jest.fn() })),
        onDidChangeConfiguration: jest.fn(() => ({ dispose: jest.fn() })),
        onDidChangeWorkspaceFolders: jest.fn(() => ({ dispose: jest.fn() })),
        onDidGrantWorkspaceTrust: jest.fn(() => ({ dispose: jest.fn() })),
    },
    window: {
        tabGroups: {
            all: [],
            activeTabGroup: { tabs: [] },
            onDidChangeTabs: jest.fn(() => ({ dispose: jest.fn() })),
        },
    },
}));

jest.mock('../../src/syntax/Comment', () => ({ createComment: jest.fn() }));
jest.mock('../../src/syntax/compile', () => ({ compileBlock: jest.fn() }));
jest.mock('../../src/translate/manager', () => ({ autoMutualTranslate: jest.fn() }));

import { Disposable, FileType, languages, OutputChannel, RelativePattern, TabInputText, TextDocument, Uri, window, workspace } from 'vscode';
import { registerCommentPretranslation } from '../../src/languageFeature/commentPretranslation';
import { createComment } from '../../src/syntax/Comment';
import { compileBlock } from '../../src/syntax/compile';
import { autoMutualTranslate, TranslateRequestScheduler } from '../../src/translate/manager';

const output = { appendLine: jest.fn() } as unknown as OutputChannel;
const commentBlocks = jest.fn();
const getCommentsForPretranslation = jest.fn(async function* (document: TextDocument) {
    yield* commentBlocks(document);
});
const file = (path: string) => ({ toString: () => `file:///project/${path}` }) as Uri;
const source = (path: string) => ({
    uri: file(path), languageId: 'c', version: 1, isDirty: false, isClosed: false, isUntitled: false,
}) as TextDocument;
let registration: Disposable;
let settings: Record<string, unknown>;

function setTabs(...documents: TextDocument[]) {
    const tabs = documents.map(document => ({ input: new TabInputText(document.uri) }));
    const group = { tabs, activeTab: tabs[0] };
    Object.assign(window.tabGroups, { all: [group], activeTabGroup: group });
    const [onTabsChanged] = (window.tabGroups.onDidChangeTabs as jest.Mock).mock.calls[0] ?? [];
    onTabsChanged?.();
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Object.assign(workspace, { isTrusted: true, textDocuments: [] });
    setTabs();
    settings = { enabled: true };
    (workspace.getConfiguration as jest.Mock).mockImplementation(() => ({
        get: (key: string, fallback: unknown) => settings[key] ?? fallback,
    }));
    (workspace.getWorkspaceFolder as jest.Mock).mockReturnValue({ uri: file('') });
    (workspace.fs.stat as jest.Mock).mockResolvedValue({ type: FileType.File, size: 100 });
    (languages.match as jest.Mock).mockReturnValue(0);
    (createComment as jest.Mock).mockResolvedValue({ getCommentsForPretranslation });
    commentBlocks.mockReturnValue([{ comment: 'An example comment' }]);
    (compileBlock as jest.Mock).mockResolvedValue(undefined);
});

afterEach(() => {
    registration.dispose();
    jest.useRealTimers();
});

test.each([[false, true], [true, false]])('does not pretranslate when enabled=%s and trusted=%s', async (enabled, trusted) => {
    settings.enabled = enabled;
    const document = source('src/current.c');
    Object.assign(workspace, { isTrusted: trusted, textDocuments: [document] });
    setTabs(document);
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(10000);
    expect(getCommentsForPretranslation).not.toHaveBeenCalled();
});

test('counts ten seconds per actual editor tab without scanning or opening other files', async () => {
    const first = source('src/first.c');
    const second = source('src/second.c');
    const loadedWithoutTab = source('src/extension-only.c');
    Object.assign(workspace, { textDocuments: [first, second, loadedWithoutTab] });
    setTabs(first);
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(4000);
    setTabs(second, first);
    await jest.advanceTimersByTimeAsync(5999);
    expect(getCommentsForPretranslation).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(getCommentsForPretranslation).toHaveBeenCalledTimes(1);
    expect(getCommentsForPretranslation).toHaveBeenNthCalledWith(1, first, expect.any(Function));
    await jest.advanceTimersByTimeAsync(4000);
    expect(getCommentsForPretranslation).toHaveBeenCalledTimes(2);
    expect(getCommentsForPretranslation).toHaveBeenNthCalledWith(2, second, expect.any(Function));
    expect(workspace.findFiles).not.toHaveBeenCalled();
    expect(workspace.openTextDocument).not.toHaveBeenCalled();
});

test('closing a tab before ten seconds never queues its comments', async () => {
    const document = source('src/briefly-open.c');
    Object.assign(workspace, { textDocuments: [document] });
    setTabs(document);
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(9999);
    setTabs();
    await jest.advanceTimersByTimeAsync(10000);
    expect(getCommentsForPretranslation).not.toHaveBeenCalled();
});

test('closing tabs after ten seconds allows both running and queued documents to finish', async () => {
    const running = source('src/running.c');
    const queued = source('src/queued.c');
    Object.assign(workspace, { textDocuments: [running, queued] });
    setTabs(running, queued);
    commentBlocks.mockReturnValueOnce([{ comment: 'First block' }, { comment: 'Second block' }]);
    let finishFirst!: () => void;
    (compileBlock as jest.Mock).mockReturnValueOnce(new Promise<void>(resolve => { finishFirst = resolve; }));
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(10000);
    expect(getCommentsForPretranslation).toHaveBeenCalledTimes(1);
    expect(compileBlock).toHaveBeenCalledTimes(1);
    Object.assign(running, { isClosed: true });
    Object.assign(queued, { isClosed: true });
    Object.assign(workspace, { textDocuments: [] });
    setTabs();
    finishFirst();
    await jest.advanceTimersByTimeAsync(0);
    expect(getCommentsForPretranslation).toHaveBeenNthCalledWith(2, queued, expect.any(Function));
    expect(compileBlock).toHaveBeenCalledTimes(3);
});

test('false path rules skip matching files and directory descendants; true and unlisted files pass', async () => {
    const legacy = source('src/legacy.c');
    const generated = source('src/generated/nested/file.c');
    const keep = source('src/keep.c');
    const unlisted = source('src/unlisted.c');
    settings.filter = { 'src/legacy.c': false, '**/generated/': false, 'src/keep.c': true };
    Object.assign(workspace, { textDocuments: [legacy, generated, keep, unlisted] });
    setTabs(legacy, generated, keep, unlisted);
    (languages.match as jest.Mock).mockImplementation((selectors: { pattern: RelativePattern }[], document: TextDocument) => {
        const rules = selectors.map(({ pattern }) => pattern.pattern);
        return (document === legacy && rules.includes('src/legacy.c'))
            || (document === generated && rules.includes('**/generated/**/*')) ? 10 : 0;
    });
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(10000);
    expect(languages.match).toHaveBeenNthCalledWith(1, [
        { pattern: expect.objectContaining({ pattern: 'src/legacy.c' }) },
        { pattern: expect.objectContaining({ pattern: 'src/legacy.c/**' }) },
        { pattern: expect.objectContaining({ pattern: '**/generated/**/*' }) },
    ], legacy);
    expect(commentBlocks.mock.calls).toEqual([[keep], [unlisted]]);
});

test('uses merged project settings scoped to each open file', async () => {
    const enabled = source('project-a/src/current.c');
    const disabled = source('project-b/src/current.c');
    const userRules = { '**/generated/': false, '**/vendor/': false };
    const projectRules = { '**/generated/': true, 'src/legacy.c': false };
    Object.assign(workspace, { textDocuments: [enabled, disabled] });
    setTabs(enabled, disabled);
    (workspace.getConfiguration as jest.Mock).mockImplementation((_section: string, resource: Uri) => ({
        get: (key: string, fallback: unknown) => {
            if (key === 'enabled') return resource === disabled.uri ? false : settings.enabled;
            if (key === 'filter') return resource === enabled.uri ? { ...userRules, ...projectRules } : userRules;
            return fallback;
        },
    }));
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(10000);
    expect(workspace.getConfiguration).toHaveBeenCalledWith('commentTranslate.pretranslate', enabled.uri);
    expect(workspace.getConfiguration).toHaveBeenCalledWith('commentTranslate.pretranslate', disabled.uri);
    expect(languages.match).toHaveBeenCalledWith([
        { pattern: expect.objectContaining({ pattern: '**/vendor/**/*' }) },
        { pattern: expect.objectContaining({ pattern: 'src/legacy.c' }) },
        { pattern: expect.objectContaining({ pattern: 'src/legacy.c/**' }) },
    ], enabled);
    expect(commentBlocks.mock.calls).toEqual([[enabled]]);
});

test.each([{}, { maxFileSizeKiB: 512 }])('applies the background file size limit %j before parsing', async (limit) => {
    const document = source('src/large.c');
    settings = { ...settings, ...limit };
    (workspace.fs.stat as jest.Mock).mockResolvedValue({ type: FileType.File, size: 256 * 1024 + 1 });
    Object.assign(workspace, { textDocuments: [document] });
    setTabs(document);
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(10000);
    expect(getCommentsForPretranslation).toHaveBeenCalledTimes('maxFileSizeKiB' in limit ? 1 : 0);
});

test('starts uncached background translation tasks at least two seconds apart', async () => {
    const document = source('src/current.c');
    Object.assign(workspace, { textDocuments: [document] });
    setTabs(document);
    const request = jest.fn().mockResolvedValue('Translated comment');
    (autoMutualTranslate as jest.Mock).mockImplementation((_, __, ___, schedule: TranslateRequestScheduler) => schedule(request));
    (compileBlock as jest.Mock).mockImplementation(async (_, __, ___, translate: typeof autoMutualTranslate) => {
        await Promise.all([translate('First comment'), translate('Second comment')]);
    });
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(10000);
    expect(request).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1999);
    expect(request).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
});

test('switching pretranslation off stops pending requests even if their tab already passed ten seconds', async () => {
    const document = source('src/current.c');
    Object.assign(workspace, { textDocuments: [document] });
    setTabs(document);
    const request = jest.fn().mockResolvedValue('Translated comment');
    (autoMutualTranslate as jest.Mock).mockImplementation((_, __, ___, schedule: TranslateRequestScheduler) => schedule(request));
    (compileBlock as jest.Mock).mockImplementation(async (_, __, ___, translate: typeof autoMutualTranslate) => {
        await Promise.all([translate('First comment'), translate('Second comment')]);
    });
    registration = registerCommentPretranslation(['c'], output);
    await jest.advanceTimersByTimeAsync(10000);
    expect(request).toHaveBeenCalledTimes(1);
    settings.enabled = false;
    const [configChanged] = (workspace.onDidChangeConfiguration as jest.Mock).mock.calls[0];
    configChanged({ affectsConfiguration: (setting: string) => setting === 'commentTranslate.pretranslate' });
    await jest.advanceTimersByTimeAsync(10000);
    expect(request).toHaveBeenCalledTimes(1);
});
