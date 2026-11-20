/**
 * Test recent-shares merge logic (H12a8)
 * Tests:
 * - Claim → row shows claimed board's name immediately
 * - GET returning older board doesn't replace newer recent entry
 * - Local absolute and remote relative URLs for same board dedupe
 * - Logged-in share shows immediately
 */

// Mock storage
class MockStorage {
  constructor() { this.data = {}; }
  getItem(k) { return this.data[k] ?? null; }
  setItem(k, v) { this.data[k] = v; }
  removeItem(k) { delete this.data[k]; }
  clear() { this.data = {}; }
}

// Constants (from panel.js)
const SHARES_KEY = 'pvb:shares:v1';
const MY_BOARDS_CACHE_KEY = 'pvb:my-boards:v1';
const RECENT_SHARES_KEY = 'pvb:recent-shares';
const CACHE_TTL_MS = 60 * 1000;
const RECENT_SHARES_TTL_MS = 120 * 1000;

// Helper functions (from panel.js)
function getResultsPath(url) {
  if (!url) return '';
  const match = url.match(/\/results\/[a-z0-9]{32}\/[a-z0-9]{32}/);
  return match ? match[0] : url;
}

function toTimestamp(val) {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const t = new Date(val).getTime();
    return isNaN(t) ? 0 : t;
  }
  return 0;
}

function getRecentShares(sessionStorage) {
  try {
    const raw = sessionStorage.getItem(RECENT_SHARES_KEY);
    if (!raw) return [];
    const recent = JSON.parse(raw);
    if (!Array.isArray(recent)) return [];
    const now = Date.now();
    return recent.filter(e => e && e.claimedAt && (now - e.claimedAt) < RECENT_SHARES_TTL_MS);
  } catch { return []; }
}

function mergeWithRecentShares(boards, sessionStorage) {
  const recent = getRecentShares(sessionStorage);
  if (recent.length === 0) return boards;
  const seen = {};
  const merged = [];
  for (const b of boards) {
    if (b && b.resultsUrl) {
      seen[getResultsPath(b.resultsUrl)] = true;
      merged.push(b);
    }
  }
  for (const r of recent) {
    if (r && r.resultsUrl && !seen[getResultsPath(r.resultsUrl)]) {
      seen[getResultsPath(r.resultsUrl)] = true;
      merged.push(r);
    }
  }
  merged.sort((a, b) => toTimestamp(b.sharedAt) - toTimestamp(a.sharedAt));
  return merged;
}

