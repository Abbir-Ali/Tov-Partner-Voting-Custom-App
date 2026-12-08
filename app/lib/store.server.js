/**
 * Metaobject storage layer for Partner Voting Board.
 * Server-only helper for CRUD operations on app-owned metaobjects.
 *
 * Uses the admin client from getAdminClient(shop) (H02).
 * All metaobject types are prefixed with $app: (becomes app--{client_id}-- when expanded).
 *
 * @module store.server
 */

import { log } from "../utils/log.server.js";
import { recordCall } from "./timing.server.js";

// ---------------------------------------------------------------------------
// Field type schemas (must match shopify.app.toml exactly)
// ---------------------------------------------------------------------------

/**
 * Field type definitions for each metaobject type.
 * Keys are snake_case (as in TOML), values are Shopify metafield types.
 */
const FIELD_SCHEMAS = {
  pvb_settings: {
    shop: "single_line_text_field",
    enabled: "boolean",
    board_expiry_days: "number_integer",
    max_items_per_board: "number_integer",
    max_shares_per_day: "number_integer",
    notifications_enabled: "boolean",
    ask_reasons: "boolean",
    exclude_tag: "single_line_text_field",
    buyer_tag: "single_line_text_field",
    allow_hide_prices: "boolean",
    hide_prices_default: "boolean",
    allow_group_links: "boolean",
    copy: "json",
    reason_chips: "json",
    setup_guide: "json",
    storefront_synced_version: "number_integer",
    storefront_synced_at: "date_time",
    klaviyo_key_encrypted: "single_line_text_field",
    klaviyo_key_last4: "single_line_text_field",
    klaviyo_connected_at: "date_time",
    pixel_id: "single_line_text_field",
    pixel_synced_at: "date_time",
    pixel_key: "single_line_text_field",
    pixel_ingest_url: "single_line_text_field",
    wishlist_max_items: "number_integer",
    wishlist_max_lists: "number_integer",
    browse_link: "single_line_text_field",
    smart_save_enabled: "boolean",
    smart_save_threshold: "number_integer",
    wishlist_alerts_enabled: "boolean",
    price_drop_min_percent: "number_integer",
    low_stock_threshold: "number_integer",
    alert_cooldown_days: "number_integer",
  },
  pvb_board: {
    shop: "single_line_text_field",
    board_ref: "single_line_text_field",
    owner_token: "single_line_text_field",
    creator_key: "single_line_text_field",
    customer_id: "single_line_text_field", // stored as numeric, accepts/returns gid
    owner_first_name: "single_line_text_field",
    owner_email: "single_line_text_field",
    partner_first_name: "single_line_text_field",
    name: "single_line_text_field",
    note: "multi_line_text_field",
    status: "single_line_text_field",
    shared_at: "date_time",
    voting_completed_at: "date_time",
    notified_at: "date_time",
    partner_opened_at: "date_time",
    vote_writes: "number_integer",
    vote_window_start: "date_time",
    notify_attempts: "number_integer",
    notify_error_code: "single_line_text_field",
    hide_prices: "boolean",
    group_token: "single_line_text_field",
    max_voters: "number_integer",
    expires_at: "date_time",
    created_at: "date_time",
    items: "json",
    voter_handles: "json",
    source: "single_line_text_field",
    list_ref: "single_line_text_field",
  },
  pvb_voter: {
    board_handle: "single_line_text_field",
    first_name: "single_line_text_field",
    kind: "single_line_text_field",
    avatar_key: "single_line_text_field",
    opened_at: "date_time",
    completed_at: "date_time",
    notified_at: "date_time",
    notify_attempts: "number_integer",
    notify_error_code: "single_line_text_field",
    votes: "json",
    vote_writes: "number_integer",
    vote_window_start: "date_time",
  },
  pvb_list: {
    customer_id: "single_line_text_field", // stored as numeric, accepts/returns gid
    name: "single_line_text_field",
    visibility: "single_line_text_field",
    items: "json",
    owner_first_name: "single_line_text_field",
    list_ref: "single_line_text_field",
    created_at: "date_time",
    updated_at: "date_time",
  },
  pvb_product_savers: {
    product_id: "single_line_text_field",
    savers: "json",
    last_price: "json",
    last_stock: "json",
    updated_at: "date_time",
  },
};

// Fields that store numeric IDs but accept/return gid format
// Key: "type.field" -> gid prefix (e.g., "gid://shopify/Customer/")
const GID_FIELDS = {
  "pvb_board.customer_id": "gid://shopify/Customer/",
  "pvb_list.customer_id": "gid://shopify/Customer/",
};

