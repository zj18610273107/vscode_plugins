const vscode = require('vscode');
const claude = require('./claude');
const codex = require('./codex');

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
	context.subscriptions.push(
		vscode.commands.registerCommand(
			'easyClaude.sendSelectedCode',
			() => claude.sendSelectedCode(true)
		),
		vscode.commands.registerCommand(
			'easyClaude.sendSelectedCodeWithoutPrefix',
			() => claude.sendSelectedCode(false)
		),
		vscode.commands.registerCommand(
			'codex.sendSelectedCode',
			() => codex.sendSelectedCode(true)
		),
		vscode.commands.registerCommand(
			'codex.sendSelectedCodeWithoutPrefix',
			() => codex.sendSelectedCode(false)
		),
		vscode.commands.registerCommand(
			'easyClaude.sendFilePath',
			(uri, uris) => sendFilePaths(claude.sendFilePaths, uri, uris)
		),
		vscode.commands.registerCommand(
			'codex.sendFilePath',
			(uri, uris) => sendFilePaths(codex.sendFilePaths, uri, uris)
		),
		vscode.commands.registerCommand(
			'codex.smartTerminalPaste',
			() => smartTerminalPaste()
		),
		vscode.window.registerUriHandler({
			handleUri: (uri) => codex.handleCodeBlockCopyUri(uri),
		})
	);
}

function sendFilePaths(send, uri, uris) {
	// Explorer passes the clicked item and the whole selection; the palette passes nothing.
	const editor = vscode.window.activeTextEditor;
	let targets = [];

	if (Array.isArray(uris) && uris.length)
		targets = uris;
	else if (uri instanceof vscode.Uri)
		targets = [uri];
	else if (editor)
		targets = [editor.document.uri];

	if (!targets.length) {
		vscode.window.showWarningMessage('请先在资源管理器中选择文件或文件夹。');
		return;
	}

	return send(targets.map((target) => vscode.workspace.asRelativePath(target, false)));
}

function smartTerminalPaste() {
	// User keybindings ignore the contributed when clause, so check the mode here too.
	if (vscode.workspace.getConfiguration('codeSelected').get('cli', 'claude') !== 'codex')
		return vscode.commands.executeCommand('workbench.action.terminal.paste');

	return codex.smartTerminalPaste();
}

function deactivate() {}

module.exports = {
	activate,
	deactivate,
};