// Tests
let passed = 0, failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (e) {
    console.log(`✗ ${name}: ${e.message}`);
    failed++;
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

// Test 1: Claim shows board name immediately
test('Claim → row shows claimed board name immediately', () => {
  const ss = new MockStorage();
  const now = Date.now();
  
  // Simulate claimed entry saved to recent-shares
  const recentEntry = {
    voterNames: ['Alex'],
    voterAvatars: ['ava'],
    hasGroupLink: false,
    resultsUrl: 'https://shop.com/apps/board/results/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    sharedAt: now,
    claimedAt: now
  };
  ss.setItem(RECENT_SHARES_KEY, JSON.stringify([recentEntry]));
  
  // GET returns empty (filter index lag)
  const getBoards = [];
  
  const merged = mergeWithRecentShares(getBoards, ss);
  assert(merged.length === 1, 'Should have 1 board');
  assert(merged[0].voterNames[0] === 'Alex', 'Should show Alex');
});

// Test 2: GET returning older board doesn't replace newer recent entry
test('GET returning older board doesn\'t replace newer recent entry', () => {
  const ss = new MockStorage();
  const now = Date.now();
  
  // Recent share (newer)
  const recentEntry = {
    voterNames: ['Alex'],
    voterAvatars: [],
    hasGroupLink: false,
    resultsUrl: 'https://shop.com/apps/board/results/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    sharedAt: now,
    claimedAt: now
  };
  ss.setItem(RECENT_SHARES_KEY, JSON.stringify([recentEntry]));
  
  // GET returns older board
  const getBoards = [{
    voterNames: ['Sam'],
    voterAvatars: [],
    hasGroupLink: false,
    resultsUrl: '/apps/board/results/cccccccccccccccccccccccccccccccc/dddddddddddddddddddddddddddddddd',
    sharedAt: '2024-01-01T00:00:00Z'
  }];
  
  const merged = mergeWithRecentShares(getBoards, ss);
  assert(merged.length === 2, 'Should have 2 boards');
  assert(merged[0].voterNames[0] === 'Alex', 'Newer board should be first');
  assert(merged[1].voterNames[0] === 'Sam', 'Older board should be second');
});

// Test 3: Local absolute and remote relative URLs dedupe
test('Local absolute and remote relative URLs for same board dedupe', () => {
  const ss = new MockStorage();
  const now = Date.now();
  const shareToken = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const ownerToken = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  
  // Recent share (absolute URL from client)
  const recentEntry = {
    voterNames: ['Alex'],
    voterAvatars: [],
    hasGroupLink: false,
    resultsUrl: `https://shop.com/apps/board/results/${shareToken}/${ownerToken}`,
    sharedAt: now,
    claimedAt: now
  };
  ss.setItem(RECENT_SHARES_KEY, JSON.stringify([recentEntry]));
  
  // GET returns same board (relative URL from server)
  const getBoards = [{
    voterNames: ['Alex', 'Sam'],  // Server has more voters
    voterAvatars: ['ava', 'avb'],
    hasGroupLink: true,
    resultsUrl: `/apps/board/results/${shareToken}/${ownerToken}`,
    sharedAt: new Date(now).toISOString()
  }];
  
  const merged = mergeWithRecentShares(getBoards, ss);
  assert(merged.length === 1, 'Should dedupe to 1 board');
  assert(merged[0].voterNames.length === 2, 'Should keep GET result (full data)');
  assert(merged[0].hasGroupLink === true, 'Should have full server data');
});

// Test 4: Logged-in share shows immediately
test('Logged-in share shows immediately (via pvb:shared event)', () => {
  const ss = new MockStorage();
  const now = Date.now();
  
  // Simulate pvb:shared handler saving to recent-shares
  const shareEntry = {
    voterNames: ['Partner'],
    voterAvatars: ['ava'],
    hasGroupLink: false,
    resultsUrl: 'https://shop.com/apps/board/results/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee/ffffffffffffffffffffffffffffffff',
    sharedAt: now,
    claimedAt: now
  };
  ss.setItem(RECENT_SHARES_KEY, JSON.stringify([shareEntry]));
  
  // GET returns empty (just shared, filter index lag)
  const getBoards = [];
  
  const merged = mergeWithRecentShares(getBoards, ss);
  assert(merged.length === 1, 'Should show new share');
  assert(merged[0].voterNames[0] === 'Partner', 'Should show partner name');
});

// Test 5: ISO string and numeric sharedAt sort correctly
test('ISO string and numeric sharedAt sort correctly', () => {
  const ss = new MockStorage();
  const now = Date.now();
  
  // Recent with numeric timestamp (newer)
  const recentEntry = {
    voterNames: ['New'],
    resultsUrl: 'https://shop.com/apps/board/results/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    sharedAt: now,
    claimedAt: now
  };
  ss.setItem(RECENT_SHARES_KEY, JSON.stringify([recentEntry]));
  
  // GET with ISO string (older)
  const getBoards = [{
    voterNames: ['Old'],
    resultsUrl: '/apps/board/results/cccccccccccccccccccccccccccccccc/dddddddddddddddddddddddddddddddd',
    sharedAt: '2020-01-01T00:00:00Z'
  }];
  
  const merged = mergeWithRecentShares(getBoards, ss);
  assert(merged[0].voterNames[0] === 'New', 'Numeric timestamp should sort correctly');
  assert(merged[1].voterNames[0] === 'Old', 'ISO string should sort correctly');
});

// Test 6: Expired recent entries are filtered out
test('Expired recent entries (>2 min) are filtered out', () => {
  const ss = new MockStorage();
  const now = Date.now();
  
  // Old entry (expired)
  const oldEntry = {
    voterNames: ['Old'],
    resultsUrl: 'https://shop.com/apps/board/results/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    sharedAt: now - 200000,
    claimedAt: now - 200000  // 200s ago > 120s TTL
  };
  ss.setItem(RECENT_SHARES_KEY, JSON.stringify([oldEntry]));
  
  const merged = mergeWithRecentShares([], ss);
  assert(merged.length === 0, 'Expired entry should be filtered out');
});

// Test 7: Old local entry not in session-shares isn't shown (H12a9 security)
test('Old local entry not in session-shares isn\'t claimed or shown', () => {
  const ls = new MockStorage();
  const ss = new MockStorage();
  const now = Date.now();
  const SESSION_SHARES_KEY = 'pvb:session-shares';
  
  // Local history has an old entry (from another user's session)
  const oldEntry = {
    voterNames: ['OtherUser'],
    voterAvatars: [],
    hasGroupLink: false,
    resultsUrl: 'https://shop.com/apps/board/results/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx/yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy',
    sharedAt: now - 1000,
  };
  ls.setItem(SHARES_KEY, JSON.stringify([oldEntry]));
  
  // Session shares is empty (this entry was made in a different session)
  ss.setItem(SESSION_SHARES_KEY, JSON.stringify([]));
  
  // Simulate claimGuestShares logic: only claim if path in session-shares
  function simulateClaimFilter(localStorage, sessionStorage) {
    const raw = localStorage.getItem(SHARES_KEY);
    if (!raw) return [];
    const history = JSON.parse(raw);
    
    const spRaw = sessionStorage.getItem(SESSION_SHARES_KEY);
    const sessionPaths = spRaw ? JSON.parse(spRaw) : [];
    const sessionPathSet = new Set(sessionPaths);
    
    return history.filter(e => {
      const path = getResultsPath(e.resultsUrl);
      return path && sessionPathSet.has(path);
    });
  }
  
  const claimable = simulateClaimFilter(ls, ss);
  assert(claimable.length === 0, 'Entry not in session-shares should not be claimed');
  
  // Also verify recent-shares is empty (nothing was accepted)
  const merged = mergeWithRecentShares([], ss);
  assert(merged.length === 0, 'No entry should be shown');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
