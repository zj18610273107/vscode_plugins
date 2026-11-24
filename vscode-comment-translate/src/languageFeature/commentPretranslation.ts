import {
    Disposable,
    FileType,
    languages,
    OutputChannel,
    RelativePattern,
    TabInputText,
    TextDocument,
    window,
    workspace,
    WorkspaceFolder,
} from 'vscode';
import { createComment } from '../syntax/Comment';
import { compileBlock } from '../syntax/compile';
import { autoMutualTranslate, TranslateRequestScheduler } from '../translate/manager';

const CONFIG_SECTION = 'commentTranslate.pretranslate';
const START_DELAY_MS = 10000;
const REQUEST_INTERVAL_MS = 2000;

function isExcluded(document: TextDocument, folder: WorkspaceFolder, filters: Record<string, boolean>) {
    const patterns = Object.entries(filters ?? {}).flatMap(([rule, enabled]) => {
        const pattern = rule.trim().replace(/^\.\//, '');
        if (enabled !== false || !pattern) return [];
        if (pattern.endsWith('/')) return [`${pattern}**/*`];
        if (pattern === '**' || pattern.endsWith('/**')) return [pattern];
        return [pattern, `${pattern}/**`];
    });
    return languages.match(patterns.map(pattern => ({ pattern: new RelativePattern(folder, pattern) })), document) > 0;
}

export function registerCommentPretranslation(canLanguages: readonly string[], output: OutputChannel): Disposable {
    const supportedLanguages = new Set(canLanguages);
    const tracked = new Map<string, { document: TextDocument; timer: ReturnType<typeof setTimeout> }>();
    let generation = 0;
    let fileQueue = Promise.resolve();
    let requestQueue = Promise.resolve();
    let nextRequestAt = 0;

    function stop() {
        generation++;
        for (const { timer } of tracked.values()) clearTimeout(timer);
        tracked.clear();
    }

    function syncOpenTabs() {
        if (!workspace.isTrusted) {
            stop();
            return;
        }

        // Count only loaded text documents that are actually open in editor tabs.
        const loaded = new Map(workspace.textDocuments.map(doc => [doc.uri.toString(), doc]));
        const open = new Map<string, TextDocument>();
        const groups = window.tabGroups;
        for (const group of [groups.activeTabGroup, ...groups.all]) {
            for (const tab of [group.activeTab, ...group.tabs]) {
                if (!(tab?.input instanceof TabInputText)) continue;
                const key = tab.input.uri.toString();
                const document = loaded.get(key);
                if (document && !document.isClosed && !document.isUntitled && supportedLanguages.has(document.languageId)
                    && workspace.getWorkspaceFolder(document.uri)
                    && workspace.getConfiguration(CONFIG_SECTION, document.uri).get('enabled', false)) {
                    open.set(key, document);
                }
            }
        }

        for (const [key, { document, timer }] of tracked) {
            if (open.get(key) !== document) {
                clearTimeout(timer);
                tracked.delete(key);
            }
        }

        for (const [key, document] of open) {
            if (tracked.has(key)) continue;
            const timer = setTimeout(() => {
                if (tracked.get(key)?.timer !== timer || document.isClosed || document.isDirty) return;
                // Once admitted, this job no longer depends on the tab being open.
                // A closed TextDocument keeps its last synchronized contents.
                const admittedGeneration = generation;
                const version = document.version;
                const isCurrent = () => generation === admittedGeneration && !document.isDirty && document.version === version;
                fileQueue = fileQueue.then(() => pretranslate(document, isCurrent)).catch(() => {
                    if (isCurrent()) output.appendLine('[Comment pretranslation] Could not process an open file.');
                });
            }, START_DELAY_MS);
            tracked.set(key, { document, timer });
        }
    }

    async function pretranslate(document: TextDocument, isCurrent: () => boolean) {
        if (!isCurrent()) return;
        const folder = workspace.getWorkspaceFolder(document.uri);
        if (!folder) return;
        // VS Code merges rules from user, workspace, and workspace-folder settings.
        const config = workspace.getConfiguration(CONFIG_SECTION, document.uri);
        if (!config.get('enabled', false) || isExcluded(document, folder, config.get<Record<string, boolean>>('filter', {}))) return;
        const maxBytes = config.get('maxFileSizeKiB', 256) * 1024;
        const stat = await workspace.fs.stat(document.uri);
        if (!isCurrent() || stat.type !== FileType.File || stat.size > maxBytes) return;

        const scheduleRequest: TranslateRequestScheduler = request => {
            const task = requestQueue.then(async () => {
                if (!isCurrent()) return '';
                const delay = nextRequestAt - Date.now();
                if (delay > 0) await new Promise<void>(resolve => setTimeout(resolve, delay));
                if (!isCurrent()) return '';
                nextRequestAt = Date.now() + REQUEST_INTERVAL_MS;
                return request();
            });
            requestQueue = task.then(() => undefined, () => undefined);
            return task;
        };

        const comment = await createComment();
        if (!isCurrent()) return;
        for await (const block of comment.getCommentsForPretranslation(document, isCurrent)) {
            if (!isCurrent()) return;
            await compileBlock(block, document.languageId, undefined, (text, options, persist) =>
                autoMutualTranslate(text, options, persist, scheduleRequest),
            );
        }
    }

    function restart() {
        stop();
        syncOpenTabs();
    }

    syncOpenTabs();
    return Disposable.from(
        new Disposable(stop),
        window.tabGroups.onDidChangeTabs(syncOpenTabs),
        workspace.onDidOpenTextDocument(syncOpenTabs),
        workspace.onDidCloseTextDocument(syncOpenTabs),
        workspace.onDidChangeWorkspaceFolders(restart),
        workspace.onDidGrantWorkspaceTrust(restart),
        workspace.onDidChangeConfiguration(event => {
            const settings = ['pretranslate', 'source', 'sourceLanguage', 'targetLanguage', 'mutualTranslate', 'multiLineMerge', 'ignore', 'maxTranslationLength'];
            if (settings.some(key => event.affectsConfiguration(`commentTranslate.${key}`))) {
                restart();
            }
        }),
    );
}
