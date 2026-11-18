#!/usr/bin/env node
/* eslint-env node */
/**
 * Seed realistic dashboard data for dev testing.
 * Creates analytics events with meta.seed = true.
 * Creates boards with weighted voter counts.
 * Use --clear to delete only seed rows.
 * Use --boards N to seed N boards (default 25).
 *
 * Usage:
 *   npm run seed:dashboard         # Insert seed data (25 boards)
 *   npm run seed:dashboard -- --boards 5000  # Insert 5000 boards
 *   npm run seed:dashboard:clear   # Remove seed data only
 */
import { PrismaClient } from "@prisma/client";
import crypto from "crypto";
import { pickAvatar } from "../app/models/avatars.shared.js";

// Refuse to run in production
if (process.env.NODE_ENV === "production") {
  console.error("Error: seed-dashboard.js cannot run in production.");
  process.exit(1);
}

const prisma = new PrismaClient();

// Channel distribution: WhatsApp 45%, Copy 20%, SMS 15%, Email 12%, Share 8%
const CHANNELS = [
  ...Array(45).fill("whatsapp"),
  ...Array(20).fill("copy"),
  ...Array(15).fill("sms"),
  ...Array(12).fill("email"),
  ...Array(8).fill("native"),
];

// Reason chips for pass/maybe
const PASS_REASONS = ["color", "size", "price", "style", "material", "comfort"];
const MAYBE_REASONS = ["another_color", "different_size", "lower_price", "in_person"];

// "Other" free texts (40+ varied)
const OTHER_TEXTS = [
  "Need to see it in person first",
  "Not sure about the fabric texture",
  "Might be too big for our space",
  "Want to check measurements again",
  "Waiting for a different color option",
  "Concerned about delivery time",
  "Need to compare with another brand",
  "The legs don't match our floor",
  "Would prefer a different arm style",
  "Not sure about cushion firmness",
  "Want to see more angles",
  "Checking if it fits through the door",
  "Need to match with existing furniture",
  "Waiting for partner to see in store",
  "Concerned about pet hair on fabric",
  "Want to check the warranty details",
  "Need to measure the room again",
  "Unsure about the wood finish",
  "Looking for something lower profile",
  "Want to see how it looks with our rug",
  "Considering a sectional instead",
  "Not sure about the depth",
  "Want to test the recline mechanism",
  "Concerned about assembly difficulty",
  "Need to check if legs are removable",
  "Want to compare pricing elsewhere",
  "Unsure about the back height",
  "Looking for more storage options",
  "Need to see the actual color first",
  "Want to check reviews more thoroughly",
  "Considering other pieces from this set",
  "Not sure about the seat height",
  "Want to feel the cushion density",
  "Concerned about long-term durability",
  "Need to verify dimensions with tape",
  "Looking for matching accent pieces",
  "Unsure about cleaning instructions",
  "Want to check return policy details",
  "Considering a different configuration",
  "Not sure if style matches our aesthetic",
  "Want partner to sit on it in store",
  "Checking for floor model availability",
];

