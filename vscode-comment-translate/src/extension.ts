/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */
'use strict';

import { Disposable, ExtensionContext, window, workspace } from 'vscode';
import { registerCommands } from './command/command';
// import { mouseToSelect } from './command/select';
import { showHoverStatusBar, showTargetLanguageStatusBarItem } from './configuration';
import { registerHover } from './languageFeature/hover';
import { AliTranslate } from './plugin/translateAli';
import { ITranslateRegistry } from 'comment-translate-manager';
import { createComment } from './syntax/Comment';
import { commentDecorationManager } from './languageFeature/decoration';
import { getCanLanguageIds } from './util/ext';
import { registerCompletion } from './languageFeature/completion';
import { finishPretranslationCache, getUserLanguage, initTranslate } from './translate/manager';
import { registerChatParticipant } from './copilot/translate';
import { cleanupVariableCompletionByUri } from './command/replaceSelections';
import { conciseDecorationManager } from './languageFeature/concise';
import { registerMarkdownPreview } from './languageFeature/markdownPreview';
import { registerCommentPretranslation } from './languageFeature/commentPretranslation';
import { registerBilingual } from './languageFeature/bilingual';

export let outputChannel = window.createOutputChannel('Comment Translate');


export let ctx: ExtensionContext;
let commentPretranslation: Disposable | undefined;

export async function activate(context: ExtensionContext) {
    ctx = context;

    // Languages capable of parsing comments via TextMate
    let canLanguages: string[] = await getCanLanguageIds();
    let translateManager = initTranslate(context);
    translateManager.onTranslate(e => {
        outputChannel.append(e);
    });

    createComment();
    registerCommands(context);
    registerBilingual(context);
    registerHover(context, canLanguages);
    registerCompletion(context, canLanguages);
    registerChatParticipant(context);
    conciseDecorationManager.register(context, canLanguages);
    registerMarkdownPreview(context);
    commentPretranslation = registerCommentPretranslation(canLanguages, outputChannel);
    context.subscriptions.push(commentPretranslation);

    context.subscriptions.push(...commentDecorationManager.showBrowseCommentTranslate(canLanguages));
    context.subscriptions.push(workspace.onDidCloseTextDocument((doc) => {
        cleanupVariableCompletionByUri(doc.uri.toString());
    }));
    // 注册状态图标
    let hoverBar = await showHoverStatusBar();

    let userLanguage = getUserLanguage();
    let targetBar = await showTargetLanguageStatusBarItem(userLanguage);
    context.subscriptions.push(targetBar, hoverBar, outputChannel);
    // mouseToSelect(context);

    // Exposing Translation Plugins
    return {
        extendTranslate: function (registry: ITranslateRegistry) {
            registry('ali.cloud', AliTranslate);
        }
    }
}

export function deactivate() {
    commentPretranslation?.dispose();
    return finishPretranslationCache();
}
