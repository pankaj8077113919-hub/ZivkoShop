const KEY_PREFIX = 'zk_account_state_v1_';

export interface AccountLocalStateData {
  zivkoMoneyBalance: number;
  defaultPaymentMethod: 'UPI' | 'CARD' | 'COD';
  savedUpiId: string;
  cardNickname: string;
  claimedGiftCards: unknown[];
  docsAttachments: unknown[];
  rewardHistory: unknown[];
}

function defaultState(): AccountLocalStateData {
  return {
    zivkoMoneyBalance: 0,
    defaultPaymentMethod: 'UPI',
    savedUpiId: '',
    cardNickname: '',
    claimedGiftCards: [],
    docsAttachments: [],
    rewardHistory: [],
  };
}

function keyFor(userId?: string | null): string {
  return `${KEY_PREFIX}${userId ? String(userId) : 'guest'}`;
}

export const AccountLocalState: any = (_props?: any) => null;

export const loadAccountLocalState = (userId?: string | null): AccountLocalStateData => {
  const base = defaultState();
  try {
    if (typeof window === 'undefined') return base;
    const raw = window.localStorage.getItem(keyFor(userId));
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      ...base,
      ...parsed,
      zivkoMoneyBalance: typeof parsed.zivkoMoneyBalance === 'number' ? parsed.zivkoMoneyBalance : 0,
      claimedGiftCards: Array.isArray(parsed.claimedGiftCards) ? parsed.claimedGiftCards : [],
      docsAttachments: Array.isArray(parsed.docsAttachments) ? parsed.docsAttachments : [],
      rewardHistory: Array.isArray(parsed.rewardHistory) ? parsed.rewardHistory : [],
    };
  } catch {
    return base;
  }
};

export const saveAccountLocalState = (userId: string | null | undefined, state: Partial<AccountLocalStateData>): void => {
  try {
    if (typeof window === 'undefined') return;
    const merged = { ...loadAccountLocalState(userId), ...state };
    window.localStorage.setItem(keyFor(userId), JSON.stringify(merged));
  } catch {}
};

export const mergeGuestAccountStateIntoUser = (userId?: string | null): AccountLocalStateData => {
  const userState = loadAccountLocalState(userId);
  const guestState = loadAccountLocalState(null);
  const merged: AccountLocalStateData = {
    ...userState,
    zivkoMoneyBalance: Math.max(userState.zivkoMoneyBalance, guestState.zivkoMoneyBalance),
    savedUpiId: userState.savedUpiId || guestState.savedUpiId,
    cardNickname: userState.cardNickname || guestState.cardNickname,
    claimedGiftCards: [...userState.claimedGiftCards, ...guestState.claimedGiftCards],
    docsAttachments: [...userState.docsAttachments, ...guestState.docsAttachments],
    rewardHistory: [...userState.rewardHistory, ...guestState.rewardHistory],
  };
  saveAccountLocalState(userId, merged);
  return merged;
};

export const buildAccountHelpContext = (userId?: string | null) => {
  const state = loadAccountLocalState(userId);
  return {
    walletBalance: state.zivkoMoneyBalance,
    defaultPaymentMethod: state.defaultPaymentMethod,
    giftCardsCount: state.claimedGiftCards.length,
    rewardsCount: state.rewardHistory.length,
  };
};