// 400 diverse first names
const FIRST_NAMES = [
  // Common US names
  "Emma", "Liam", "Olivia", "Noah", "Ava", "Elijah", "Sophia", "James",
  "Isabella", "William", "Mia", "Benjamin", "Charlotte", "Lucas", "Amelia",
  "Henry", "Harper", "Alexander", "Evelyn", "Sebastian", "Abigail", "Jack",
  "Emily", "Aiden", "Ella", "Owen", "Elizabeth", "Samuel", "Sofia", "Ryan",
  "Avery", "Nathan", "Scarlett", "Leo", "Grace", "Isaac", "Chloe", "Luke",
  "Victoria", "Gabriel", "Riley", "Julian", "Aria", "Mateo", "Lily", "Anthony",
  "Zoey", "Jaxon", "Penelope", "Lincoln", "Layla", "Joshua", "Nora", "Christopher",
  "Camila", "Andrew", "Hannah", "Theodore", "Lillian", "Caleb", "Addison", "Dylan",
  "Aubrey", "Asher", "Ellie", "Carter", "Stella", "Vincent", "Natalie", "Eli",
  "Zoe", "Jayden", "Leah", "Evan", "Hazel", "Christian", "Violet", "Connor",
  "Aurora", "Landon", "Savannah", "Adrian", "Audrey", "Jonathan", "Brooklyn",
  "Nolan", "Bella", "Hunter", "Claire", "Jeremiah", "Skylar", "Easton", "Lucy",
  // Hispanic names
  "Sofia", "Mateo", "Valentina", "Santiago", "Camila", "Diego", "Maria", "Carlos",
  "Isabella", "Alejandro", "Gabriela", "Miguel", "Lucia", "Daniel", "Elena", "Jose",
  "Mariana", "Luis", "Valeria", "Juan", "Daniela", "Fernando", "Paula", "Roberto",
  // Asian names
  "Wei", "Min", "Yuki", "Hiroshi", "Mei", "Chen", "Kim", "Jin", "Soo", "Hana",
  "Yuna", "Jun", "Rin", "Kai", "Aiko", "Kenji", "Mika", "Ryu", "Sakura", "Takeshi",
  "Akira", "Naomi", "Sanjay", "Priya", "Raj", "Ananya", "Arjun", "Divya", "Vikram",
  "Neha", "Amit", "Pooja", "Rohan", "Aisha", "Dev", "Simran", "Kiran", "Meera",
  // African names
  "Kwame", "Amara", "Kofi", "Nia", "Jabari", "Zuri", "Malik", "Imani", "Jelani",
  "Adaeze", "Oluwaseun", "Chioma", "Emeka", "Ngozi", "Obinna", "Amina",
  // Middle Eastern names
  "Omar", "Fatima", "Hassan", "Leila", "Ahmed", "Sara", "Yusuf", "Mariam", "Ali",
  "Noor", "Karim", "Yasmin", "Tariq", "Layla", "Rashid", "Samira",
  // European names
  "Matteo", "Giulia", "Luca", "Francesca", "Marco", "Alessia", "Giovanni", "Chiara",
  "Pierre", "Amelie", "Jean", "Chloe", "Jacques", "Margot", "Henri", "Colette",
  "Hans", "Greta", "Klaus", "Ingrid", "Friedrich", "Elsa", "Otto", "Heidi",
  "Sven", "Astrid", "Erik", "Freya", "Lars", "Sigrid", "Olaf", "Ingeborg",
  // Irish/Celtic names
  "Liam", "Siobhan", "Declan", "Aisling", "Cian", "Niamh", "Sean", "Aoife",
  "Finn", "Ciara", "Conor", "Maeve", "Patrick", "Brigid", "Colin", "Sinead",
  // Additional diverse names
  "Zara", "Xavier", "Ivy", "Oscar", "Luna", "Leo", "Willow", "Miles", "Ruby",
  "Ezra", "Alice", "Milo", "Maya", "Felix", "Iris", "Jasper", "Cora", "Hugo",
  "Eva", "August", "Ivy", "Atlas", "Jade", "Silas", "Rose", "Theo", "Isla",
  "Axel", "Violet", "River", "Sage", "Phoenix", "Sky", "Rowan", "Winter",
  "Jordan", "Taylor", "Morgan", "Casey", "Riley", "Quinn", "Avery", "Skyler",
  "Jamie", "Drew", "Blake", "Cameron", "Hayden", "Alex", "Reese", "Peyton",
  // South Asian names
  "Aarav", "Ishaan", "Vivaan", "Aditya", "Advait", "Aryan", "Krishna", "Ayaan",
  "Saanvi", "Aanya", "Aadhya", "Diya", "Kiara", "Myra", "Anaya", "Pari",
  // East Asian names
  "Yuto", "Haruto", "Sota", "Ren", "Hina", "Yui", "Mio", "Koharu",
  "Zixuan", "Yichen", "Haoyu", "Minghao", "Xinyi", "Yuxin", "Zihan", "Yilin",
  // Arabic names
  "Mohammed", "Adam", "Zayd", "Ibrahim", "Maryam", "Zahra", "Aaliyah", "Hana",
  // Hebrew names
  "David", "Michael", "Ethan", "Noah", "Sarah", "Rachel", "Rebecca", "Hannah",
  // Swahili names
  "Baraka", "Amani", "Juma", "Kito", "Tumaini", "Zawadi", "Bahati", "Furaha",
  // Native American influenced
  "Dakota", "Cherokee", "Cheyenne", "Sequoia", "Winona", "Koda", "Aiyana", "Nova",
  // Additional fill
  "Mason", "Ethan", "Logan", "Jackson", "Aiden", "Ellie", "Mila", "Aria",
  "Gianna", "Luna", "Paisley", "Emilia", "Kinsley", "Willow", "Naomi", "Jade",
];

