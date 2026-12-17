import { stripHtml } from '@/api/parsers/common';
import { parseUnreadNotificationsFromHtml } from '@/api/parsers/notifications';

export interface BalanceInfo {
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

/**
 * 从桌面版 V2EX HTML 的 `.balance_area` / `#money` 解析金、银、铜币余额及未读提醒数
 */
export function parseBalanceFromHtml(html: string): BalanceInfo | null {
  const areaMatch =
    html.match(/class=["'][^"']*balance_area[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/i) ||
    html.match(/id=["']money["'][^>]*>([\s\S]*?)<\/div>/i);
  const scope = areaMatch?.[1] ?? html;

  const goldMatch = scope.match(/(\d+)\s*<img[^>]+src=["'][^"']*\/static\/img\/gold/i);
  const silverMatch = scope.match(/(\d+)\s*<img[^>]+src=["'][^"']*\/static\/img\/silver/i);
  const bronzeMatch = scope.match(/(\d+)\s*<img[^>]+src=["'][^"']*\/static\/img\/bronze/i);

  if (!goldMatch && !silverMatch && !bronzeMatch) {
    return null;
  }

  return {
    gold: goldMatch ? Number(goldMatch[1]) : 0,
    silver: silverMatch ? Number(silverMatch[1]) : 0,
    bronze: bronzeMatch ? Number(bronzeMatch[1]) : 0,
    unreadNotifications: parseUnreadNotificationsFromHtml(html),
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
