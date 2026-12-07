import {
    CodeLens,
    commands,
    EventEmitter,
    ExtensionContext,
    languages,
    Position,
    Range,
    TextDocument,
    TextDocumentContentChangeEvent,
    window,
    workspace,
} from "vscode";
import { ICommentBlock } from "../interface";
import { createComment } from "../syntax/Comment";
import { compileBlock } from "../syntax/compile";
import { usePlaceholderCodeLensProvider } from "./codelen";
import { CommentDecoration } from "./commentDecoration";

// Show the translation of each line right under it, for one comment block
// toggled from the hover. Every line keeps its own translation, so
// multiLineMerge is ignored here.
class BilingualDecoration extends CommentDecoration {
    protected _compile() {
        return compileBlock(this._block, this._currDocument.languageId, undefined, undefined, false);
    }

    dispose() {
        super.dispose();
        const lines = this._contentDecorations.map((decoration) => decoration.range.start.line);
        usePlaceholderCodeLensProvider().remove(this._currDocument, lines);
    }
}

// Shown blocks, keyed by `${uri}~${start line}`.
const shownBlocks = new Map<string, BilingualDecoration>();
const codeLensChanged = new EventEmitter<void>();

function blockKey(uri: string, line: number) {
    return `${uri}~${line}`;
}

export function canShowBilingual(block: ICommentBlock): boolean {
    return !!block.isComment && !!block.tokens?.length;
}

export function isBilingualShown(uri: string, range: Range): boolean {
    return shownBlocks.has(blockKey(uri, range.start.line));
}

function hide(key: string) {
    shownBlocks.get(key)?.dispose();
    shownBlocks.delete(key);
    codeLensChanged.fire();
}

function hideBlocks(uri: string, filter: (decoration: BilingualDecoration) => boolean = () => true) {
    shownBlocks.forEach((decoration, key) => {
        if (key.startsWith(`${uri}~`) && filter(decoration)) {
            hide(key);
        }
    });
}

// Placeholder lines are fixed line numbers and do not follow edits. A change
// that touches the block, or adds/removes lines above it, misaligns them.
function shiftsBlock(change: TextDocumentContentChangeEvent, range: Range): boolean {
    const { start, end } = change.range;
    if (start.line > range.end.line) return false;
    if (end.line >= range.start.line) return true;
    const lineDelta = change.text.split("\n").length - 1 - (end.line - start.line);
    return lineDelta !== 0;
}

async function toggleBilingual({ uri, range }: { uri: string, range: Range }) {
    // The uri passed through a command link may come back decoded.
    const document = workspace.textDocuments.find((doc) => {
        return decodeURIComponent(doc.uri.toString()) === decodeURIComponent(uri);
    });
    if (!document) return;

    const key = blockKey(document.uri.toString(), range.start.line);
    if (shownBlocks.has(key)) {
        hide(key);
        return;
    }

    const comment = await createComment();
    const block = await comment.getComment(document, new Position(range.start.line, range.start.character));
    // Clicked twice while parsing: the first click already shows it.
    if (!block || !canShowBilingual(block) || shownBlocks.has(key)) return;
    shownBlocks.set(key, new BilingualDecoration(block, document));
    codeLensChanged.fire();
}

// A clickable "收起浏览" above each shown block, so it can be hidden without
// opening the hover again. Not below it: that place may hold the last line's
// translation, and the code right after the block would touch the button.
function provideHideCodeLenses(document: TextDocument): CodeLens[] {
    const uri = document.uri.toString();
    const lenses: CodeLens[] = [];
    shownBlocks.forEach((decoration, key) => {
        if (!key.startsWith(`${uri}~`)) return;
        const { range } = decoration.block;
        lenses.push(new CodeLens(new Range(range.start, range.start), {
            title: "收起浏览",
            command: "commentTranslate._toggleBilingual",
            arguments: [{ uri, range }],
        }));
    });
    return lenses;
}

// Set the decorations and placeholder lines again, e.g. after the browse mode
// cleared all placeholder lines.
export function reflashBilingual() {
    shownBlocks.forEach((decoration) => decoration.reflash());
}

export function registerBilingual(context: ExtensionContext) {
    context.subscriptions.push(
        commands.registerCommand("commentTranslate._toggleBilingual", toggleBilingual),
        languages.registerCodeLensProvider({ scheme: "file" }, {
            onDidChangeCodeLenses: codeLensChanged.event,
            provideCodeLenses: provideHideCodeLenses,
        }),
        // A hidden editor loses its decorations; set them again when it shows up.
        window.onDidChangeVisibleTextEditors(reflashBilingual),
        workspace.onDidChangeTextDocument((e) => {
            hideBlocks(e.document.uri.toString(), (decoration) => {
                return e.contentChanges.some((change) => shiftsBlock(change, decoration.block.range));
            });
        }),
        workspace.onDidCloseTextDocument((doc) => hideBlocks(doc.uri.toString())),
    );
}
