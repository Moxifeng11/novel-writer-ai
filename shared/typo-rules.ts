/**
 * typo-rules.ts — 常见错别字对照表（纯数据 + 纯函数）
 *
 * 设计取向：宁可漏报也不误报。表里只收「几乎一定是错」的成对错词
 * （如「既使→即使」），不做「的/得/地」这类字符出现即判错的启发式——
 * 字符出现是正常用字，不等于混用。
 *
 * 原先这张表内嵌在 shared/manuscript-precheck.ts，质量评分内核
 * （engine/writing-quality-engine.ts 与 engine/quality/quality-score-engine.ts）
 * 各自复制了一份字符类启发式，导致任何正常中文都被判用字问题。
 * 现统一收口到此文件，评分与发布前体检共用同一份规则。
 */

/** 一条错别字命中：错误写法、正确写法、在原文中的起始下标 */
export interface TypoHit {
    /** 错误写法（表中左项） */
    wrong: string;
    /** 正确写法（表中右项） */
    right: string;
    /** 在输入文本中的起始下标 */
    index: number;
}

/** 错别字对：写错的 → 正确写法（只收「几乎一定是错」的组合） */
export const TYPO_PAIRS: readonly (readonly [string, string])[] = [
    ['既使', '即使'], ['以经', '已经'], ['按装', '安装'], ['必竟', '毕竟'], ['即然', '既然'],
    ['一但', '一旦'], ['再所难免', '在所难免'], ['迫不急待', '迫不及待'],
    ['一股作气', '一鼓作气'], ['题纲', '提纲'], 
    ['松驰', '松弛'], ['精萃', '精粹'], ['冒然', '贸然'], ['道貌暗然', '道貌岸然'],
    ['迫在眉捷', '迫在眉睫'], ['风糜', '风靡'], ['竞竞业业', '兢兢业业'], ['严竣', '严峻'],
    ['渲泄', '宣泄'], ['沉缅', '沉湎'], ['针贬', '针砭'], ['寒喧', '寒暄'], ['妥贴', '妥帖'],
    ['肆业', '肄业'], ['摧眠', '催眠'], ['幅射', '辐射'], ['九宵', '九霄'], ['偏辟', '偏僻'],
    ['既往不究', '既往不咎'], ['谈笑风声', '谈笑风生'], ['人情事故', '人情世故'],
    ['鬼鬼崇崇', '鬼鬼祟祟'], ['不径而走', '不胫而走'], ['心无旁鹜', '心无旁骛'],
    ['插科打浑', '插科打诨'], ['沤心沥血', '呕心沥血'], ['杀戳', '杀戮'], ['相形见拙', '相形见绌'],
    ['一如继往', '一如既往'], ['再接再励', '再接再厉'], ['走头无路', '走投无路'],
    ['美仑美奂', '美轮美奂'], ['金榜提名', '金榜题名'], ['默守成规', '墨守成规'],
    // AR77 缺陷 216：删掉三对「争议/合法表达」——
    //   ['不能自己','不能自已']  「他不能自己站起来」是合法表达（无法独自），
    //                            只有「不能自已」才是成语（无法自控），且必须后接地/得
    //   ['做为','作为']          口语与历史文里「做为」并非错字
    //   ['帐号','账号']          两岸用词差异，不是错别字
    ['饮鸠止渴', '饮鸩止渴'], ['鞭辟入理', '鞭辟入里'],
    ['汉流浃背', '汗流浃背'],
];

/**
 * 需要**上下文约束**才成立的错别字对（AR77 缺陷 216）。
 *
 * `不能自己` 有两个用法：
 * - 「他不能自己站起来」= 无法独自 → **合法**，不该报
 * - 「他激动得不能自己」= 无法自控 → 才是「不能自已」
 *
 * 判据：后面紧跟「地/得/了」或句末标点时才算错（成语用法），
 * 后面紧跟动词（站起来/决定/完成）时是合法表达。
 */
const CONTEXT_CONSTRAINED_TYPOS: Array<{
    wrong: string;
    right: string;
    /** 只有「错误写法」后面匹配这个正则时才算错 */
    mustFollow: RegExp;
}> = [
    { wrong: '不能自己', right: '不能自已', mustFollow: /^[\s]*[。！？…，；、地得了]/ },
];

/**
 * 扫描文本中的常见错别字。
 *
 * 逐对做字面量 indexOf，同一错误写法出现多次会各报一条；
 * 结果按起始下标升序排列，便于调用方按阅读顺序展示。
 *
 * @param text 待扫描文本（正文或章节全文）
 * @returns 命中列表；无命中返回空数组
 */
export function findCommonTypos(text: string): TypoHit[] {
    const hits: TypoHit[] = [];
    for (const [wrong, right] of TYPO_PAIRS) {
        let from = 0;
        for (;;) {
            const at = text.indexOf(wrong, from);
            if (at < 0) break;
            hits.push({ wrong, right, index: at });
            from = at + wrong.length;
        }
    }
    // 上下文约束项：只有后接「地/得/了/句末标点」时才算错（AR77 缺陷 216）
    for (const { wrong, right, mustFollow } of CONTEXT_CONSTRAINED_TYPOS) {
        let from = 0;
        for (;;) {
            const at = text.indexOf(wrong, from);
            if (at < 0) break;
            const tail = text.slice(at + wrong.length);
            if (mustFollow.test(tail)) {
                hits.push({ wrong, right, index: at });
            }
            from = at + wrong.length;
        }
    }
    return hits.sort((a, b) => a.index - b.index);
}
