
jest.mock("../../../src/configuration", () => {
    return {
        getConfig: jest.fn(),
    };
});

jest.mock("../../../src/extension", () => {
    return {
        ctx: {}
    }
});

import { Comment } from "../../../src/syntax/Comment";
import { Uri } from "vscode";
import { createTextDocument } from "jest-mock-vscode";
import { codeData } from "../../fixtures/codes";
import { compileBlock } from "../../../src/syntax/compile";
import { ICommentBlock } from "../../../src/interface";
import { getConfig } from '../../../src/configuration';
import { mockTextMateService } from '../mocks';
import { autoMutualTranslate } from "../../../src/translate/manager";


jest.mock("../../../src/translate/manager", () => {
    return {
        translateManager: {
            translate: jest.fn(),
            link: jest.fn()
        },
        autoMutualTranslate: jest.fn()
    }
});

let ignoreConfig = [
    {
        "languageId": "javascript,typescript,javascriptreact,typescriptreact",
        "regular": "[\\*\\s]+"
    },
    {
        "languageId": "dart",
        "regular": "[\\s|/]+"
    },
    {
        "languageId": "rust",
        "regular": "[\\s|/]+"
    }
];


describe("Comment", () => {
    let comment: Comment;
    beforeAll(async () => {
        let textMateService = await mockTextMateService();
        comment = new Comment(textMateService);
    });

    test.each(codeData)("Documents should be compiled comment correctly:【$name】", async (item) => {
        let uri = Uri.file(item.name);
        let curr_doc = createTextDocument(uri, item.code, item.languageId);
        let blocks = await comment.getAllComment(curr_doc, "comment");

        (getConfig as jest.Mock).mockImplementation((key: string) => {
            switch (key) {
                case "multiLineMerge":
                    return item.multiLineMerge;
                case "ignore":
                    return ignoreConfig;
                default:
                    return;
            }
        });

        expect(blocks).toMatchSnapshot();
        // 注释翻译区域，需要同实际翻译内容区域一致。确定拆分块正常
        expect(blocks?.length).toEqual(item.translated.length);

        if (blocks && blocks.length > 0) {
            let blocksTasks = blocks.map(async (block, index) => {
                (autoMutualTranslate as jest.Mock).mockResolvedValueOnce(item.translated[index]);
                let res = await compileBlock(block, item.languageId);
                expect(res).toMatchSnapshot();
            });

            await Promise.all(blocksTasks);
        }

    });

    describe("Gaps inside a line", () => {
        const words: Record<string, string> = {
            'Likes:': '点赞：',
            'Args:': '参数：',
            'None': '无',
            'Total Accepted:': '总接受数：',
        };
        const lines = [' * Likes:    18467', ' * Args:\tNone', ' *', ' * 0       8'];
        const compile = (texts: string[], translate: (text: string) => Promise<string>) => {
            (getConfig as jest.Mock).mockReturnValue(undefined);
            const tokens = texts.map(text => ({ text, ignoreStart: 2 }));
            const block = { comment: texts.join('\n'), tokens } as unknown as ICommentBlock;
            return compileBlock(block, 'plaintext', 'zh-CN', translate, false);
        };

        test("Spaces and tabs are kept without sending them", async () => {
            const translate = jest.fn(async (text: string) => {
                return text.split('\n').map(line => words[line]).join('\n');
            });
            const res = await compile(lines, translate);

            expect(translate).toHaveBeenCalledTimes(1);
            expect(translate.mock.calls[0][0]).toBe('Likes:\nArgs:\nNone');
            expect(res.targets).toEqual(['点赞：    18467', '参数：\t无', '0       8']);
            expect(res.translatedText).toBe(' * 点赞：    18467\n * 参数：\t无\n *\n * 0       8');
        });

        test("Gaps are kept when the service merges lines", async () => {
            const res = await compile(lines, async text => words[text] ?? '合并的译文');

            expect(res.targets).toEqual(['点赞：    18467', '参数：\t无', '0       8']);
        });

        test("Nothing is lost when the retries fail", async () => {
            const res = await compile(lines, async text => text.includes('\n') ? '合并的译文' : '');

            expect(res.translatedText).toBe(lines.join('\n'));
        });

        test("A single line keeps its gap", async () => {
            const res = await compile([' * Total Accepted:    6.5M'], async text => words[text]);

            expect(res.translatedText).toBe(' * 总接受数：    6.5M');
        });
    });
});
