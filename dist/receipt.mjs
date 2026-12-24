const headings = {
    state: '目的・完了条件・状態',
    launch: '作業場所・起動記録',
    receipts: '再割当前の完了記録',
    memo: '再開用メモ',
};
function fail(message) {
    throw new Error(message);
}
function one(matches, label) {
    if (matches.length !== 1)
        fail(`${label}がないか、複数あります。`);
    return matches[0];
}
function sections(text) {
    const lines = Array.from(text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g), (m) => ({
        value: m[1], start: m.index, end: m.index + m[0].length, eol: m[2],
    })).filter((line) => line.start < line.end);
    // 票の構造と、コード・HTML に書かれた記録例を区別する。原文は切り出し時だけ使う。
    let fence = '';
    let htmlEnd;
    for (const [i, line] of lines.entries()) {
        const value = i === 0 ? line.value.replace(/^\uFEFF/u, '') : line.value;
        if (fence) {
            if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`, 'u').test(value))
                fence = '';
            line.value = '';
            continue;
        }
        if (htmlEnd) {
            if (htmlEnd.test(value))
                htmlEnd = undefined;
            line.value = '';
            continue;
        }
        const opener = /^ {0,3}(`{3,}(?!`)(?=[^`]*$)|~{3,})/u.exec(value);
        if (opener) {
            fence = opener[1];
            line.value = '';
            continue;
        }
        const comment = value.indexOf('<!--');
        const raw = /^ {0,3}<(pre|script|style|textarea)(?=[\s>]|$)/iu.exec(value);
        const html = /^ {0,3}<\/?(?:address|article|aside|blockquote|body|details|dialog|div|dl|fieldset|figure|footer|form|h[1-6]|head|header|hr|html|iframe|li|main|nav|ol|p|section|summary|table|tbody|td|th|tr|ul)(?=[\s/>]|$)/iu;
        if (raw || comment !== -1) {
            const end = raw ? new RegExp(`</${raw[1]}>`, 'iu') : /-->/u;
            if (!end.test(value.slice(raw ? raw[0].length : comment + 4)))
                htmlEnd = end;
            if (raw || value.slice(0, comment).trim() === '')
                line.value = '';
            continue;
        }
        if (html.test(value)) {
            htmlEnd = /^[ \t]*$/u;
            line.value = '';
            continue;
        }
        line.value = value;
    }
    const headers = lines.flatMap((line, i) => {
        const match = /^ {0,3}(#{1,2})[ \t]+(.+?)\s*$/u.exec(line.value);
        return match ? [{ level: match[1].length, label: match[2].replace(/[ \t]+#+$/u, ''), i }] : [];
    });
    return (label) => {
        const header = one(headers.filter((h) => h.level === 2 && h.label === label), `「${label}」節`);
        const end = headers.find((h) => h.i > header.i)?.i ?? lines.length;
        return {
            heading: lines[header.i],
            lines: lines.slice(header.i + 1, end),
            text: text.slice(lines[header.i].start, lines[end]?.start ?? text.length),
        };
    };
}
export function readTicket(text, state) {
    const section = sections(text);
    const line = one(section(headings.state).lines.map(({ value }) => value)
        .filter((value) => /^- 状態(?:（保管先と一致させる）)?:/u.test(value)), '状態欄');
    const value = /^- 状態(?:（保管先と一致させる）)?:\s*(active|completed|`active`|`completed`)(?:[ \t]*（[^）]*）)?[ \t]*$/u.exec(line)?.[1];
    if (value?.replaceAll('`', '') !== state)
        fail('状態欄と保管先が一致しません。');
    return `状態: ${state}\n\n${section(headings.receipts).text.trimEnd()}\n\n${section(headings.memo).text.trimEnd()}\n`;
}
const idKeys = ['runId', 'taskId', 'dispatchId', 'messageId'];
const textKeys = ['report', 'acceptance', 'evidence', 'next'];
const keys = [...idKeys, ...textKeys];
const labels = ['成否と要約', '受入結果', '検証根拠・保存先', '未解決・次手', '後続 Dispatch'];
const prefix = '- Run / Task / Dispatch / 完了通知 ID:';
const separator = ' ｜ ';
const unquote = (value) => /^`([^`]+)`$/u.exec(value)?.[1] ?? value;
const isId = (value) => /^[a-z0-9][a-z0-9._:@+-]*$/iu.test(value) &&
    !/^(?:unknown|n\/a|na|null|none|undefined|pending|todo|tbd|placeholder|(?:run|task|dispatch|message|msg)[-_.]?id|not[-_]?(?:set|applicable|available))$/iu.test(value);
export function parseReceipt(json) {
    let data;
    try {
        data = JSON.parse(json);
    }
    catch {
        fail('標準入力に JSON オブジェクトを1件指定してください。');
    }
    if (!data || typeof data !== 'object' || Object.keys(data).length !== keys.length) {
        fail('標準入力には指定の8項目が必要です。');
    }
    for (const key of keys) {
        const value = data[key];
        if (!Object.hasOwn(data, key) || typeof value !== 'string' || !value || value !== value.trim() ||
            /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value))
            fail(`${key} は空白で始終しない一行の文字列で指定してください。`);
    }
    // JSON.parse は同じキーの後勝ちを許す。入力形式は平坦な文字列オブジェクトだけ。
    if (Array.from(json.matchAll(/"(?:[^"\\]|\\.)*"/gu)).length !== keys.length * 2)
        fail('JSON の項目が重複しています。');
    if (!idKeys.every((key) => isId(data[key])))
        fail('未確認・仮の ID や不正な ID は使用できません。');
    return data;
}
function checkIds(lines, receipt) {
    const run = one(lines.map(({ value }) => value).filter((value) => /^- Run ID:/u.test(value)), 'Run ID 欄');
    if (unquote(run.slice('- Run ID:'.length).trim()) !== receipt.runId)
        fail('票の Run ID と一致しません。');
    const header = ['Worker ID', 'Orca Task ID', 'Dispatch ID', 'Session ID', '起動時の要求モデル ID', '観測した実効モデル ID', '照合結果'];
    const cells = (line) => /^ {0,3}\|.*\|[ \t]*$/u.test(line)
        ? line.trim().slice(1, -1).split(/(?<!\\)\|/u).map((cell) => cell.trim()) : [];
    const i = one(lines.flatMap(({ value }, i) => cells(value).join('\0') === header.join('\0') ? [i] : []), '割当表');
    if (cells(lines[i + 1]?.value ?? '').length !== header.length ||
        !cells(lines[i + 1].value).every((cell) => /^:?-{3,}:?$/u.test(cell)))
        fail('割当表の区切りが不正です。');
    const matches = [];
    for (const { value } of lines.slice(i + 2)) {
        const row = cells(value);
        if (!row.length)
            break;
        if (row.length !== header.length)
            fail('割当表の行が不正です。');
        if (unquote(row[2]) === receipt.dispatchId)
            matches.push(unquote(row[1]));
    }
    if (one(matches, '該当する Dispatch ID の行') !== receipt.taskId)
        fail('同じ割当行の Task ID と一致しません。');
}
function literal(value) {
    return value.replace(/[\\`*_{}\[\]()<>!|&~｜@]|:(?=\/\/)|\.(?<=www\.)/giu, (char) => `&#${char.codePointAt(0)};`);
}
export function appendReceipt(text, receipt) {
    readTicket(text, 'active');
    const section = sections(text);
    checkIds(section(headings.launch).lines, receipt);
    const target = section(headings.receipts);
    const ids = idKeys.map((key) => receipt[key]);
    const fields = [...textKeys.map((key) => literal(receipt[key])), '未確認'];
    const shownIds = ids.map((id) => /@|^www\./iu.test(id) ? `\`${id}\`` : id);
    const line = `${prefix} ${shownIds.join(' / ')}${separator}${labels.map((label, i) => `${label}: ${fields[i]}`).join(separator)}`;
    const records = target.lines.filter(({ value }) => /^ {0,3}- Run \/ Task \/ Dispatch \/ 完了通知 ID:/u.test(value));
    let found = false;
    for (const { value } of records) {
        const [idField, ...parts] = value.trim().slice(prefix.length).trimStart().split(separator);
        const existing = idField.split('/').map((id) => unquote(id.trim()));
        const legacy = parts.length === labels.length - 1;
        const names = legacy ? labels.filter((label) => label !== '受入結果') : labels;
        if (parts.length !== names.length || !names.every((label, i) => parts[i].startsWith(`${label}: `) && parts[i].slice(label.length + 2).trim()))
            fail('既存の完了記録の項目が不正です。');
        if (idField === '未確認' && parts.every((part) => part.endsWith(': 未確認')))
            continue;
        if (existing.length !== ids.length || !existing.every(isId))
            fail('既存の完了記録の ID 欄が不正です。');
        if (existing[2] !== ids[2] && existing[3] !== ids[3])
            continue;
        if (found || legacy || existing.some((id, i) => id !== ids[i]) ||
            fields.slice(0, -1).some((field, i) => parts[i] !== `${labels[i]}: ${field}`)) {
            fail('既存の完了記録と ID または内容が競合しています。');
        }
        found = true;
    }
    if (found)
        return text;
    const anchor = records.at(-1) ?? target.heading;
    const missingEol = anchor.eol ? '' : target.heading.eol || '\n';
    return text.slice(0, anchor.end) + missingEol + line + anchor.eol + text.slice(anchor.end);
}
