import { MarkdownString, Range, TextDocument } from "vscode";

// Hover markdown only allows color and background-color on a span, so make the
// command link look like a button with the theme's button colors.
function button(label: string, command: string, args: object, tooltip: string): string {
    return `[<span style="color:var(--vscode-button-foreground);background-color:var(--vscode-button-background);">&nbsp;${label}&nbsp;</span>](command:${command}?${encodeURIComponent(
        JSON.stringify(args)
    )} "${tooltip}")`;
}

// Continuation lines carry the source indentation while the first line does
// not (the range starts at "/*", or the translator trims it). Strip the common
// indentation of the source lines, so " * " lines stay aligned under "/*".
function alignIndent(text: string, range: Range, document: TextDocument): string {
    const indent = document.lineAt(range.start.line).text.slice(0, range.start.character);
    if (!text.includes("\n") || indent.trim()) return text;

    let common: string | undefined;
    for (const line of (indent + document.getText(range)).split("\n")) {
        if (!line.trim()) continue;
        const lead = line.slice(0, line.length - line.trimStart().length);
        if (common === undefined) common = lead;
        while (!lead.startsWith(common)) common = common.slice(0, -1);
    }
    const prefix = common ?? "";
    if (!prefix) return text;
    return text.split("\n").map(line => line.startsWith(prefix) ? line.slice(prefix.length) : line).join("\n");
}

export function createTranslationMarkdown(
    translatedText: string,
    languageId: string
): MarkdownString {
    const md = new MarkdownString();
    md.appendCodeblock(translatedText.replace(/\r\n/g, "\n"), languageId);
    return md;
}

export function createHoverMarkdownString(
    translatedText: string,
    humanizeText: string | undefined,
    uri: string,
    range: Range,
    document: TextDocument,
    bilingual?: boolean
): { md: MarkdownString, header: MarkdownString } {
    const base64TranslatedText = Buffer.from(translatedText).toString("base64");
    const space = "&nbsp;&nbsp;";
    // bugfix: JSON.stringify Range会变成数组。 传到下游会有问题。
    const rangeArg = { start: range.start, end: range.end };

    const buttons: string[] = [];
    // undefined: not a comment, no button. true: shown, click to hide.
    if (bilingual !== undefined) {
        buttons.push(button(bilingual ? "收起浏览" : "注释浏览", "commentTranslate._toggleBilingual",
            { uri, range: rangeArg }, "Toggle Line-by-line Translation"));
    }
    buttons.push(button("选中", "commentTranslate._addSelection", { range: rangeArg }, "Add Selection"));
    buttons.push(button("替换", "commentTranslate._replaceRange",
        { uri, range: rangeArg, text: base64TranslatedText }, "Replace"));

    const header = new MarkdownString(buttons.join(space));
    header.isTrusted = true;
    header.supportHtml = true;

    let showText = alignIndent(translatedText, range, document);
    if (humanizeText) {
        showText = `${humanizeText} => ${showText}`;
    }
    let md = createTranslationMarkdown(showText, document.languageId);
    if (!translatedText) {
        md = new MarkdownString(
            `**Translate Error**: Check [OutputPannel](command:commentTranslate._openOutputPannel "open output pannel") for details.`
        );
        md.isTrusted = true;
    }

    return { header, md };
}
