// Safe for client and server. No DB or secrets here.

/**
 * Placeholders available in copy strings:
 *   {shopper} – the wishlist owner's first name
 *   {partner} – the voter's first name
 *   {count}   – the number of items on the wishlist
 */
export const DEFAULT_COPY = {
  voteHeadline:    "{shopper} wants your opinion",
  voteIntro:       "{count} pieces to look at. It only takes a minute.",
  loveLabel:       "Love It",
  maybeLabel:      "Maybe",
  passLabel:       "Not For Us",
  thanksHeadline:  "Thanks, {partner}.",
  thanksBody:      "{shopper} can see your votes now.",
  expiredHeadline: "This wishlist has closed",
  expiredBody:     "Ask {shopper} to share a new link.",
  resultsHeadline:        "{partner} loved {loved} of {total}.",
  resultsNoneLoved:       "{partner} didn't love any of these.",
  resultsWaitingHeadline: "{partner} is voting.",
  resultsCta:             "Add Loved to Cart",
  passReasonTitle:  "What's not right?",
  maybeReasonTitle: "What would make it a yes?",
  reasonHint:       "Optional. {shopper} will see your answer.",
  otherReasonHint:  "{shopper} and TOV will see what you write.",
};

export const LIMITS = {
  boardExpiryDays:     [1, 90],
  maxItemsPerBoard:    [1, 30],
  maxSharesPerDay:     [1, 100],
  copyMaxLength:       200,
  excludeTagMaxLength: 40,
  wishlistMaxItems:    [1, 500],
  wishlistMaxLists:    [1, 50],
  smartSaveThreshold:  [2, 10],
  priceDropMinPercent: [1, 90],
  lowStockThreshold:   [1, 100],
  alertCooldownDays:   [1, 90],
};
