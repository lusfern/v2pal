import { stripHtml } from '@/api/parsers/common';
import { parseUnreadNotificationsFromHtml } from '@/api/parsers/notifications';

export interface BalanceInfo {
  diamond?: number;
  gold: number;
  silver: number;
  bronze: number;
  unreadNotifications?: number;
}

export interface DailyCheckinStatus {
  checkedIn: boolean;
  redeemPath?: string;
  streakDays?: number;
}

export interface DailyCheckinResult {
  checkedIn: boolean;
  alreadyCheckedIn: boolean;
  amount: number;
  streakDays?: number;
  balance?: BalanceInfo | null;
}

/**
 * 解析 `/mission/daily` 页面：提取领取路径、是否已签到及连续登录天数
 * 参考 liaoliao666/v2ex servicies/member.ts checkin
 */
export function parseDailyMissionHtml(html: string): DailyCheckinStatus {
  let redeemPath: string | undefined;

  const inputTagRegex = /<input\b[^>]*>/gi;
  let inputMatch: RegExpExecArray | null;
  while ((inputMatch = inputTagRegex.exec(html)) !== null) {
    const tag = inputMatch[0];
    if (/\bvalue=["']领取[^"']*["']/i.test(tag)) {
      const linkMatch = tag.match(/\/mission\/daily\/redeem\?once=\d+/i);
      if (linkMatch?.[0]) {
        redeemPath = linkMatch[0];
        break;
      }
    }
  }

  if (!redeemPath) {
    redeemPath = html.match(/\/mission\/daily\/redeem\?once=\d+/i)?.[0];
  }

  const hasOkSign =
    /<(?:li|i|span)\b[^>]*class=["'][^"']*\bfa-ok-sign\b[^"']*["'][^>]*>/i.test(html) ||
    /每日登录奖励已领取|已成功领取每日登录奖励/.test(html);

  const streakMatch =
    html.match(/已连续登录\s*(?:<[^>]+>\s*)*(\d+)(?:\s*<\/[^>]+>)*\s*天/) ||
    html.match(/(\d+)\s*consecutive\s*days/i);
  const streakDays = streakMatch ? Number(streakMatch[1]) : undefined;

  return {
    checkedIn: !redeemPath && hasOkSign,
    redeemPath,
    streakDays: streakDays !== undefined && Number.isFinite(streakDays) ? streakDays : undefined,
  };
}

/**
 * 解析 `/balance` 账单表格中最近一条「每日登录」奖励的铜币数额
 * 对应 liaoliao666/v2ex: `table>tbody>tr:contains("每日登录"):first>td:nth(2)`
 */
export function parseDailyCheckinAmountFromBalanceHtml(html: string): number {
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    if (!rowHtml.includes('每日登录') && !/daily\s+login/i.test(rowHtml)) continue;

    const tdRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
    const cells: string[] = [];
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(rowHtml)) !== null) {
      cells.push(stripHtml(tdMatch[1]).replace(/\s+/g, ' ').trim());
    }

    if (cells.length >= 3) {
      const amountMatch = cells[2].match(/\d+/);
      if (amountMatch) {
        const parsed = Number(amountMatch[0]);
        if (Number.isFinite(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }

    const descMatch = stripHtml(rowHtml).match(/每日登录奖励\s*(\d+)\s*铜币/);
    if (descMatch) {
      const parsed = Number(descMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }

    break;
  }

  return 0;
}

function extractBalancedElementInnerHtml(html: string, startRegex: RegExp): string | null {
  const startMatch = startRegex.exec(html);
  if (!startMatch || !startMatch[1]) return null;

  const tagName = startMatch[1].toLowerCase();
  const contentStart = startMatch.index + startMatch[0].length;
  const tagRegex = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, 'gi');
  tagRegex.lastIndex = contentStart;

  let depth = 1;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRegex.exec(html)) !== null) {
    if (tagMatch[1] === '/') {
      depth -= 1;
      if (depth === 0) {
        return html.slice(contentStart, tagMatch.index);
      }
    } else if (!tagMatch[0].endsWith('/>')) {
      depth += 1;
    }
  }

  return null;
}

function extractAllBalancedElementsInnerHtml(html: string, startRegex: RegExp): string[] {
  const results: string[] = [];
  const matcher = new RegExp(
    startRegex.source,
    startRegex.flags.includes('g') ? startRegex.flags : `${startRegex.flags}g`,
  );

  let startMatch: RegExpExecArray | null;
  while ((startMatch = matcher.exec(html)) !== null) {
    if (!startMatch[1]) continue;
    const tagName = startMatch[1].toLowerCase();
    const contentStart = startMatch.index + startMatch[0].length;
    const tagRegex = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, 'gi');
    tagRegex.lastIndex = contentStart;

    let depth = 1;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = tagRegex.exec(html)) !== null) {
      if (tagMatch[1] === '/') {
        depth -= 1;
        if (depth === 0) {
          results.push(html.slice(contentStart, tagMatch.index));
          matcher.lastIndex = tagMatch.index + tagMatch[0].length;
          break;
        }
      } else if (!tagMatch[0].endsWith('/>')) {
        depth += 1;
      }
    }
  }

  return results;
}