// Product popularity weights (Pareto: top 20% get 60% of usage)
function getProductWeight(index, totalProducts) {
  const top20Pct = Math.floor(totalProducts * 0.2);
  if (index < top20Pct) {
    return 3; // Top 20% products weighted 3x
  }
  return 1;
}

function randomId() {
  return crypto.randomBytes(12).toString("hex");
}

/**
 * Generate a random date within a range, with growth curve (more recent = more).
 * Uses weekday/weekend pattern and 8am-11pm hours.
 */
function randomDate(daysAgo) {
  // Growth curve: bias toward recent dates (exponential)
  // 1 - sqrt(random) is skewed toward 0 = recent (about 44% of boards land in the last 30 of 120 days)
  const r = 1 - Math.pow(Math.random(), 0.5);
  const offsetDays = r * daysAgo;
  const date = new Date(Date.now() - offsetDays * 24 * 60 * 60 * 1000);

  // Weekday/weekend pattern: 70% weekday, 30% weekend
  const dayOfWeek = date.getDay();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  if (isWeekend && Math.random() > 0.3) {
    // Shift to a weekday
    date.setDate(date.getDate() + (dayOfWeek === 0 ? 1 : -1));
  }

  // Time: 8am to 11pm (peak at 7-9pm)
  let hour = 8 + Math.floor(Math.random() * 15); // 8-22
  // Peak hours 7-9pm (19-21): 30% of traffic
  if (Math.random() < 0.3) {
    hour = 19 + Math.floor(Math.random() * 3);
  }
  date.setHours(hour, Math.floor(Math.random() * 60), Math.floor(Math.random() * 60));

  // Never in the future, and at least 1 hour old, so real boards shared today stay on top of "Newest"
  while (date.getTime() > Date.now() - 60 * 60 * 1000) {
    date.setDate(date.getDate() - 1);
  }

  return date;
}