// Regex for allowed filter values: letters, digits, underscore, hyphen only
// Blocks search-syntax injection (e.g., "x OR fields.status:VOTED")
const FILTER_VALUE_REGEX = /^[a-zA-Z0-9_-]+$/;

// ---------------------------------------------------------------------------
// Key conversion utilities
// ---------------------------------------------------------------------------

/**
 * Convert camelCase to snake_case.
 * @param {string} str
 * @returns {string}
 */
function toSnakeCase(str) {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/**
 * Convert snake_case to camelCase.
 * @param {string} str
 * @returns {string}
 */
function toCamelCase(str) {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

/**
 * Convert an object's keys from camelCase to snake_case.
 * @param {Object} obj
 * @returns {Object}
 */
function keysToSnake(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    result[toSnakeCase(key)] = value;
  }
  return result;
}

/**
 * Convert an object's keys from snake_case to camelCase.
 * @param {Object} obj
 * @returns {Object}
 */
// eslint-disable-next-line no-unused-vars
function keysToCamel(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    result[toCamelCase(key)] = value;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Value conversion utilities
// ---------------------------------------------------------------------------

/**
 * Convert a JS value to a metafield string value.
 * @param {*} value - JS value
 * @param {string} fieldType - Shopify metafield type
 * @returns {string}
 */
function toMetafieldValue(value, fieldType) {
  if (value === null || value === undefined) return null;

  switch (fieldType) {
    case "json":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number_integer":
      return String(Math.floor(Number(value)));
    case "date_time":
      // Accept Date objects or ISO strings
      if (value instanceof Date) {
        return value.toISOString();
      }
      return String(value);
    default:
      return String(value);
  }
}

/**
 * Convert a metafield string value to a JS value.
 * @param {string} value - Metafield string value
 * @param {string} fieldType - Shopify metafield type
 * @returns {*}
 */
function fromMetafieldValue(value, fieldType) {
  if (value === null || value === undefined) return null;

  switch (fieldType) {
    case "json":
      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    case "boolean":
      return value === "true";
    case "number_integer":
      return parseInt(value, 10);
    case "date_time":
      return new Date(value);
    default:
      return value;
  }
}

// ---------------------------------------------------------------------------
// GraphQL helper with throttle retry
// ---------------------------------------------------------------------------

const MAX_RETRIES = 3;
const RETRY_DELAYS = [1000, 2000, 4000]; // ms

/**
 * Execute a GraphQL query with throttle retry.
 * @param {Object} admin - Admin client from getAdminClient(shop)
 * @param {string} query - GraphQL query string
 * @param {Object} variables - Query variables
 * @returns {Promise<Object>} - Response data
 * @throws {Error} - On GraphQL errors or userErrors
 */
export async function gql(admin, query, variables = {}) {
  let lastError;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const start = performance.now();

    try {
      const res = await admin.graphql(query, { variables });
      const json = await res.json();
      const elapsed = Math.round(performance.now() - start);

      // Check for throttling
      if (json.errors?.some((e) => e.extensions?.code === "THROTTLED")) {
        const cost = json.extensions?.cost;
        const waitMs =
          cost?.throttleStatus?.currentlyAvailable < cost?.requestedQueryCost
            ? Math.ceil(
                ((cost.requestedQueryCost - cost.throttleStatus.currentlyAvailable) /
                  cost.throttleStatus.restoreRate) *
                  1000
              )
            : RETRY_DELAYS[attempt] || 4000;

        log.warn("store.throttled", {
          attempt: attempt + 1,
          waitMs,
          elapsed,
        });

        if (attempt < MAX_RETRIES) {
          await sleep(waitMs);
          continue;
        }
      }

      // Check for other errors
      if (json.errors?.length) {
        const errMsg = json.errors.map((e) => e.message).join("; ");
        throw new Error(`GraphQL error: ${errMsg}`);
      }

      // Check for userErrors in mutations
      const dataKeys = Object.keys(json.data || {});
      for (const key of dataKeys) {
        const userErrors = json.data[key]?.userErrors;
        if (userErrors?.length) {
          const errMsg = userErrors.map((e) => `${e.field}: ${e.message}`).join("; ");
          throw new Error(`User error: ${errMsg}`);
        }
      }

      return json.data;
    } catch (err) {
      lastError = err;
      log.error("store.gql_error", {
        attempt: attempt + 1,
        error: err.code || "graphql_error",
      });

      if (attempt < MAX_RETRIES && err.message?.includes("THROTTLED")) {
        await sleep(RETRY_DELAYS[attempt]);
        continue;
      }

      throw err;
    }
  }

  throw lastError;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Metaobject CRUD helpers
// ---------------------------------------------------------------------------

/**
 * Get a metaobject by handle.
 * @param {Object} admin - Admin client
 * @param {string} type - Short type name (e.g., "pvb_board")
 * @param {string} handle - Metaobject handle
 * @returns {Promise<Object|null>} - Metaobject data or null
 */
export async function getByHandle(admin, type, handle) {
  const fullType = `$app:${type}`;
  const schema = FIELD_SCHEMAS[type];

  if (!schema) {
    throw new Error(`Unknown metaobject type: ${type}`);
  }

  const query = `
    query GetByHandle($handle: MetaobjectHandleInput!) {
      metaobjectByHandle(handle: $handle) {
        id
        handle
        fields {
          key
          value
        }
      }
    }
  `;

  const start = performance.now();
  const data = await gql(admin, query, {
    handle: { type: fullType, handle },
  });
  const elapsed = Math.round(performance.now() - start);

  recordCall(`getByHandle:${type}`, elapsed);
  log.info("store.getByHandle", { type, elapsed });

  if (!data.metaobjectByHandle) {
    return null;
  }

  return parseMetaobject(data.metaobjectByHandle, schema, type);
}

/**
 * Find one metaobject by filter.
 * @param {Object} admin - Admin client
 * @param {string} type - Short type name
 * @param {Object} filter - Filter object (camelCase keys)
 * @returns {Promise<Object|null>} - Metaobject data or null
 */
export async function findOne(admin, type, filter) {
  const result = await findMany(admin, type, filter, { first: 1 });
  return result.items[0] || null;
}

/**
 * Find metaobjects by filter.
 * @param {Object} admin - Admin client
 * @param {string} type - Short type name
 * @param {Object} filter - Filter object (camelCase keys)
 * @param {Object} options - Pagination options
 * @param {number} [options.first=20] - Number of results
 * @param {string} [options.after] - Cursor for pagination
 * @returns {Promise<{items: Object[], pageInfo: Object}>}
 */
export async function findMany(admin, type, filter = {}, options = {}) {
  const fullType = `$app:${type}`;
  const schema = FIELD_SCHEMAS[type];

  if (!schema) {
    throw new Error(`Unknown metaobject type: ${type}`);
  }

  // Build query string from filter
  const filterParts = [];
  const snakeFilter = keysToSnake(filter);
  for (const [key, value] of Object.entries(snakeFilter)) {
    // Validate filter value: only letters, digits, underscore, hyphen
    const strValue = String(value);
    if (!FILTER_VALUE_REGEX.test(strValue)) {
      throw new Error(
        `Invalid filter value for ${key}: only letters, digits, _ and - allowed`
      );
    }
    filterParts.push(`fields.${key}:"${strValue}"`);
  }
  const queryStr = filterParts.join(" AND ");

  const query = `
    query FindMany($type: String!, $first: Int!, $after: String, $query: String) {
      metaobjects(type: $type, first: $first, after: $after, query: $query) {
        nodes {
          id
          handle
          fields {
            key
            value
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  `;

  const start = performance.now();
  const data = await gql(admin, query, {
    type: fullType,
    first: options.first || 20,
    after: options.after || null,
    query: queryStr || null,
  });
  const elapsed = Math.round(performance.now() - start);

  recordCall(`findMany:${type}`, elapsed);
  log.info("store.findMany", {
    type,
    filterKeys: Object.keys(filter),
    count: data.metaobjects.nodes.length,
    elapsed,
  });

  return {
    items: data.metaobjects.nodes.map((node) => parseMetaobject(node, schema, type)),
    pageInfo: data.metaobjects.pageInfo,
  };
}

/**
 * Create a metaobject.
 * @param {Object} admin - Admin client
 * @param {string} type - Short type name
 * @param {string} handle - Metaobject handle
 * @param {Object} data - Data object (camelCase keys)
 * @returns {Promise<Object>} - Created metaobject
 */
export async function create(admin, type, handle, data) {
  const fullType = `$app:${type}`;
  const schema = FIELD_SCHEMAS[type];

  if (!schema) {
    throw new Error(`Unknown metaobject type: ${type}`);
  }

  const fields = buildFields(data, schema, type);

  const mutation = `
    mutation CreateMetaobject($type: String!, $handle: String!, $fields: [MetaobjectFieldInput!]!) {
      metaobjectCreate(metaobject: { type: $type, handle: $handle, fields: $fields }) {
        metaobject {
          id
          handle
          fields {
            key
            value
          }
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  const start = performance.now();
  const result = await gql(admin, mutation, {
    type: fullType,
    handle,
    fields,
  });
  const elapsed = Math.round(performance.now() - start);

  recordCall(`create:${type}`, elapsed);
  log.info("store.create", { type, elapsed });

  return parseMetaobject(result.metaobjectCreate.metaobject, schema, type);
}

/**
 * Update a metaobject by ID.
 * @param {Object} admin - Admin client
 * @param {string} type - Short type name
 * @param {string} id - Metaobject GID
 * @param {Object} data - Data object (camelCase keys)
 * @returns {Promise<Object>} - Updated metaobject
 */
export async function update(admin, type, id, data) {
  const schema = FIELD_SCHEMAS[type];

  if (!schema) {
    throw new Error(`Unknown metaobject type: ${type}`);
  }

  const fields = buildFields(data, schema, type);

  const mutation = `
    mutation UpdateMetaobject($id: ID!, $fields: [MetaobjectFieldInput!]!) {
      metaobjectUpdate(id: $id, metaobject: { fields: $fields }) {
        metaobject {
          id
          handle
          fields {
            key
            value
          }
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  const start = performance.now();
  const result = await gql(admin, mutation, { id, fields });
  const elapsed = Math.round(performance.now() - start);

  recordCall(`update:${type}`, elapsed);
  log.info("store.update", { type, elapsed });

  return parseMetaobject(result.metaobjectUpdate.metaobject, schema, type);
}

/**
 * Upsert a metaobject by handle.
 * @param {Object} admin - Admin client
 * @param {string} type - Short type name
 * @param {string} handle - Metaobject handle
 * @param {Object} data - Data object (camelCase keys)
 * @returns {Promise<Object>} - Created or updated metaobject
 */
export async function upsert(admin, type, handle, data) {
  const fullType = `$app:${type}`;
  const schema = FIELD_SCHEMAS[type];

  if (!schema) {
    throw new Error(`Unknown metaobject type: ${type}`);
  }

  const fields = buildFields(data, schema, type);

  const mutation = `
    mutation UpsertMetaobject($handle: MetaobjectHandleInput!, $fields: [MetaobjectFieldInput!]!) {
      metaobjectUpsert(handle: $handle, metaobject: { fields: $fields }) {
        metaobject {
          id
          handle
          fields {
            key
            value
          }
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  const start = performance.now();
  const result = await gql(admin, mutation, {
    handle: { type: fullType, handle },
    fields,
  });
  const elapsed = Math.round(performance.now() - start);

  recordCall(`upsert:${type}`, elapsed);
  log.info("store.upsert", { type, elapsed });

  return parseMetaobject(result.metaobjectUpsert.metaobject, schema, type);
}

/**
 * Delete a metaobject by ID.
 * @param {Object} admin - Admin client
 * @param {string} type - Short type name (for logging)
 * @param {string} id - Metaobject GID
 * @returns {Promise<boolean>} - True if deleted
 */
export async function remove(admin, type, id) {
  const mutation = `
    mutation DeleteMetaobject($id: ID!) {
      metaobjectDelete(id: $id) {
        deletedId
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  const start = performance.now();
  const result = await gql(admin, mutation, { id });
  const elapsed = Math.round(performance.now() - start);

  log.info("store.remove", { type, elapsed });

  return !!result.metaobjectDelete.deletedId;
}

// ---------------------------------------------------------------------------
// Customer metafield helpers
// ---------------------------------------------------------------------------

/**
 * Read a customer's wishlist metafield.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @returns {Promise<Object|null>} - Wishlist data or null
 */
export async function getCustomerWishlist(admin, customerId) {
  const query = `
    query GetCustomerWishlist($id: ID!) {
      customer(id: $id) {
        id
        metafield(namespace: "$app", key: "wishlist") {
          value
        }
      }
    }
  `;

  const start = performance.now();
  const data = await gql(admin, query, { id: customerId });
  const elapsed = Math.round(performance.now() - start);

  log.info("store.getCustomerWishlist", { elapsed });

  if (!data.customer?.metafield?.value) {
    return null;
  }

  try {
    return JSON.parse(data.customer.metafield.value);
  } catch {
    return null;
  }
}

/**
 * Write a customer's wishlist metafield.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {Object} wishlist - Wishlist data
 * @returns {Promise<Object>} - Updated metafield
 */
export async function setCustomerWishlist(admin, customerId, wishlist) {
  const mutation = `
    mutation SetCustomerWishlist($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields {
          id
          value
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  const start = performance.now();
  const data = await gql(admin, mutation, {
    metafields: [
      {
        ownerId: customerId,
        namespace: "$app",
        key: "wishlist",
        type: "json",
        value: JSON.stringify(wishlist),
      },
    ],
  });
  const elapsed = Math.round(performance.now() - start);

  log.info("store.setCustomerWishlist", { elapsed });

  return data.metafieldsSet.metafields[0];
}

/**
 * Delete a customer's wishlist metafield (privacy redact).
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @returns {Promise<boolean>} - True when a metafield was deleted
 */
export async function deleteCustomerWishlist(admin, customerId) {
  const mutation = `
    mutation DeleteCustomerWishlist($metafields: [MetafieldIdentifierInput!]!) {
      metafieldsDelete(metafields: $metafields) {
        deletedMetafields {
          key
        }
        userErrors {
          field
          message
        }
      }
    }
  `;
  const data = await gql(admin, mutation, {
    metafields: [{ ownerId: customerId, namespace: "$app", key: "wishlist" }],
  });
  const deleted = (data.metafieldsDelete?.deletedMetafields || []).filter(Boolean).length;
  log.info("store.deleteCustomerWishlist", { deleted });
  return deleted > 0;
}

// ---------------------------------------------------------------------------
// GID conversion utilities
// ---------------------------------------------------------------------------

/**
 * Extract numeric ID from a Shopify GID.
 * @param {string} gid - e.g., "gid://shopify/Customer/10230090825813"
 * @returns {string} - e.g., "10230090825813"
 */
function gidToNumeric(gid) {
  if (!gid) return null;
  const str = String(gid);
  // If already numeric, return as-is
  if (/^\d+$/.test(str)) return str;
  // Extract trailing digits from gid
  const match = str.match(/(\d+)$/);
  return match ? match[1] : str;
}

/**
 * Convert numeric ID to GID format.
 * @param {string} numeric - e.g., "10230090825813"
 * @param {string} prefix - e.g., "gid://shopify/Customer/"
 * @returns {string} - e.g., "gid://shopify/Customer/10230090825813"
 */
function numericToGid(numeric, prefix) {
  if (!numeric) return null;
  const str = String(numeric);
  // If already a gid, return as-is
  if (str.startsWith("gid://")) return str;
  return `${prefix}${str}`;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Build fields array for create/update mutations.
 * @param {Object} data - Data object (camelCase keys)
 * @param {Object} schema - Field type schema
 * @param {string} type - Metaobject type name
 * @returns {Array<{key: string, value: string}>}
 */
function buildFields(data, schema, type) {
  const fields = [];
  const snakeData = keysToSnake(data);

  for (const [key, value] of Object.entries(snakeData)) {
    if (value === undefined) continue;
    if (!schema[key]) {
      log.warn("store.unknown_field", { key });
      continue;
    }

    // Convert gid to numeric for marked fields
    let processedValue = value;
    const gidKey = `${type}.${key}`;
    if (GID_FIELDS[gidKey] && value) {
      processedValue = gidToNumeric(value);
    }

    const fieldValue = toMetafieldValue(processedValue, schema[key]);
    if (fieldValue !== null) {
      fields.push({ key, value: fieldValue });
    }
  }

  return fields;
}

/**
 * Parse a metaobject response into a JS object.
 * @param {Object} metaobject - GraphQL metaobject response
 * @param {Object} schema - Field type schema
 * @param {string} type - Metaobject type name
 * @returns {Object}
 */
function parseMetaobject(metaobject, schema, type) {
  const result = {
    id: metaobject.id,
    handle: metaobject.handle,
  };

  for (const field of metaobject.fields || []) {
    const fieldType = schema[field.key];
    if (fieldType) {
      const camelKey = toCamelCase(field.key);
      let value = fromMetafieldValue(field.value, fieldType);

      // Convert numeric to gid for marked fields
      const gidKey = `${type}.${field.key}`;
      if (GID_FIELDS[gidKey] && value) {
        value = numericToGid(value, GID_FIELDS[gidKey]);
      }

      result[camelKey] = value;
    }
  }

  return result;
}
