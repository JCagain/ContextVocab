import type { DictItem, UiLang } from './types'

export const WORDSHK_POS_MAP: Record<string, { zh: string; en: string }> = {
  名詞: { zh: '名词', en: 'noun' },
  動詞: { zh: '动词', en: 'verb' },
  形容詞: { zh: '形容词', en: 'adj.' },
  副詞: { zh: '副词', en: 'adv.' },
  語素: { zh: '语素', en: 'morpheme' },
  詞綴: { zh: '词缀', en: 'affix' },
  語句: { zh: '语句', en: 'phrase' },
  連詞: { zh: '连词', en: 'conj.' },
  區別詞: { zh: '区别词', en: 'distinguishing adj.' },
  代詞: { zh: '代词', en: 'pron.' },
  量詞: { zh: '量词', en: 'classifier' },
  擬聲詞: { zh: '拟声词', en: 'onomatopoeia' },
  介詞: { zh: '介词', en: 'prep.' },
  助詞: { zh: '助词', en: 'particle' },
  感嘆詞: { zh: '感叹词', en: 'interj.' },
  數詞: { zh: '数词', en: 'numeral' }
}

export const WORDSHK_LABEL_MAP: Record<string, { zh: string; en: string }> = {
  俚語: { zh: '俚语', en: 'slang' },
  專名: { zh: '专名', en: 'proper noun' },
  黃賭毒: { zh: '黄赌毒', en: 'taboo' },
  術語: { zh: '术语', en: 'technical' },
  潮語: { zh: '潮语', en: 'trendy' },
  口語: { zh: '口语', en: 'colloquial' },
  舊式: { zh: '旧式', en: 'dated' },
  香港: { zh: '香港', en: 'HK' },
  爭議: { zh: '争议', en: 'disputed' },
  外來語: { zh: '外来语', en: 'loanword' },
  書面語: { zh: '书面语', en: 'literary' },
  粗俗: { zh: '粗俗', en: 'vulgar' },
  馬來西亞: { zh: '马来西亚', en: 'MY' },
  台灣: { zh: '台湾', en: 'TW' },
  大陸: { zh: '大陆', en: 'Mainland' },
  澳門: { zh: '澳门', en: 'Macau' },
  玩嘢: { zh: '戏谑', en: 'humorous' },
  錯字: { zh: '错字', en: 'typo' },
  文言: { zh: '文言', en: 'classical' },
  民間傳説: { zh: '民间传说', en: 'folklore' }
}

export function translateWordshkTag(tag: string, uiLang: UiLang): string {
  const clean = tag.trim()
  const found = WORDSHK_POS_MAP[clean] ?? WORDSHK_LABEL_MAP[clean]
  return found ? found[uiLang] : clean
}

export function formatDictItemPos(
  item: Pick<DictItem, 'fl' | 'posTags' | 'labelTags'>,
  uiLang: UiLang
): string {
  const posList = (item.posTags ?? []).map((t) => translateWordshkTag(t, uiLang))
  const labelList = (item.labelTags ?? []).map((t) => translateWordshkTag(t, uiLang))
  const combined = [...posList, ...labelList].filter(Boolean)
  if (combined.length > 0) {
    return combined.join(' · ')
  }
  return item.fl
}