function extractSectionById(html: string, id: string): string | null {
  const startRegex = new RegExp(`<div\\b[^>]+id=["']${id}["'][^>]*>`, 'i');
  const startIdx = html.search(startRegex);
  if (startIdx < 0) return null;
  const tail = html.slice(startIdx);
  const nextSectionRegex =
    id.toLowerCase() === 'main'
      ? /<div\b[^>]+id=["'](?:Bottom|Rightbar)["'][^>]*>/i
      : /<div\b[^>]+id=["'](?:Main|Bottom)["'][^>]*>/i;
  const nextIdx = tail.slice(1).search(nextSectionRegex);
  return nextIdx >= 0 ? tail.slice(0, nextIdx + 1) : tail;
}

function parseCoinNumber(raw: string, allowDecimal: boolean): number | undefined {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned) return undefined;
  if (allowDecimal) {
    if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return undefined;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }
  if (!/^\d+$/.test(cleaned)) return undefined;
  const parsed = Number(cleaned);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function extractCoinWidgetAmount(scope: string, allowDecimal: boolean): number | undefined {
  const regex =
    /<([a-z0-9]+)\b[^>]*class=["'][^"']*\bcoin-widget-amount\b[^"']*["'][^>]*>((?:(?!<\/\1\b)[\s\S])*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(scope)) !== null) {
    const amount = parseCoinNumber(stripHtml(match[2]), allowDecimal);
    if (amount !== undefined) {
      return amount;
    }
  }
  return undefined;
}

function extractCoinAmount(
  scope: string,
  imgPattern: string,
  allowDecimal = false,
): number | undefined {
  const numberPattern = allowDecimal ? '[\\d,]+(?:\\.\\d+)?' : '[\\d,]+';
  const regex = new RegExp(
    `(?:^|[^\\d.])(${numberPattern})\\s*(?:<\\/[a-z0-9]+>\\s*)*<img\\b[^>]*src=["'][^"']*${imgPattern}`,
    'i',
  );
  const match = scope.match(regex);
  if (!match?.[1]) return undefined;
  return parseCoinNumber(match[1], allowDecimal);
}

function extractDiamondAmount(section: string): number | undefined {
  const coinRows = extractAllBalancedElementsInnerHtml(
    section,
    /<(div|span|a|li)\b[^>]*class=["'][^"']*\bcoin-row\b[^"']*["'][^>]*>/gi,
  );
  let zeroSeen = false;
  for (const rowHtml of coinRows) {
    if (!/\/static\/img\/diamond/i.test(rowHtml)) continue;
    const amount =
      extractCoinWidgetAmount(rowHtml, true) ??
      extractCoinAmount(rowHtml, '\\/static\\/img\\/diamond', true);
    if (amount !== undefined) {
      if (amount > 0) return amount;
      zeroSeen = true;
    }
  }
  if (zeroSeen) return 0;

  const beforeImgMatch = section.match(
    /<([a-z0-9]+)\b[^>]*class=["'][^"']*\bcoin-widget-amount\b[^"']*["'][^>]*>((?:(?!<\/\1\b|<img\b)[\s\S])*?)<\/\1>\s*(?:<\/?(?:span|a)\b[^>]*>\s*)*<img\b[^>]*src=["'][^"']*\/static\/img\/diamond/i,
  );
  if (beforeImgMatch?.[2]) {
    const amount = parseCoinNumber(stripHtml(beforeImgMatch[2]), true);
    if (amount !== undefined) return amount;
  }

  const afterImgMatch = section.match(
    /<img\b[^>]*src=["'][^"']*\/static\/img\/diamond[^>]*>\s*(?:<\/?(?:span|a)\b[^>]*>\s*)*<([a-z0-9]+)\b[^>]*class=["'][^"']*\bcoin-widget-amount\b[^"']*["'][^>]*>((?:(?!<\/\1\b|<img\b)[\s\S])*?)<\/\1>/i,
  );
  if (afterImgMatch?.[2]) {
    const amount = parseCoinNumber(stripHtml(afterImgMatch[2]), true);
    if (amount !== undefined) return amount;
  }

  return extractCoinAmount(section, '\\/static\\/img\\/diamond', true);
}

function parseCoinsFromScope(scope: string): Omit<BalanceInfo, 'unreadNotifications'> | null {
  const diamond = extractDiamondAmount(scope);
  const gold = extractCoinAmount(scope, '\\/static\\/img\\/gold');
  const silver = extractCoinAmount(scope, '\\/static\\/img\\/silver');
  const bronze = extractCoinAmount(scope, '\\/static\\/img\\/bronze');

  if (
    diamond === undefined &&
    gold === undefined &&
    silver === undefined &&
    bronze === undefined
  ) {
    return null;
  }

  return {
    ...(diamond !== undefined && diamond > 0 ? { diamond } : {}),
    gold: gold ?? 0,
    silver: silver ?? 0,
    bronze: bronze ?? 0,
  };
}

/**
 * 从桌面版 V2EX HTML 的 `.balance_area` / `#money` / `.coin-row` 解析钻石、金、银、铜币余额及未读提醒数
 */
export function parseBalanceFromHtml(html: string): BalanceInfo | null {
  const rightbarSection = extractSectionById(html, 'Rightbar');
  const viewerSection =
    rightbarSection &&
    (/class=["'][^"']*\bbalance_area\b/i.test(rightbarSection) ||
      /id=["']money["']/i.test(rightbarSection) ||
      /\/static\/img\/diamond/i.test(rightbarSection))
      ? rightbarSection
      : html;

  const scope =
    extractBalancedElementInnerHtml(
      viewerSection,
      /<(a|div|span)\b[^>]*class=["'][^"']*\bbalance_area\b[^"']*["'][^>]*>/i,
    ) ??
    extractBalancedElementInnerHtml(viewerSection, /<(div)\b[^>]*id=["']money["'][^>]*>/i) ??
    viewerSection;

  const baseCoins = parseCoinsFromScope(scope);
  const diamond = baseCoins?.diamond ?? extractDiamondAmount(viewerSection);
  const validDiamond = diamond !== undefined && diamond > 0 ? diamond : undefined;

  if (!baseCoins && validDiamond === undefined) {
    return null;
  }

  return {
    ...(validDiamond !== undefined ? { diamond: validDiamond } : {}),
    gold: baseCoins?.gold ?? 0,
    silver: baseCoins?.silver ?? 0,
    bronze: baseCoins?.bronze ?? 0,
    unreadNotifications: parseUnreadNotificationsFromHtml(html),
  };
}

/**
 * 从 V2EX `/member/:username` 页面的 `#Main` 主体区域解析目标用户的公开 `.balance_area` 与 `.coin-row` 钻石余额。
 * 严格排除 `#Rightbar` / `#money`，避免在查看隐藏余额的其他用户时误读当前登录用户的侧栏余额。
 */
export function parseMemberBalanceFromHtml(html: string): BalanceInfo | null {
  const mainSection = extractSectionById(html, 'Main');
  let memberSection: string;
  if (mainSection !== null) {
    memberSection = mainSection;
  } else if (/id=["']Rightbar["']/i.test(html) || /id=["']money["']/i.test(html)) {
    return null;
  } else {
    memberSection = html;
  }

  const areaInner = extractBalancedElementInnerHtml(
    memberSection,
    /<(a|div|span)\b[^>]*class=["'][^"']*\bbalance_area\b[^"']*["'][^>]*>/i,
  );
  const baseCoins = areaInner ? parseCoinsFromScope(areaInner) : null;
  const diamond = baseCoins?.diamond ?? extractDiamondAmount(memberSection);
  const validDiamond = diamond !== undefined && diamond > 0 ? diamond : undefined;

  if (!baseCoins && validDiamond === undefined) {
    return null;
  }

  return {
    ...(validDiamond !== undefined ? { diamond: validDiamond } : {}),
    gold: baseCoins?.gold ?? 0,
    silver: baseCoins?.silver ?? 0,
    bronze: baseCoins?.bronze ?? 0,
  };
}

/**
 * 按 V2EX 1 金 = 100 银 = 10000 铜的汇率本地扣减铜币余额，避免感谢等操作后额外拉取整页首页。
 */
export function deductBalanceBronze(
  balance: BalanceInfo | null | undefined,
  bronzeCost: number,
): BalanceInfo | null | undefined {
  if (!balance || bronzeCost <= 0) return balance;
  const total = balance.gold * 10_000 + balance.silver * 100 + balance.bronze;
  const next = Math.max(0, total - bronzeCost);
  return {
    ...balance,
    gold: Math.floor(next / 10_000),
    silver: Math.floor((next % 10_000) / 100),
    bronze: next % 100,
  };
}