function randomChoice(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Weighted random choice based on array of weights.
 */
function weightedRandomChoice(items, weights) {
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * totalWeight;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

/**
 * Pick voter count: 1 (55%), 2 (25%), 3 (12%), 4-5 (8%).
 */
function pickVoterCount() {
  const r = Math.random();
  if (r < 0.55) return 1;
  if (r < 0.80) return 2;
  if (r < 0.92) return 3;
  return Math.random() < 0.5 ? 4 : 5;
}

/**
 * Pick item count: 2-8 with normal distribution centered at 4.
 */
function pickItemCount() {
  // Box-Muller transform for normal distribution
  const u1 = Math.random();
  const u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const count = Math.round(4 + z * 1.5);
  return Math.max(2, Math.min(8, count));
}

/**
 * Get shop from env or most recent offline session.
 */
async function getShop() {
  if (process.env.SEED_SHOP) {
    return process.env.SEED_SHOP;
  }
  const session = await prisma.session.findFirst({
    where: { isOnline: false },
    orderBy: { id: "desc" },
    select: { shop: true, accessToken: true },
  });
  if (!session) {
    console.error("Error: No offline session found. Set SEED_SHOP env var.");
    process.exit(1);
  }
  return session.shop;
}

/**
 * Fetch ALL active products with available variants from Admin API.
 */
async function fetchAllProducts(shop) {
  // Get offline session for Admin API access
  const session = await prisma.session.findFirst({
    where: { shop, isOnline: false },
    orderBy: { id: "desc" },
  });

  if (!session?.accessToken) {
    console.log("No offline session with token. Using fallback products.");
    return getFallbackProducts();
  }

  const products = [];
  let cursor = null;
  let pageCount = 0;

  console.log("Fetching products from Admin API...");

  let hasMore = true;
  while (hasMore) {
    const query = `
      query GetProducts($cursor: String) {
        products(first: 100, after: $cursor, query: "status:ACTIVE") {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            title
            variants(first: 10) {
              nodes {
                id
                availableForSale
                price
              }
            }
          }
        }
      }
    `;

    try {
      const response = await fetch(
        `https://${shop}/admin/api/2024-10/graphql.json`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": session.accessToken,
          },
          body: JSON.stringify({ query, variables: { cursor } }),
        }
      );

      const json = await response.json();

      if (json.errors) {
        console.error("Admin API error:", json.errors[0]?.message);
        break;
      }

      const data = json.data?.products;
      if (!data) break;

      for (const product of data.nodes) {
        // Get first available variant
        const variant = product.variants.nodes.find(v => v.availableForSale);
        if (variant) {
          products.push({
            productId: product.id,
            variantId: variant.id,
            title: product.title,
            price: parseFloat(variant.price) * 100, // cents
          });
        }
      }

      pageCount++;
      hasMore = data.pageInfo.hasNextPage;
      if (!hasMore) break;
      cursor = data.pageInfo.endCursor;
    } catch (err) {
      console.error("Admin API fetch error:", err.message);
      break;
    }
  }

  console.log(`Fetched ${products.length} products from ${pageCount} pages.`);

  if (products.length === 0) {
    return getFallbackProducts();
  }

  return products;
}

/**
 * Fallback products when Admin API is unavailable.
 */
function getFallbackProducts() {
  console.log("Using fallback products (no Admin API access).");
  const fallback = [];
  for (let i = 1; i <= 50; i++) {
    fallback.push({
      productId: `gid://shopify/Product/800${i}`,
      variantId: `gid://shopify/ProductVariant/8001${i}`,
      title: `Product ${i}`,
      price: 15000 + Math.floor(Math.random() * 40000), // $150-$550
    });
  }
  return fallback;
}

async function clearSeedData(shop) {
  console.log("Clearing seed data...");

  // Delete seeded analytics events
  const eventResult = await prisma.analyticsEvent.deleteMany({
    where: {
      shop,
      meta: { path: ["seed"], equals: true },
    },
  });
  console.log(`Deleted ${eventResult.count} seed analytics events.`);

  // Delete seeded boards by id prefix (cascade deletes items, votes, voters)
  const boardResult = await prisma.board.deleteMany({
    where: {
      shop,
      id: { startsWith: "seed-board-" },
    },
  });
  console.log(`Deleted ${boardResult.count} seed boards.`);
}

