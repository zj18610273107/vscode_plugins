import { BaseTranslate } from "./baseTranslate";
import {
    ITranslateOptions,
    encodeMarkdownUriComponent,
} from "comment-translate-manager";
const { translate } = require("bing-translate-api");

// bing-translate-api 2.x sends an Edge UA ("Edg/..."), which Bing now
// rejects with 403. Upstream v4.3.1 fixed it by dropping the Edge token.
const USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

//免费API https://github.com/Selection-Translator/translation.js/tree/master/src
export class BingTranslate extends BaseTranslate {
    override readonly maxLen = 1000;
    async _translate(
        content: string,
        { from = "auto", to = "auto" }: ITranslateOptions
    ): Promise<string> {
        const request = () => translate(content, this._langMap(from),
            this._langMap(to), false, false, USER_AGENT);
        let res;
        try {
            res = await request();
        } catch (e) {
            // bing-translate-api throws a TypeError when the request gets no
            // response at all, e.g. a failed TLS handshake. Retry once.
            if (!(e instanceof TypeError)) throw e;
            res = await request();
        }
        // console.log(res);
        return res.translation;
    }

    _langMap(src: string) {
        let langMaps: Map<string, string> = new Map([
            ["auto", "auto-detect"],
            ["zh-CN", "zh-Hans"],
            ["zh-TW", "zh-Hant"],
        ]);

        if (langMaps.has(src)) {
            return langMaps.get(src);
        }
        return src;
    }

    link(
        content: string,
        { to = "auto", from = "auto" }: ITranslateOptions
    ): string {
        // [fix] 参数变化zh-cn -> zh-CN。
        // let [first, last] = to.split('-');
        // if (last) {
        //     last = last.toLocaleUpperCase();
        //     to = `${first}-${last}`;
        // }

        // https://cn.bing.com/translator/?ref=TThis&text=good&from=en&to=es
        let str = `https://www.bing.com/translator/?text=${encodeMarkdownUriComponent(
            content
        )}&from=${this._langMap(from)}&to=${this._langMap(to)}`;
        return `[Bing](${str})`;
    }
}
