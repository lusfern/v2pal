import type { Member } from '@/api/types';

/**
 * 校验缓存/查询到的当前账号资料是否归属于当前活跃用户名，
 * 避免账号切换或退出过程中短暂暴露上一个账号的头像与资料。
 */
export function matchMemberForUsername(
  member: Member | undefined,
  activeUsername?: string,
): Member | undefined {
  if (!member) {
    return undefined;
  }
  if (
    activeUsername &&
    member.username &&
    member.username.toLowerCase() !== activeUsername.toLowerCase()
  ) {
    return undefined;
  }
  return member;
}

/**
 * 首页顶部仅用于展示头像时，若本地已缓存可用头像则跳过冷启动全量资料请求；
 * 当本地无可用头像缓存时按需拉取补全。
 */
export function shouldFetchCurrentMemberForHome(localAvatar?: string): boolean {
  return !localAvatar?.trim();
}