async function seedData(shop, products, boardCount) {
  console.log(`\nSeeding ${boardCount} boards for shop: ${shop}`);
  const startTime = Date.now();

  // Build product weights for Pareto distribution
  const productWeights = products.map((_, i) => getProductWeight(i, products.length));

  // Track shopper identities for ~15% repeat (2-4 boards)
  const shopperPool = [];
  const repeatShoppers = new Map(); // creatorKey -> boards created count

  // Track used order IDs
  const usedOrderIds = new Set();
  function uniqueOrderId() {
    let id;
    do {
      id = `gid://shopify/Order/99${crypto.randomBytes(5).toString("hex")}`;
    } while (usedOrderIds.has(id));
    usedOrderIds.add(id);
    return id;
  }

  // Prepare batch arrays
  const allBoards = [];
  const allVoters = [];
  const allItems = [];
  const allVotes = [];
  const allEvents = [];

  // Generate boards spread over 120 days
  const DAYS_RANGE = 120;

  // Generate shopper pool for repeat buyers (~15% repeat, 2-4 boards each)
  const totalShoppers = Math.ceil(boardCount * 0.9); // 90% unique + repeats
  for (let i = 0; i < totalShoppers; i++) {
    const isSignedIn = Math.random() < 0.25; // 25% signed in
    const firstName = randomChoice(FIRST_NAMES);
    const creatorKey = `creator-${randomId()}`;
    const customerId = isSignedIn ? `gid://shopify/Customer/C${randomId().slice(0, 8)}` : null;
    const email = isSignedIn ? `${firstName.toLowerCase()}${Math.floor(Math.random() * 1000)}@example.com` : null;

    shopperPool.push({ firstName, creatorKey, customerId, email });
  }

  // Mark ~15% as repeat shoppers
  const repeatCount = Math.floor(totalShoppers * 0.15);
  const repeatIndices = new Set();
  while (repeatIndices.size < repeatCount) {
    repeatIndices.add(Math.floor(Math.random() * shopperPool.length));
  }
  for (const idx of repeatIndices) {
    const boards = 2 + Math.floor(Math.random() * 3); // 2-4 boards
    repeatShoppers.set(shopperPool[idx].creatorKey, { max: boards, used: 0 });
  }

  console.log("Generating board data...");

  for (let i = 0; i < boardCount; i++) {
    // Pick shopper (prefer repeats that haven't hit max)
    let shopper;
    const repeatEntries = Array.from(repeatShoppers.entries()).filter(
      ([, v]) => v.used < v.max
    );

    if (repeatEntries.length > 0 && Math.random() < 0.15) {
      // Use a repeat shopper
      const [key, val] = randomChoice(repeatEntries);
      shopper = shopperPool.find(s => s.creatorKey === key);
      val.used++;
    } else {
      shopper = randomChoice(shopperPool);
    }

    const sharedAt = randomDate(DAYS_RANGE);
    const now = Date.now();

    // Status distribution: ~66% voted, ~12% waiting, ~10% opened not finished, ~12% partly voted
    // ~8% expired, ~5% expiring in 3 days
    const statusRoll = Math.random();
    let boardStatus, expiresAt;
    const isExpired = Math.random() < 0.08;
    const isExpiringSoon = !isExpired && Math.random() < 0.05;

    if (isExpired) {
      // Expired: expiry date in the past
      expiresAt = new Date(sharedAt.getTime() + Math.random() * 20 * 24 * 60 * 60 * 1000);
      if (expiresAt > now) expiresAt = new Date(now - 24 * 60 * 60 * 1000);
      boardStatus = "expired";
    } else if (isExpiringSoon) {
      // Expiring soon: 1-3 days from now
      expiresAt = new Date(now + (1 + Math.random() * 2) * 24 * 60 * 60 * 1000);
      boardStatus = statusRoll < 0.66 ? "voted" : statusRoll < 0.78 ? "waiting" : "partly";
    } else {
      // Normal: 30 days from share
      expiresAt = new Date(sharedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
      if (statusRoll < 0.66) boardStatus = "voted";
      else if (statusRoll < 0.78) boardStatus = "waiting";
      else if (statusRoll < 0.88) boardStatus = "opened";
      else boardStatus = "partly";
    }

    const voterCount = pickVoterCount();
    const itemCount = pickItemCount();
    const hidePrices = Math.random() < 0.10;
    const hasGroupLink = Math.random() < 0.20;
    const hasNote = Math.random() < 0.30;

    const boardId = `seed-board-${randomId()}`;

    allBoards.push({
      id: boardId,
      shop,
      shareToken: `share-${randomId()}`,
      ownerToken: `owner-${randomId()}`,
      creatorKey: shopper.creatorKey,
      customerId: shopper.customerId,
      ownerFirstName: shopper.firstName,
      ownerEmail: shopper.email,
      name: `${shopper.firstName}'s Board`,
      note: hasNote ? "Looking for living room furniture" : null,
      status: boardStatus === "waiting" || boardStatus === "opened" ? "SHARED" : "VOTED",
      sharedAt,
      hidePrices,
      groupToken: hasGroupLink ? `group-${randomId()}` : null,
      maxVoters: 5,
      expiresAt,
      createdAt: new Date(sharedAt.getTime() - 60 * 60 * 1000),
    });

    // Create voters
    const usedAvatarKeys = [];
    const boardVoters = [];

    for (let v = 0; v < voterCount; v++) {
      const voterFirstName = randomChoice(FIRST_NAMES);
      const voterId = `seed-voter-${randomId()}`;
      const avatarKey = pickAvatar(voterId, usedAvatarKeys);
      usedAvatarKeys.push(avatarKey);

      // Determine voter completion based on board status
      let hasOpened = false;
      let isVoterDone = false;

      if (boardStatus === "voted") {
        hasOpened = true;
        isVoterDone = true;
      } else if (boardStatus === "partly") {
        hasOpened = Math.random() < 0.8;
        isVoterDone = v === 0 ? true : Math.random() < 0.3; // First voter done, others maybe
      } else if (boardStatus === "opened") {
        hasOpened = Math.random() < 0.7;
        isVoterDone = false;
      } else if (boardStatus === "waiting") {
        hasOpened = false;
        isVoterDone = false;
      } else if (boardStatus === "expired") {
        hasOpened = Math.random() < 0.5;
        isVoterDone = hasOpened && Math.random() < 0.5;
      }

      // Notification status: ~2-3 failed with error
      let notifiedAt = null;
      let notifyAttempts = 0;
      let notifyErrorCode = null;

      if (isVoterDone || hasOpened) {
        notifiedAt = new Date(sharedAt.getTime() + 5 * 60 * 1000);
        notifyAttempts = 1;
      }

      // ~0.05% chance of notification error
      if (Math.random() < 0.0005 * boardCount / 100) {
        notifyErrorCode = randomChoice(["INVALID_EMAIL", "BOUNCE", "SPAM_BLOCK"]);
        notifyAttempts = 3;
      }

      allVoters.push({
        id: voterId,
        boardId,
        token: `token-${randomId()}`,
        firstName: voterFirstName,
        avatarKey,
        kind: "PERSONAL",
        openedAt: hasOpened ? new Date(sharedAt.getTime() + 30 * 60 * 1000) : null,
        completedAt: isVoterDone ? new Date(sharedAt.getTime() + 2 * 60 * 60 * 1000) : null,
        notifiedAt,
        notifyAttempts,
        notifyErrorCode,
      });

      boardVoters.push({ voterId, voterFirstName, isVoterDone });
    }

    // Create items with Pareto distribution
    const selectedProducts = [];
    for (let j = 0; j < itemCount; j++) {
      let product;
      let attempts = 0;
      do {
        product = weightedRandomChoice(products, productWeights);
        attempts++;
      } while (selectedProducts.find(p => p.variantId === product.variantId) && attempts < 10);

      if (!selectedProducts.find(p => p.variantId === product.variantId)) {
        selectedProducts.push(product);
      }
    }

    for (let j = 0; j < selectedProducts.length; j++) {
      const product = selectedProducts[j];
      const itemId = `seed-item-${randomId()}`;

      allItems.push({
        id: itemId,
        boardId,
        productId: product.productId,
        variantId: product.variantId,
        position: j,
      });

      // Create votes for done voters
      for (const { voterId, voterFirstName, isVoterDone } of boardVoters) {
        if (!isVoterDone) continue;

        // Verdict: ~55% Love, ~20% Maybe, ~25% Pass (with product variation)
        const productHash = product.productId.charCodeAt(product.productId.length - 1);
        const loveChance = 0.55 + (productHash % 10 - 5) * 0.02; // 45-65%
        const maybeChance = 0.20;

        let verdict;
        const vRoll = Math.random();
        if (vRoll < loveChance) verdict = "LOVE";
        else if (vRoll < loveChance + maybeChance) verdict = "MAYBE";
        else verdict = "PASS";

        // Reason: ~60% of Maybe/Pass have a chip, ~10% of those are "other"
        let reason = null;
        let reasonText = null;

        if (verdict !== "LOVE" && Math.random() < 0.60) {
          if (Math.random() < 0.10) {
            reason = "other";
            reasonText = randomChoice(OTHER_TEXTS);
          } else {
            reason = verdict === "PASS"
              ? randomChoice(PASS_REASONS)
              : randomChoice(MAYBE_REASONS);
          }
        }

        allVotes.push({
          id: `seed-vote-${randomId()}`,
          boardItemId: itemId,
          voterId,
          verdict,
          reason,
          reasonText,
          voterName: voterFirstName,
        });
      }
    }

    // Events: board_shared
    allEvents.push({
      shop,
      type: "board_shared",
      boardId,
      createdAt: sharedAt,
      meta: { seed: true },
    });

    // Events: share_channel
    allEvents.push({
      shop,
      type: "share_channel",
      boardId,
      createdAt: new Date(sharedAt.getTime() + 1000),
      meta: { seed: true, channel: randomChoice(CHANNELS) },
    });

    // Events: partner_opened (if any voter opened)
    if (boardVoters.some(v => allVoters.find(av => av.id === v.voterId)?.openedAt)) {
      allEvents.push({
        shop,
        type: "partner_opened",
        boardId,
        createdAt: new Date(sharedAt.getTime() + 30 * 60 * 1000),
        meta: { seed: true },
      });
    }

    // Events: vote_completed (if any voter done)
    if (boardVoters.some(v => v.isVoterDone)) {
      allEvents.push({
        shop,
        type: "vote_completed",
        boardId,
        createdAt: new Date(sharedAt.getTime() + 2 * 60 * 60 * 1000),
        meta: { seed: true },
      });

      // results_opened
      allEvents.push({
        shop,
        type: "results_opened",
        boardId,
        createdAt: new Date(sharedAt.getTime() + 3 * 60 * 60 * 1000),
        meta: { seed: true },
      });

      // results_add_loved (60%)
      if (Math.random() < 0.60) {
        allEvents.push({
          shop,
          type: "results_add_loved",
          boardId,
          createdAt: new Date(sharedAt.getTime() + 3.5 * 60 * 60 * 1000),
          meta: { seed: true },
        });
      }
    }

    // Progress
    if (boardCount >= 100 && (i + 1) % 500 === 0) {
      console.log(`  Generated ${i + 1}/${boardCount} boards...`);
    }
  }

  // Orders: ~30% of voted boards, ~12% repeat buyers
  console.log("Generating orders...");
  const votedBoardIds = allBoards
    .filter(b => b.status === "VOTED" && allVoters.some(v => v.boardId === b.id && v.completedAt))
    .map(b => b.id);

  const orderBoardCount = Math.floor(votedBoardIds.length * 0.30);
  const shuffledVoted = [...votedBoardIds].sort(() => Math.random() - 0.5);
  const orderBoards = shuffledVoted.slice(0, orderBoardCount);

  // Track customers for repeat buyers
  const customerOrders = new Map();

  let orderNum = 1;
  for (const boardId of orderBoards) {
    const board = allBoards.find(b => b.id === boardId);
    if (!board) continue;

    // Calculate order value from loved items
    const boardItems = allItems.filter(item => item.boardId === boardId);
    const lovedItems = boardItems.filter(item =>
      allVotes.some(v => v.boardItemId === item.id && v.verdict === "LOVE")
    );

    let valueCents = 0;
    for (const item of lovedItems) {
      const product = products.find(p => p.variantId === item.variantId);
      if (product) {
        valueCents += product.price;
      } else {
        valueCents += 15000 + Math.floor(Math.random() * 30000);
      }
    }

    if (valueCents === 0) {
      valueCents = 15000 + Math.floor(Math.random() * 40000);
    }

    // Track repeat buyers
    if (board.customerId) {
      customerOrders.set(board.customerId, (customerOrders.get(board.customerId) || 0) + 1);
    }

    allEvents.push({
      shop,
      type: "order_from_board",
      boardId,
      orderId: uniqueOrderId(),
      valueCents,
      currencyCode: "USD",
      customerId: board.customerId,
      createdAt: new Date(board.sharedAt.getTime() + 4 * 60 * 60 * 1000),
      meta: { seed: true, orderName: `#S${orderNum++}` },
    });
  }

  // Add general funnel events (button impressions, saves)
  console.log("Generating funnel events...");
  const impressionCount = Math.min(boardCount * 6, 10000);
  for (let i = 0; i < impressionCount; i++) {
    allEvents.push({
      shop,
      type: "button_impression",
      visitorHash: `visitor-${Math.floor(Math.random() * (boardCount * 3))}`,
      createdAt: randomDate(DAYS_RANGE),
      meta: { seed: true },
    });
  }

  const saveCount = Math.min(boardCount * 2.4, 4000);
  for (let i = 0; i < saveCount; i++) {
    allEvents.push({
      shop,
      type: "button_save",
      visitorHash: `visitor-${Math.floor(Math.random() * (boardCount * 2))}`,
      createdAt: randomDate(DAYS_RANGE),
      meta: { seed: true },
    });
  }

  // Batch insert
  console.log("\nInserting data...");
  const BATCH_SIZE = 500;

  // Insert boards
  for (let i = 0; i < allBoards.length; i += BATCH_SIZE) {
    const batch = allBoards.slice(i, i + BATCH_SIZE);
    await prisma.board.createMany({ data: batch });
  }
  console.log(`  Inserted ${allBoards.length} boards`);

  // Insert voters
  for (let i = 0; i < allVoters.length; i += BATCH_SIZE) {
    const batch = allVoters.slice(i, i + BATCH_SIZE);
    await prisma.voter.createMany({ data: batch });
  }
  console.log(`  Inserted ${allVoters.length} voters`);

  // Insert items
  for (let i = 0; i < allItems.length; i += BATCH_SIZE) {
    const batch = allItems.slice(i, i + BATCH_SIZE);
    await prisma.boardItem.createMany({ data: batch });
  }
  console.log(`  Inserted ${allItems.length} items`);

  // Insert votes
  for (let i = 0; i < allVotes.length; i += BATCH_SIZE) {
    const batch = allVotes.slice(i, i + BATCH_SIZE);
    await prisma.vote.createMany({ data: batch });
  }
  console.log(`  Inserted ${allVotes.length} votes`);

  // Insert events
  for (let i = 0; i < allEvents.length; i += BATCH_SIZE) {
    const batch = allEvents.slice(i, i + BATCH_SIZE);
    await prisma.analyticsEvent.createMany({ data: batch });
  }
  console.log(`  Inserted ${allEvents.length} events`);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\nSeeding completed in ${elapsed}s`);

  // Summary
  const repeatBuyers = Array.from(customerOrders.values()).filter(c => c > 1).length;
  console.log(`\nSummary:`);
  console.log(`  Boards: ${allBoards.length}`);
  console.log(`  Voters: ${allVoters.length}`);
  console.log(`  Items: ${allItems.length}`);
  console.log(`  Votes: ${allVotes.length}`);
  console.log(`  Events: ${allEvents.length}`);
  console.log(`  Orders: ${orderBoards.length} (~${Math.round(orderBoards.length / votedBoardIds.length * 100)}% of voted)`);
  console.log(`  Repeat buyers: ${repeatBuyers}`);
}

async function main() {
  const args = process.argv.slice(2);
  const shouldClear = args.includes("--clear");

  // Parse --boards N
  const boardsIndex = args.indexOf("--boards");
  let boardCount = 25;
  if (boardsIndex !== -1 && args[boardsIndex + 1]) {
    boardCount = parseInt(args[boardsIndex + 1], 10);
    if (isNaN(boardCount) || boardCount < 1) {
      console.error("Error: --boards must be a positive number.");
      process.exit(1);
    }
  }

  try {
    const shop = await getShop();
    console.log(`Shop: ${shop}`);

    if (shouldClear) {
      await clearSeedData(shop);
    } else {
      const products = await fetchAllProducts(shop);
      await seedData(shop, products, boardCount);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
