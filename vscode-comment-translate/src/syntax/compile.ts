import humanizeString = require("humanize-string");
import { getConfig } from "../configuration";
import { autoMutualTranslate, translateManager } from "../translate/manager";
import { hasEndMark, isLowerCase, isUpperCase } from "../util/string";
import { ICommentBlock, ICommentToken, ITranslatedText } from "../interface";
import { isCode } from './isCode';



function ignoreStringTag(tokens: ICommentToken[], regular: string) {
    if (regular) {
        return tokens.map(item => {
            let { ignoreStart = 0, ignoreEnd = 0, text } = item;
            const validText = text.slice(ignoreStart, text.length - ignoreEnd);
            let match = validText.match('^' + regular);
            if (match && match.length) {
                ignoreStart += match[0].length;
            }
            item.ignoreStart = ignoreStart;

            let endMatch = validText.match('\\s+$');
            if (endMatch && endMatch.length) {
                ignoreEnd += endMatch[0].length;
            }
            item.ignoreEnd = ignoreEnd;

            return item;
        });
    }
    return tokens;
}

function humanize(originText: string) {
    const needHumanize = !/\s/.test(originText.trim());
    if (needHumanize) {
        // Converted to natural language
        return humanizeString(originText);
    }
    return '';
}

// Tabs or runs of spaces inside a line, e.g. between aligned columns.
const GAP_RE = /(\s{2,}|\t)/;

// Translate each line and keep its gaps. Translation services drop or resize
// them, so only the text between the gaps is sent, one piece per line.
async function translateLines(
    lines: string[],
    translate: (text: string) => Promise<string>,
): Promise<string> {
    const rows = lines.map(line => line.split(GAP_RE));
    // A line without gaps is sent whole. Otherwise skip the gaps themselves and
    // the pieces without a word, e.g. numbers and table borders.
    const isSource = (piece: string, row: string[]) =>
        row.length === 1 || /\p{L}{2}/u.test(piece);
    const sources = rows.flatMap(row => row.filter(piece => isSource(piece, row)));
    if (sources.length === 0) return lines.join('\n');

    const translated = await translate(sources.join('\n'));
    if (!translated) return translated;

    let results = sources.length > 1 ? translated.split('\n') : [translated];
    if (results.length !== sources.length) {
        // Some translation services merge multiline input into fewer lines.
        // Translate each piece separately so comment formatting can be restored.
        const settled = await Promise.allSettled(sources.map(text => translate(text)));
        // Keep the source piece when its translation fails, e.g. Bing cannot
        // translate a bare identifier.
        results = settled.map((res, i) => {
            return res.status === 'fulfilled' && res.value ? res.value : sources[i];
        });
        // Keep the merged translation if all fail, unless it lacks the pieces
        // that were not sent.
        const allFailed = settled.every(res => res.status === 'rejected' || !res.value);
        if (allFailed && rows.every(row => row.length === 1)) return translated;
    }

    let next = 0;
    return rows
        .map(row => row.map(piece => isSource(piece, row) ? results[next++] : piece).join(''))
        .join('\n');
}

function combineLine(texts: string[]) {
    let combined: boolean[] = []; // 标记被合并行。 便于翻译后重新组合
    let combinedTexts = texts.reduce<string[]>((prev, curr, index) => {
        let lastIndex = combined.lastIndexOf(false);
        combined[index] = false;
        if (prev.length > 0) {
            let last = prev[lastIndex];
            if (isUpperCase(last) && hasEndMark(last) && isLowerCase(curr)) {
                // If it can be merged, merge to the previous row
                prev[lastIndex] = last + ' ' + curr;
                //The current line is blank, but the blank placeholder remains
                curr = '';
                combined[index] = true;
            }
        }
        prev.push(curr);
        return prev;
    }, []);

    return { combined, combinedTexts };
}


function getIgnoreRegular(languageId: string) {
    const ignore = getConfig<{ languageId: string, regular: string }[]>('ignore');
    if (!ignore) return '';
    let { regular = '' } = ignore.find(item => {
        return item.languageId.split(',').some((text => text.trim() === languageId));
    }) || {};
    return regular;
}

