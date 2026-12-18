import { getLocale, t } from './locale';
import { messages } from './messages';

function escaped(text: string) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// 仅匹配完整的已知网关文案；捕获的身份、地址、业务值与诊断原文不翻译。
const reverse = new Map(Object.entries(messages).map(([source, english]) => [english, source]));
const templates = Object.entries(messages).filter(([key]) => /\{\d+\}/.test(key))
  .sort(([left], [right]) => right.replace(/\{\d+\}/g, '').length - left.replace(/\{\d+\}/g, '').length)
  .flatMap(([source, english]) => [source, english].map(text => {
  const indexes: number[] = [];
  const parts = text.split(/(\{\d+\})/g).map(part => {
    if (!/^\{\d+\}$/.test(part)) return escaped(part);
    indexes.push(Number(part.slice(1, -1)));
    return '([\\s\\S]*?)';
  });
  return { source, indexes, pattern: new RegExp('^' + parts.join('') + '$') };
}));

const cache = new Map<string, string>();
let cacheLocale = getLocale();

/** 用于事件、错误与 Canvas 标签的已知文案；未知应用文本原样显示。 */
export function observationText(text: string): string {
  if (cacheLocale !== getLocale()) { cache.clear(); cacheLocale = getLocale(); }
  const known = cache.get(text);
  if (known !== undefined) return known;
  let result = t(reverse.get(text.trim()) ?? text);
  if (result === text) {
    for (const template of templates) {
      const match = template.pattern.exec(text);
      if (!match) continue;
      const values: string[] = [];
      template.indexes.forEach((index, position) => { values[index] = match[position + 1]; });
      if (template.source === '协调观测：Term {0} → {1} · Leader {2} → {3}') {
        for (const index of [2, 3]) if (values[index] === '未知' || values[index] === 'Unknown') values[index] = t('未知');
      }
      result = t(template.source, ...values);
      break;
    }
  }
  if (cache.size >= 512) cache.delete(cache.keys().next().value!);
  cache.set(text, result);
  return result;
}
