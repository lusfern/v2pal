export const GOOGLE_PLAY_BETA_TOPIC_ID = '1267040';

export const GOOGLE_PLAY_BETA_ENTRY_LABEL = 'Google Play 内测版';

export const GOOGLE_PLAY_BETA_TOPIC_ROUTE = {
  pathname: '/topic/[id]',
  params: { id: GOOGLE_PLAY_BETA_TOPIC_ID },
} as const;
