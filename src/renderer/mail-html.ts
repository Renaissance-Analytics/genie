/**
 * A MAIL'S HTML, MADE SAFE TO LOOK AT (Tynn #1247). An app's mail is anybody's markup. Three walls, each enough on its own
 * for what it holds:
 *  - the frame it is drawn in (components/MailPreview.tsx) runs no script and has no part in Genie's page;
 *  - the document's own policy, below, lets no address be loaded, only what is written into the document;
 *  - the document is built anew here: the mail is read by the browser's own parser, which runs and loads nothing, and only
 *    what is on the lists below is written out again, every text and value escaped.
 *
 * A remote picture is left out and named (`remote`); it is drawn once it is handed in as data (`pictures`).
 */
const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";
/** On a phone the scroll bar takes no room: with one the mail would have 375 of its 390 px. */
const NO_BAR = '@layer{html{scrollbar-width:none!important}}';
/** Under the mail's own styles: paper, since mails are written for it; and a wide picture fits the page. */
const PAPER = 'html{background:#fff;color:#111;color-scheme:light}body{margin:16px;font:14px/1.5 system-ui,sans-serif;overflow-wrap:break-word}img{max-width:100%}';

/**
 * THE ADDRESS OF A LINK, at the bottom edge of the frame while the mouse or the keyboard is on it (Tynn #498): a tip would cover the mail.
 * The mail cannot write the element (it is on no list below), nor restyle it: `!important` in an earlier layer wins over every later
 * rule, and one without a name cannot be added to. A link that moves under the mouse would take it along, so it does not.
 */
const ADDRESS = '@layer{genie-address{display:none!important}a:hover>genie-address,a:focus-visible>genie-address{all:initial!important;display:block!important;position:fixed!important;left:0!important;bottom:0!important;z-index:2147483647!important;box-sizing:border-box!important;max-width:100%!important;max-height:50%!important;overflow:hidden!important;padding:4px 8px!important;background:#18181b!important;color:#fafafa!important;font:12px/1.4 ui-monospace,monospace!important;overflow-wrap:anywhere!important;text-align:left!important;pointer-events:none!important;user-select:none!important}a:hover,a:focus-visible{transform:none!important;filter:none!important;backdrop-filter:none!important;perspective:none!important;contain:none!important;will-change:auto!important}}';

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));
const KEPT = words('a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q s samp section small span strike strong sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr');
/** Gone with everything in them. Any other element goes, and what is in it stays. */
const DROPPED = words('script style title iframe frame frameset noframes noembed object embed applet noscript template svg math audio video canvas select textarea xmp plaintext');
const VOID = words('br col hr img wbr');
const ATTRIBUTES = words('align alt bgcolor border cellpadding cellspacing class color colspan dir face height hspace id lang nowrap rowspan size span start type valign vspace width');
const PICTURE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]*$/i;

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** CSS with no import and no address in it; a picture written into it stays. */
function quietCss(css: string): string {
    const loads = /@import|url\(/gi;
    let out = '', at = 0;
    for (let m = loads.exec(css); m; m = loads.exec(css)) {
        out += css.slice(at, m.index);
        const isUrl = m[0].length === 4;
        const end = css.indexOf(isUrl ? ')' : ';', loads.lastIndex);
        if (end === -1) return out;
        if (isUrl) out += PICTURE.test(css.slice(loads.lastIndex, end).trim().replace(/^["']|["']$/g, '')) ? css.slice(m.index, end + 1) : 'none';
        at = end + 1;
        loads.lastIndex = at;
    }
    return out + css.slice(at);
}

/** Where a link leads, when that is the web; else null. */
function webAddress(href: string | null): string | null {
    try {
        const url = new URL((href ?? '').trim());
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
    } catch {
        return null;
    }
}

function contentId(src: string): string {
    try { return decodeURIComponent(src.slice(4)); } catch { return src.slice(4); }
}

export interface MailPictures {
    /** The ones in the mail itself, by content id. */
    readonly inline?: Readonly<Record<string, string>> | undefined;
    /** The remote ones that were asked for and came, by the address the mail has. */
    readonly pictures?: Readonly<Record<string, string>> | undefined;
}

/** The document for the mail's frame, and the remote pictures left out of it. */
export function mailDocument(html: string, { inline = {}, pictures = {} }: MailPictures = {}, phone = false): { doc: string; remote: string[] } {
    const mail = new DOMParser().parseFromString(html, 'text/html');
    const remote = new Set<string>();
    const picture = (src: string): string | null => {
        if (PICTURE.test(src)) return src;
        const web = /^https?:\/\//i.test(src);
        const from = web ? pictures : /^cid:/i.test(src) ? inline : null;
        const key = web ? src : contentId(src);
        const data = from && Object.hasOwn(from, key) ? from[key]! : '';
        if (PICTURE.test(data)) return data;
        if (web) remote.add(src);
        return null;
    };
    const attributes = (el: Element, tag: string): string => {
        const kept: Array<readonly [string, string]> = [];
        for (const { name, value } of [...el.attributes]) {
            if (name === 'style') kept.push([name, quietCss(value)]);
            else if (ATTRIBUTES.has(name) || (name === 'title' && tag !== 'a')) kept.push([name, value]);
        }
        const href = tag === 'a' ? webAddress(el.getAttribute('href')) : null;
        if (href) kept.push(['href', href], ['target', '_blank'], ['rel', 'noopener noreferrer']);
        const src = tag === 'img' ? picture((el.getAttribute('src') ?? '').trim()) : null;
        if (src) kept.push(['src', src]);
        return kept.map(([name, value]) => ` ${name}="${escaped(value)}"`).join('');
    };
    const written = (node: Node): string => {
        if (node.nodeType === 3) return escaped(node.nodeValue ?? '');
        if (node.nodeType !== 1) return '';
        const tag = (node as Element).tagName.toLowerCase();
        if (DROPPED.has(tag)) return '';
        const link = tag === 'a' ? webAddress((node as Element).getAttribute('href')) : null;
        const inside = VOID.has(tag) ? '' : `${[...node.childNodes].map(written).join('')}${link ? `<genie-address>${escaped(link)}</genie-address>` : ''}`;
        if (!KEPT.has(tag)) return inside;
        return `<${tag}${attributes(node as Element, tag)}>${VOID.has(tag) ? '' : `${inside}</${tag}>`}`;
    };
    // `<` never stands in a style sheet that is written out, so nothing in one can end it. Its old comment marks hold nothing.
    const styles = [...mail.querySelectorAll('style')].map((s) => quietCss((s.textContent ?? '').split('<!--').join('').split('-->').join('')).replace(/</g, '\\3c ')).join('\n');
    const body = mail.body ? `<body${attributes(mail.body, 'body')}>${[...mail.body.childNodes].map(written).join('')}</body>` : '<body></body>';
    const doc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="referrer" content="no-referrer"><style>${ADDRESS}${phone ? NO_BAR : ''}</style><style>${PAPER}</style><style>${styles}</style></head>${body}</html>`;
    return { doc, remote: [...remote] };
}