export async function compileBlock(
    block: ICommentBlock,
    languageId: string,
    targetLanguage?: string,
    translate = autoMutualTranslate,
    multiLineMerge = getConfig<boolean>('multiLineMerge'),
): Promise<ITranslatedText> {

    let translatedText: string;
    let targets: string[] = [];
    let texts: string[] = [];
    let combined: boolean[] = []; // Marked as merged rows for easy regrouping after translation
    let humanizeText: string = '';
    const { comment: originText } = block;
    let { tokens } = block;
    const request = (text: string) => translate(text, { to: targetLanguage }, true);

    if (!tokens) {
        // No tokens means select translation or single word translation, only need to produce simple results
        humanizeText = humanize(originText);
        translatedText = await translateLines([humanizeText || originText], request);
    } else {
        // Tokens represent comments, strings, and need to be structured

        // Regular ignore partial structure content
        let regular = getIgnoreRegular(languageId) || '[\\s|/]+';
        tokens = ignoreStringTag(tokens, regular);

        // Detect which lines are code and mark them to be ignored
        const codeTexts = tokens.map(({ text, ignoreStart = 0, ignoreEnd = 0 }) => {
            return text.slice(ignoreStart, text.length - ignoreEnd).trim();
        });
        const codeFlags = await isCode(codeTexts, languageId);
        for (let i = 0; i < tokens.length; i++) {
            if (codeFlags[i]) {
                tokens[i].ignoreStart = tokens[i].text.length;
                tokens[i].ignoreEnd = 0;
            }
        }

        // Get the string to be translated.
        texts = tokens.map(({ text, ignoreStart = 0, ignoreEnd = 0 }) => {
            return text.slice(ignoreStart, text.length - ignoreEnd).trim();
        });

        // When multiline merge is enabled, multiple lines in a valid string are merged into the same line.
        if (multiLineMerge) {
            let res = combineLine(texts);
            combined = res.combined;
            texts = res.combinedTexts;
        }

        // Filter blank lines to solve the problem of partial translation source, multi-line blank compression.
        let validTexts = texts.filter(text => {
            return text.length > 0;
        });
        let validText = validTexts.join('\n');
        let validTextLen = validText.length;

        // When there is no string to translate, the empty string is displayed directly, skipping the translation process.
        if (validTextLen === 0) {
            translatedText = originText;
        } else {
            // 只有1行，并且符合大小切换
            if (tokens.length === 1) {
                humanizeText = humanize(validText);
            }
            translatedText = await translateLines(humanizeText ? [humanizeText] : validTexts, request);

            if (tokens.length === 1 && translatedText.includes('\n')) {
                const { text, ignoreStart = 0, ignoreEnd = 0 } = tokens[0];
                translatedText = text.slice(0, ignoreStart) + translatedText + text.slice(text.length - ignoreEnd);
            }

            // Reassemble the translation results to restore the filtered matches when translated, such as/* //, etc.
            targets = translatedText.split('\n');
            if (translatedText && validTexts.length === targets.length) {
                let translated = [];
                for (let i = 0, j = 0; i < tokens.length; i++) {
                    const { text, ignoreStart = 0, ignoreEnd = 0 } = tokens[i];
                    const translateText = texts[i];
                    let targetText = '';
                    if (translateText.length > 0) {
                        targetText = targets[j];
                        j += 1;
                    }
                    // Merged rows skipped
                    if (targetText === '' && combined[i]) {
                        continue;
                    }
                    const startText = text.slice(0, ignoreStart);
                    const endText = text.slice(text.length - ignoreEnd);
                    translated.push(startText + targetText + endText);
                }
                translatedText = translated.join('\n');
            }
        }
    }

    return {
        translatedText,
        humanizeText,
        targets,
        texts,
        combined,
        translateLink: translateManager.link(humanizeText || originText)
    };
}
